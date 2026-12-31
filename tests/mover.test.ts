import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HelperError, inspectFolder, type Drive, type Volume } from '../src/main/move/drive';
import { Mover, type Destination } from '../src/main/move/mover';
import { createPhotos, type FakeLibrary } from '../src/main/move/photos';
import type { Sharing } from '../src/shared/libraryMap';
import type { MoveItem, MoveState } from '../src/shared/move';

const ROOMY = 1e12;
let root: string;
let target: string;
let library: string;
let connected: boolean;
let diskFull: boolean;
let sharing: Map<string, Sharing>;

const volume = (uuid: string, changes: Partial<Volume> = {}): Volume => ({
  uuid,
  mount: '/',
  name: 'Spare',
  internal: false,
  virtual: false,
  readOnly: false,
  free: ROOMY,
  ...changes,
});

const drive: Drive = {
  volume: async (folder) => {
    if (!connected) throw new Error(`no such volume ${folder}`);
    return volume('SPARE');
  },
  copy: async (source, destination) => {
    if (diskFull) throw new HelperError('No space left on device', 28);
    await fs.copyFile(source, destination, fs.constants.COPYFILE_EXCL);
  },
  hash: async (file) => createHash('sha256').update(await fs.readFile(file)).digest('hex'),
};

const item = (id: string, changes: Partial<MoveItem> = {}): MoveItem => ({
  id,
  name: `IMG_${id}.JPG`,
  day: '2021-03-04',
  kind: 'Photos',
  bytes: 1000,
  sizeUnknown: false,
  sharing: 'none',
  action: 'moveDelete',
  ...changes,
});

const fake = (contents: FakeLibrary) => fs.writeFile(path.join(library, 'library.json'), JSON.stringify(contents));
const removedFromPhotos = async (): Promise<string[]> =>
  JSON.parse(await fs.readFile(path.join(library, 'removed.json'), 'utf8').catch(() => '[]')) as string[];
const copyOf = (name: string) => path.join(target, 'iCloud Media Mover', '2021', '03', name);
const destination = (): Destination => ({ folder: target, volumeUuid: 'SPARE', volumeName: 'Spare', freeBytes: ROOMY });

let holdBeforeRemoval = false;
let refused: string | null = null;

type SharingLookup = (ids: string[]) => Map<string, Sharing>;

const currentSharing: SharingLookup = (ids) => new Map(ids.map((id) => [id, sharing.get(id) ?? 'none']));

async function openMover(lookup = currentSharing, seen: (state: MoveState) => void = () => undefined): Promise<Mover> {
  const mover = new Mover({
    photos: createPhotos({ ICLOUD_MOVER_FAKE_PHOTOS: library }, 'unused'),
    drive,
    dataFolder: path.join(root, 'data'),
    testMode: true,
    destinationProblem: async () => refused,
    onChange: (state) => {
      seen(state);
      if (holdBeforeRemoval && state.job?.items.every((entry) => entry.status !== 'pending')) mover.pause();
    },
    macFreeBytes: async () => ROOMY,
    sharingNow: async (ids) => lookup(ids),
  });
  await mover.load();
  return mover;
}

async function copied(...items: MoveItem[]): Promise<Mover> {
  const mover = await openMover();
  await mover.start(items, destination(), 'month');
  holdBeforeRemoval = true;
  await mover.run();
  holdBeforeRemoval = false;
  return mover;
}

const removeAll = (mover: Mover) => mover.run();
const statuses = (mover: Mover) => mover.state().job?.items.map((entry) => [entry.id, entry.status]);

beforeEach(async () => {
  root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'mover-')));
  target = path.join(root, 'drive');
  library = path.join(root, 'library');
  await fs.mkdir(target);
  await fs.mkdir(library);
  await fake({ size: 16 });
  connected = true;
  diskFull = false;
  sharing = new Map();
  holdBeforeRemoval = false;
  refused = null;
});

afterEach(() => fs.rm(root, { recursive: true, force: true }));

describe('moving a batch', () => {
  it('copies every file with its details, then removes it', async () => {
    await fake({
      items: {
        A: {
          files: [
            { name: 'IMG_1.HEIC', type: 'photo', content: 'still' },
            { name: 'IMG_1.MOV', type: 'pairedVideo', content: 'motion' },
            { name: 'IMG_1.DNG', type: 'alternatePhoto', content: 'raw' },
            { name: 'Adjustments.plist', type: 'adjustmentData', content: 'edits' },
            { name: 'FullSizeRender.jpg', type: 'editedPhoto', content: 'edited' },
          ],
          albums: ['Holiday'],
        },
      },
    });
    const mover = await copied(item('A', { kind: 'Live Photos' }));
    const names = ['IMG_1.HEIC', 'IMG_1.MOV', 'IMG_1.DNG', 'IMG_1_adjustmentData.plist', 'IMG_1_edited.jpg'];
    await expect(Promise.all(names.map((name) => fs.readFile(copyOf(name), 'utf8')))).resolves.toEqual([
      'still',
      'motion',
      'raw',
      'edits',
      'edited',
    ]);
    expect(JSON.parse(await fs.readFile(copyOf('IMG_1.photos.json'), 'utf8')).albums).toEqual(['Holiday']);
    expect(await removedFromPhotos()).toEqual([]);

    await expect(removeAll(mover)).resolves.toEqual(['A']);
    expect(await removedFromPhotos()).toEqual(['A']);
    expect(mover.state().job?.phase).toBe('done');
  });

  it.each([
    ['a copy changed on the drive', () => fs.writeFile(copyOf('IMG_A.JPG'), 'truncated'), /missing or different/],
    ['a copy gone from the drive', () => fs.rm(copyOf('IMG_A.JPG')), /missing or different/],
    ['an edit made in Photos after copying', () => fake({ size: 16, items: { A: { modified: '2025-01-01T00:00:00Z' } } }), /changed in Photos/],
  ])('keeps an item in Photos when there is %s', async (_case, spoil, reason) => {
    const mover = await copied(item('A'), item('B'));
    await spoil();
    await expect(removeAll(mover)).resolves.toEqual(['B']);
    expect(await removedFromPhotos()).toEqual(['B']);
    expect(mover.state().job?.items[0]).toMatchObject({ status: 'failed', reason: expect.stringMatching(reason) });
  });

  it.each([
    ['items moved to the Shared Photo Library after copying', 'shared' as const, {}],
    ['items whose sharing cannot be told', 'unknown' as const, {}],
    ['bursts', 'none' as const, { burst: true }],
    ['items Photos will not delete', 'none' as const, { canDelete: false }],
  ])('never removes %s', async (_case, now, asset) => {
    await fake({ items: { A: asset } });
    const mover = await copied(item('A'));
    sharing.set('A', now);
    await expect(removeAll(mover)).resolves.toEqual([]);
    expect(await removedFromPhotos()).toEqual([]);
    await mover.finish();
    await mover.start([item('A', { action: 'delete' })], null, 'month');
    await expect(mover.run()).resolves.toEqual([]);
    expect(await removedFromPhotos()).toEqual([]);
  });

  it.each([
    ['Photos fails to provide it', { fail: 'network lost' }, {}],
    [
      'a Live Photo has no video half',
      { files: [{ name: 'IMG_A.JPG', type: 'photo', content: 'x' }] },
      { kind: 'Live Photos' as const },
    ],
  ])('marks an item not copied, and never removes it, when %s', async (_case, asset, changes) => {
    await fake({ items: { A: asset } });
    const mover = await copied(item('A', changes), item('B'));
    expect(statuses(mover)).toEqual([
      ['A', 'failed'],
      ['B', 'copied'],
    ]);
    await removeAll(mover);
    expect(await removedFromPhotos()).toEqual(['B']);
  });

  it.each([
    ['is edited but has no finished edited version', { adjusted: true }, {}],
    ['is a Live Photo listed under another kind with no video', {}, { kind: 'RAW' as const, parts: ['pairedVideo' as const] }],
    ['has lost its RAW half', {}, { parts: ['alternatePhoto' as const] }],
    [
      'has an edited Live video but no edited still',
      {
        adjusted: true,
        files: [
          { name: 'IMG_A.HEIC', type: 'photo', content: 'x' },
          { name: 'IMG_A.MOV', type: 'editedPairedVideo', content: 'y' },
        ],
      },
      {},
    ],
    [
      'has an edited still but no edited Live video',
      {
        adjusted: true,
        files: [
          { name: 'IMG_A.HEIC', type: 'photo', content: 'x' },
          { name: 'IMG_A.jpg', type: 'editedPhoto', content: 'y' },
        ],
      },
      { parts: ['editedPairedVideo' as const] },
    ],
    ['comes back as an empty file', { files: [{ name: 'IMG_A.JPG', type: 'photo', content: '' }] }, {}],
  ])('does not count an item as copied when it %s', async (_case, asset, changes) => {
    await fake({ items: { A: asset } });
    const mover = await copied(item('A', changes));
    expect(statuses(mover)).toEqual([['A', 'failed']]);
  });

  it('removes nothing and keeps the copy records when the drive goes away while copies are checked', async () => {
    const mover = await copied(item('A'), item('B'));
    const hash = drive.hash;
    const spy = vi.spyOn(drive, 'hash').mockImplementationOnce(async (file) => {
      const value = await hash(file);
      connected = false;
      await fs.rename(target, `${target}-gone`);
      return value;
    });
    await expect(removeAll(mover)).resolves.toEqual([]);
    spy.mockRestore();
    expect(await removedFromPhotos()).toEqual([]);
    expect(statuses(mover)).toEqual([
      ['A', 'copied'],
      ['B', 'copied'],
    ]);
  });

  it('refuses a manual removal or a second step while a reviewed run is going', async () => {
    const mover = await openMover();
    await mover.start([item('A'), item('B')], destination(), 'month');
    const running = mover.run();
    await expect(mover.keep()).rejects.toThrow(/Wait/);
    await running;
    await mover.finish();
    await mover.start([item('C')], destination(), 'month');
    await expect(mover.remove(['C'])).rejects.toThrow(/review listed/);
  });

  it('moves into an existing archive folder whose name differs only by case', async () => {
    await fs.mkdir(path.join(target, 'icloud media mover'));
    const mover = await copied(item('A'));
    expect(statuses(mover)).toEqual([['A', 'copied']]);
  });

  it('copies nothing through a folder on the drive that points somewhere else', async () => {
    const elsewhere = path.join(root, 'elsewhere');
    await fs.mkdir(elsewhere);
    await fs.mkdir(path.join(target, 'iCloud Media Mover'));
    await fs.symlink(elsewhere, path.join(target, 'iCloud Media Mover', '2021'));
    const mover = await copied(item('A'));
    expect(statuses(mover)).toEqual([['A', 'failed']]);
    await expect(fs.readdir(elsewhere, { recursive: true })).resolves.toEqual([]);
  });

  it.each([
    ['is moved to the Shared Photo Library', () => sharing.set('A', 'shared')],
    ['is edited in Photos', () => fake({ size: 16, items: { A: { modified: '2025-01-01T00:00:00Z' } } })],
  ])('keeps an item that %s while the copies are being checked', async (_case, change) => {
    const mover = await copied(item('A'));
    const hash = drive.hash;
    const spy = vi.spyOn(drive, 'hash').mockImplementation(async (file) => {
      await change();
      return hash(file);
    });
    await expect(removeAll(mover)).resolves.toEqual([]);
    spy.mockRestore();
    expect(await removedFromPhotos()).toEqual([]);
  });

  it('removes nothing when the chosen folder itself became a shortcut', async () => {
    const mover = await copied(item('A'));
    await fs.rename(target, `${target}-elsewhere`);
    await fs.symlink(`${target}-elsewhere`, target);
    await expect(removeAll(mover)).resolves.toEqual([]);
    expect(await removedFromPhotos()).toEqual([]);
  });

  it('does not count a copy that was replaced by a shortcut', async () => {
    const mover = await copied(item('A'));
    const real = path.join(root, 'moved-away');
    await fs.rename(copyOf('IMG_A.JPG'), real);
    await fs.symlink(real, copyOf('IMG_A.JPG'));
    await expect(removeAll(mover)).resolves.toEqual([]);
    expect(await removedFromPhotos()).toEqual([]);
  });

  it('does not overwrite a different file that has the same name', async () => {
    await fs.mkdir(path.dirname(copyOf('x')), { recursive: true });
    await fs.writeFile(copyOf('IMG_A.JPG'), 'someone else');
    await copied(item('A'));
    await expect(fs.readFile(copyOf('IMG_A.JPG'), 'utf8')).resolves.toBe('someone else');
    await expect(fs.readFile(copyOf('IMG_A_A.JPG'), 'utf8')).resolves.toBe('A'.padEnd(16, '.'));
  });

  it.each([
    ['the drive is unplugged', () => (connected = false), () => (connected = true), /not connected/],
    ['the drive is full', () => (diskFull = true), () => (diskFull = false), /No space left/],
  ])('stops the run when %s and resumes without duplicates', async (_case, breakIt, fix, reason) => {
    const mover = await openMover();
    await mover.start([item('A'), item('B')], destination(), 'month');
    breakIt();
    await mover.run();
    expect(mover.state().stopReason).toMatch(reason);
    expect(statuses(mover)).toEqual([
      ['A', 'pending'],
      ['B', 'pending'],
    ]);
    fix();
    await mover.run();
    expect(mover.state().job?.copied.count).toBe(2);
    expect((await fs.readdir(path.dirname(copyOf('x')))).sort()).toEqual(['IMG_A.JPG', 'IMG_A.photos.json', 'IMG_B.JPG', 'IMG_B.photos.json']);
  });

  it('pauses after the current item and picks the move up again after a restart with a torn log line', async () => {
    const mover = await openMover();
    await mover.start([item('A'), item('B')], destination(), 'month');
    const run = mover.run();
    mover.pause();
    await run;
    expect(mover.state().job?.copied.count).toBeLessThan(2);
    const jobs = path.join(root, 'data', 'jobs');
    const [log] = await fs.readdir(jobs);
    await fs.appendFile(path.join(jobs, log), '{"type":"removed","ids":["A"');

    const reopened = await openMover();
    await reopened.run();
    expect(await removedFromPhotos()).toEqual(['A', 'B']);
    expect(reopened.state().job?.copied.count).toBe(2);
  });

  it('refuses a damaged move history instead of starting over', async () => {
    await copied(item('A'));
    const jobs = path.join(root, 'data', 'jobs');
    const [log] = await fs.readdir(jobs);
    await fs.appendFile(path.join(jobs, log), 'garbage\n');
    await expect(openMover()).rejects.toThrow(/damaged/);
  });

  it('leaves everything in Photos when the confirmation is declined', async () => {
    await fake({ decline: true });
    const mover = await copied(item('A'));
    await expect(removeAll(mover)).resolves.toEqual([]);
    expect(mover.state()).toMatchObject({ stopReason: expect.stringMatching(/still in Photos/), job: { phase: 'run' } });
    await fake({ size: 16 });
    await expect(removeAll(mover)).resolves.toEqual(['A']);
  });

  it('asks Photos once for large videos and reports that it is waiting for the answer (ICLOUDMOVE-38)', async () => {
    const running: (string | null)[] = [];
    const mover = await openMover(currentSharing, (state) => running.push(state.running));
    await mover.start([item('A', { bytes: 4e9 }), item('B', { bytes: 3e9 })], destination(), 'month');
    await mover.run();
    const requests = (await fs.readFile(await jobFile(), 'utf8')).split('\n').filter((line) => line.includes('removalRequested'));
    expect(requests.map((line) => (JSON.parse(line) as { ids: string[] }).ids)).toEqual([['A', 'B']]);
    expect(running.filter((step) => step === 'confirming')).toHaveLength(1);
    expect(running.at(-1)).toBeNull();
  });

  it('stops re-reading copies once paused during the check before removal (ICLOUDMOVE-38)', async () => {
    const mover = await openMover();
    const read = drive.hash;
    let checked = 0;
    const hash = vi.spyOn(drive, 'hash').mockImplementation((file) => {
      if (mover.state().running === 'removing') mover.pause();
      if (mover.state().running === 'pausing') checked += 1;
      return read(file);
    });
    await mover.start([item('A'), item('B'), item('C')], destination(), 'month');
    await mover.run();
    hash.mockRestore();
    expect(checked).toBe(2);
    expect(await removedFromPhotos()).toEqual([]);
  });

  it('splits a run into a second request only past 500 items (ICLOUDMOVE-38)', async () => {
    const mover = await openMover();
    await mover.start(Array.from({ length: 501 }, (_, index) => item(`N${index}`)), destination(), 'month');
    expect(mover.state().job).toMatchObject({ batches: 2, total: { count: 501 } });
  });

  it('will not start when the drive cannot hold everything marked', async () => {
    const mover = await openMover();
    await expect(mover.start([item('A', { bytes: ROOMY })], destination(), 'month')).rejects.toThrow(/room/);
  });
});

const mixed = () => [item('A', { action: 'move' }), item('B'), item('C', { action: 'delete' })];
const jobFile = async () => {
  const folder = path.join(root, 'data', 'jobs');
  const [name] = await fs.readdir(folder);
  return path.join(folder, name);
};

describe('a run with a different action for each item', () => {
  it('copies, removes and deletes exactly what each action says, deletions last in their own request', async () => {
    const mover = await openMover();
    await mover.start(mixed(), destination(), 'month');
    await mover.run();
    const log = await fs.readFile(await jobFile(), 'utf8');
    const requests = log.split('\n').filter((line) => line.includes('removalRequested'));
    expect(requests.map((line) => (JSON.parse(line) as { ids: string[] }).ids)).toEqual([['B'], ['C']]);
    expect(await removedFromPhotos()).toEqual(['B', 'C']);
    await expect(fs.readdir(path.dirname(copyOf('x')))).resolves.toEqual(['IMG_A.JPG', 'IMG_A.photos.json', 'IMG_B.JPG', 'IMG_B.photos.json']);
    await expect(mover.finish()).resolves.toEqual(['A', 'B', 'C']);
  });

  it('ends the same way after being cut off after any step, and never removes a Move item', async () => {
    const first = await openMover();
    await first.start(mixed(), destination(), 'month');
    await first.run();
    const file = await jobFile();
    const lines = (await fs.readFile(file, 'utf8')).split('\n').filter(Boolean);
    const events = lines.map((line) => JSON.parse(line) as { type: string; ids?: string[] });
    for (let kept = 1; kept < lines.length; kept += 1) {
      const last = events[kept - 1];
      const logged = events.slice(0, kept).flatMap((event) => (event.type === 'removed' ? (event.ids ?? []) : []));
      const unlogged = last.type === 'removalRequested' ? [[], last.ids ?? []] : [[]];
      for (const happened of unlogged) {
        await fs.writeFile(file, `${lines.slice(0, kept).join('\n')}\n`);
        await fs.writeFile(path.join(library, 'removed.json'), JSON.stringify([...logged, ...happened]));
        const reopened = await openMover();
        await reopened.run();
        expect(await removedFromPhotos()).toEqual(['B', 'C']);
        expect(reopened.state().job).toMatchObject({ phase: 'done', removed: { count: 2 }, copied: { count: 2 }, failed: 0 });
      }
    }
  });

  it.each([
    ['move and delete', 'moveDelete' as const],
    ['delete', 'delete' as const],
  ])('keeps the item when the %s request is declined, then removes it on a retry or leaves it on request', async (_case, action) => {
    await fake({ decline: true });
    const mover = await openMover();
    await mover.start([item('A', { action })], destination(), 'month');
    await mover.run();
    expect(await removedFromPhotos()).toEqual([]);
    expect(mover.state().job?.phase).toBe('run');
    await mover.keep();
    expect(mover.state().job?.phase).toBe('done');
    await expect(mover.finish()).resolves.toEqual([]);
    await mover.start([item('A', { action })], destination(), 'month');
    await mover.run();
    await fake({});
    await expect(mover.run()).resolves.toEqual(['A']);
  });

  it('keeps an item the review listed as staying, even if what blocked it has cleared (ICLOUDMOVE-37)', async () => {
    const mover = await openMover();
    await mover.start([item('A', { keep: 'It was shared at the review.' })], destination(), 'month');
    await mover.run();
    expect(await removedFromPhotos()).toEqual([]);
    expect(mover.state().job?.items[0].reason).toBe('It was shared at the review.');
  });

  it.each(['moveDelete' as const, 'delete' as const])('does not ask to remove once paused during the checks of a %s item (ICLOUDMOVE-37)', async (action) => {
    let pauseNow = false;
    const mover = await openMover((ids) => {
      if (pauseNow) mover.pause();
      return new Map(ids.map((id) => [id, 'none']));
    });
    await mover.start([item('A', { action })], destination(), 'month');
    pauseNow = true;
    await mover.run();
    expect(await removedFromPhotos()).toEqual([]);
  });

  it('neither copies nor deletes an item edited after the review', async () => {
    const seen = { modified: '2020-01-01T00:00:00Z', resources: ['photo:IMG_A.JPG'] };
    const mover = await openMover();
    await mover.start([item('A', { seen }), item('C', { action: 'delete', seen })], destination(), 'month');
    await mover.run();
    expect(await removedFromPhotos()).toEqual([]);
    expect(mover.state().job?.items.map((entry) => entry.reason)).toEqual([expect.stringMatching(/changed/), expect.stringMatching(/changed/)]);
  });

  it('resumes a move saved by the earlier version without removing anything by itself', async () => {
    const jobs = path.join(root, 'data', 'jobs');
    await fs.mkdir(jobs, { recursive: true });
    const items = [item('A', { action: undefined }), item('B', { action: undefined })];
    const created = { type: 'created', at: 'x', folder: target, volumeUuid: 'SPARE', volumeName: 'Spare', layout: 'month', items, batches: [['A', 'B']] };
    await fs.writeFile(path.join(jobs, 'old.jsonl'), `${JSON.stringify(created)}\n`);
    const mover = await openMover();
    await mover.run();
    expect(await removedFromPhotos()).toEqual([]);
    expect(mover.state().job).toMatchObject({ askBeforeRemoving: true, copied: { count: 2 } });
    await expect(mover.remove(['B'])).resolves.toEqual(['B']);
    expect(await removedFromPhotos()).toEqual(['B']);
  });

  it('writes runs where the earlier version does not look for them', async () => {
    await copied(item('A'));
    expect((await fs.readdir(path.join(root, 'data', 'jobs'))).filter((name) => name.endsWith('.jsonl'))).toEqual([]);
  });
});

describe('a resumed run whose earlier copies were spoiled (ICLOUDMOVE-29)', () => {
  const PARTS = [
    { name: 'IMG_1.HEIC', type: 'photo', content: 'still' },
    { name: 'IMG_1.MOV', type: 'pairedVideo', content: 'motion' },
    { name: 'IMG_1.DNG', type: 'alternatePhoto', content: 'raw' },
    { name: 'FullSizeRender.jpg', type: 'editedPhoto', content: 'edited' },
  ];
  const remove = (name: string) => fs.rm(copyOf(name));
  const overwrite = (name: string) => fs.writeFile(copyOf(name), 'x');
  const spoiled = ['IMG_1.HEIC', 'IMG_1.MOV', 'IMG_1.DNG', 'IMG_1_edited.jpg', 'IMG_1.photos.json'].flatMap((name) => [
    { name, damage: 'missing', spoil: remove },
    { name, damage: 'changed', spoil: overwrite },
  ]);
  const actions = ['move', 'moveDelete'] as const;

  const stoppedAfterFirst = async (action: MoveItem['action']) => {
    await fake({ items: { A: { files: PARTS } } });
    const mover = await openMover();
    await mover.start([item('A', { action }), item('B', { action })], destination(), 'month');
    const copy = drive.copy;
    const spy = vi.spyOn(drive, 'copy').mockImplementation(async (source, to) => {
      if (to.includes('IMG_B')) throw new HelperError('unplugged', 6);
      return copy(source, to);
    });
    await mover.run();
    spy.mockRestore();
    expect(statuses(mover)).toEqual([['A', 'copied'], ['B', 'pending']]);
    return mover;
  };

  const expectFirstFailed = async (mover: Mover) => {
    expect(mover.state().job).toMatchObject({ phase: 'done', copied: { count: 1 }, failed: 1 });
    expect(mover.state().job?.items.find(({ id }) => id === 'A')?.reason).toMatch(/missing or different/);
    expect(await removedFromPhotos()).not.toContain('A');
    await expect(mover.finish()).resolves.not.toContain('A');
  };

  it.each(actions.flatMap((action) => spoiled.map((entry) => ({ action, ...entry }))))(
    'reports a $action item as failed when $name is $damage',
    async ({ action, name, spoil }) => {
      await stoppedAfterFirst(action);
      await spoil(name);
      const reopened = await openMover();
      await reopened.run();
      await expectFirstFailed(reopened);
    },
  );

  it('notices it when the run is resumed without reopening the app', async () => {
    const mover = await stoppedAfterFirst('move');
    await remove('IMG_1.MOV');
    await mover.run();
    await expectFirstFailed(mover);
  });

  it.each([
    ['resuming', (mover: Mover) => mover.run()],
    ['keeping the rest', (mover: Mover) => mover.keep()],
  ])('notices it in a chunk that was already closed, when %s ends the run', async (_case, end) => {
    await fake({ decline: true });
    const first = await openMover();
    await first.start([item('A', { action: 'move' }), item('C', { action: 'delete' })], destination(), 'month');
    await first.run();
    expect(first.state().job).toMatchObject({ phase: 'run', batch: 2 });
    await remove('IMG_A.JPG');
    await fake({});
    const reopened = await openMover();
    await end(reopened);
    expect(reopened.state().job).toMatchObject({ phase: 'done', copied: { count: 0 }, failed: 1 });
  });

  const stoppedAtDeletion = async (action: MoveItem['action']) => {
    await fake({ decline: action === 'move' });
    const mover: Mover = await openMover(currentSharing, (state) => {
      if (state.running === 'removing' && state.job?.stage === 'delete') mover.pause();
    });
    await mover.start([item('A', { action }), item('C', { action: 'delete' })], destination(), 'month');
    await mover.run();
    await fake({});
    expect(mover.state().job).toMatchObject({ phase: 'run', batch: 2 });
  };
  const receipt = async () => {
    const folder = path.join(target, 'iCloud Media Mover', 'Move records');
    const name = (await fs.readdir(folder)).find((entry) => entry.endsWith('.txt')) ?? '';
    return fs.readFile(path.join(folder, name), 'utf8');
  };

  it('warns about an item already removed from Photos, and points to Recently Deleted', async () => {
    await stoppedAtDeletion('moveDelete');
    await remove('IMG_A.JPG');
    const reopened = await openMover();
    await reopened.run();
    expect(reopened.state().job).toMatchObject({ phase: 'done', copied: { count: 0 }, removed: { count: 2 } });
    expect(reopened.state().job?.items).toMatchObject([{ id: 'A', status: 'removed', reason: expect.stringMatching(/Recently Deleted/) }]);
    expect(await receipt()).toMatch(/IMG_A\.JPG \| 2021-03-04 \| copy missing or different/);
  });

  it('fails an item whose copy cannot be read and still finishes the run', async () => {
    await stoppedAtDeletion('move');
    const reopened = await openMover();
    const spy = vi.spyOn(drive, 'hash').mockRejectedValue(new HelperError('Permission denied', 13));
    await reopened.run();
    spy.mockRestore();
    expect(reopened.state().job).toMatchObject({ phase: 'done', copied: { count: 0 }, failed: 1 });
    expect(reopened.state().job?.items[0].reason).toMatch(/could not be read: Permission denied/);
  });

  it.each([6, 19])('stops without blaming the copy when the drive goes away while it is read (code %i)', async (code) => {
    await stoppedAtDeletion('moveDelete');
    const reopened = await openMover();
    const spy = vi.spyOn(drive, 'hash').mockRejectedValue(new HelperError('Device not configured', code));
    await reopened.run();
    spy.mockRestore();
    expect(reopened.state()).toMatchObject({ stopReason: expect.stringMatching(/Checking stopped/), job: { phase: 'run', copied: { count: 1 } } });
    await reopened.run();
    expect(reopened.state().job).toMatchObject({ phase: 'done', copied: { count: 1 }, items: [] });
  });

  it('corrects the record on the drive after the drive dropped out before it was written', async () => {
    await stoppedAtDeletion('move');
    await remove('IMG_A.JPG');
    const reopened: Mover = await openMover(currentSharing);
    let checks = 0;
    const spy = vi.spyOn(drive, 'volume').mockImplementation(async () => {
      if (reopened.state().running === 'checking') checks += 1;
      if (checks > 2) throw new Error('no such volume');
      return volume('SPARE');
    });
    await reopened.run();
    spy.mockRestore();
    expect(reopened.state().job).toMatchObject({ phase: 'run', failed: 1 });
    const again = await openMover();
    await again.run();
    expect(again.state().job?.phase).toBe('done');
    expect(await receipt()).toMatch(/IMG_A\.JPG \| 2021-03-04 \| not copied/);
  });

  it('does not call the run done while the drive is unplugged or the check is paused', async () => {
    await fake({ decline: true });
    const first = await openMover();
    await first.start([item('A', { action: 'move' }), item('B', { action: 'move' }), item('C', { action: 'delete' })], destination(), 'month');
    await first.run();
    await fake({});
    let pauseNow = true;
    const reopened: Mover = await openMover(currentSharing, (state) => {
      if (pauseNow && state.running === 'checking') reopened.pause();
    });
    await reopened.run();
    expect(reopened.state()).toMatchObject({ running: null, job: { phase: 'run' } });
    pauseNow = false;
    connected = false;
    await reopened.run();
    expect(reopened.state()).toMatchObject({ stopReason: expect.stringMatching(/not connected/), job: { phase: 'run' } });
    connected = true;
    await reopened.run();
    expect(reopened.state().job).toMatchObject({ phase: 'done', copied: { count: 2 }, failed: 0 });
  });
});

describe('the app’s own files', () => {
  const linkedAway = async (name: string) => {
    const precious = path.join(root, 'precious');
    await fs.writeFile(precious, 'precious without a newline');
    await fs.mkdir(path.dirname(path.join(root, 'data', name)), { recursive: true });
    return { precious, link: path.join(root, 'data', name) };
  };

  it.each([
    ['a symbolic link', fs.symlink],
    ['a hard link', fs.link],
  ])('refuses a move log that is %s, leaving the file it points to alone (ICLOUDMOVE-37)', async (_case, make) => {
    const { precious, link } = await linkedAway('jobs/planted.jsonl');
    await make(precious, link);
    await expect(openMover()).rejects.toThrow(/will not use/);
    await expect(fs.readFile(precious, 'utf8')).resolves.toBe('precious without a newline');
  });

  it.each(['jobs', 'staging'])('refuses a %s folder that is a link, and deletes nothing behind it (ICLOUDMOVE-37)', async (name) => {
    const elsewhere = path.join(root, 'elsewhere');
    await fs.mkdir(elsewhere);
    await fs.writeFile(path.join(elsewhere, 'keep'), 'keep');
    await fs.mkdir(path.join(root, 'data'));
    await fs.symlink(elsewhere, path.join(root, 'data', name));
    await expect(openMover()).rejects.toThrow(/will not use/);
    await expect(fs.readdir(elsewhere)).resolves.toEqual(['keep']);
  });

  it('does not resume a saved run onto a folder that would be refused today (ICLOUDMOVE-37)', async () => {
    const mover = await openMover();
    await mover.start([item('A')], destination(), 'month');
    refused = 'That folder is on this Mac’s own disk.';
    await mover.run();
    expect(mover.state().stopReason).toMatch(/own disk/);
    expect(statuses(mover)).toEqual([['A', 'pending']]);
    expect(await removedFromPhotos()).toEqual([]);
  });
});

describe('choosing where copies go', () => {
  it.each([
    ['a Photos library', 'Old.photoslibrary', {}, /Photos library/],
    ['iCloud Drive', 'Mobile Documents', {}, /iCloud/],
    ['this Mac’s own disk', 'plain', { internal: true }, /own disk/],
    ['a disk image', 'plain', { virtual: true }, /disk image/],
    ['a read-only drive', 'plain', { readOnly: true }, /read-only/],
    ['a good drive', 'plain', {}, null],
  ])('judges %s', async (_case, name, changes, problem) => {
    const folder = path.join(target, name);
    await fs.mkdir(folder);
    const probe: Drive = { ...drive, volume: async (asked) => (asked === folder ? volume('SPARE', changes) : volume('MAC')) };
    const found = await inspectFolder(probe, folder, [root]);
    if (problem) expect(found.problem).toMatch(problem);
    else expect(found.problem).toBeNull();
  });
});

it('keeps tests away from the real Photos library', async () => {
  const photos = createPhotos(process.env, path.join(root, 'photos-helper'));
  await expect(photos.remove(['A'])).rejects.toThrow(/cannot reach the real Photos library/);
});
