import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expect, it, onTestFinished } from 'vitest';
import { readPhotosLibrary } from '../src/main/libraryAccess';
import type { Drive } from '../src/main/move/drive';
import { createMoveHandlers } from '../src/main/move/handlers';
import type { LibraryItem } from '../src/shared/libraryMap';
import type { Staged } from '../src/shared/move';

const helperPath = path.resolve('dist-helper/photos-helper');
const ONE_BYTE_SHA256 = '2d711642b726b04401627ca9fbac32f5c8530fb1903cc4db02258717921a4881';

function openInterruptedMove(assertTestedMacos = () => undefined, internal = false, copied = true) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'move-handlers-')));
  onTestFinished(() => fs.rmSync(root, { recursive: true, force: true }));
  const { result } = JSON.parse(execFileSync(helperPath, ['volume', root], { encoding: 'utf8' })) as { result: { uuid: string } };
  fs.mkdirSync(path.join(root, 'settings/jobs'), { recursive: true });
  fs.mkdirSync(path.join(root, 'photos'));
  fs.writeFileSync(path.join(root, 'copy'), 'x');
  const item = { id: 'A', name: 'A.JPG', day: '2024-01-01', kind: 'Photos', bytes: 1, sizeUnknown: false, sharing: 'none' };
  const files = [{ rel: 'copy', bytes: 1, sha256: ONE_BYTE_SHA256 }];
  const events = [
    { type: 'created', at: 'x', folder: root, volumeUuid: result.uuid, volumeName: 'Drive', layout: 'flat', items: [item], batches: [['A']] },
    { type: 'copied', id: 'A', modified: '2024-01-01T00:00:00Z', resources: ['photo:IMG_A.JPG'], files },
  ];
  fs.writeFileSync(path.join(root, 'settings/jobs/one.jsonl'), events.slice(0, copied ? events.length : 1).map((event) => `${JSON.stringify(event)}\n`).join(''));
  return createMoveHandlers({
    dataFolder: path.join(root, 'settings'),
    helperPath,
    homeFolder: path.join(root, 'photos'),
    libraryPath: path.join(root, 'photos'),
    readLibrary: () =>
      readPhotosLibrary('26.0', () => Promise.reject(Object.assign(new Error('not permitted'), { code: 'EPERM' }))),
    assertTestedMacos,
    env: { ICLOUD_MOVER_FAKE_PHOTOS: path.join(root, 'photos') },
    pickFolder: () => Promise.resolve(null),
    reveal: () => undefined,
    staged: () => Promise.resolve({}),
    drive: {
      volume: async (asked) => ({ uuid: asked === root ? result.uuid : 'MAC', mount: asked, name: 'Drive', internal: internal && asked === root, virtual: false, readOnly: false, free: 1e12 }),
      copy: async () => undefined,
      hash: async () => ONE_BYTE_SHA256,
    },
    onChange: () => undefined,
  });
}

it('says how to get access back when a reopened move cannot read the library (ICLOUDMOVE-33: it said to wait)', async () => {
  const move = openInterruptedMove();
  await move.state();
  await move.remove(['A']);
  const { stopReason, job } = await move.state();
  expect(stopReason).toContain('Full Disk Access');
  expect(job?.removed.count).toBe(0);
});

it('does not go on copying a reopened move on an untested macOS (ICLOUDMOVE-33)', async () => {
  const move = openInterruptedMove(() => {
    throw new Error('not tested on this macOS');
  });
  await move.state();
  await expect(move.run()).rejects.toThrow('not tested on this macOS');
});

it.each([
  ['resumed', false, (move: ReturnType<typeof openInterruptedMove>) => move.run()],
  ['asked to remove', true, (move: ReturnType<typeof openInterruptedMove>) => move.remove(['A'])],
])('refuses a saved run %s onto this Mac’s own disk (ICLOUDMOVE-37)', async (_case, copied, act) => {
  const move = openInterruptedMove(undefined, true, copied);
  await move.state();
  await act(move);
  const { stopReason, job } = await move.state();
  expect(stopReason).toContain('on this Mac’s own disk');
  expect(job?.removed.count).toBe(0);
});

function openReview() {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'move-review-')));
  onTestFinished(() => fs.rmSync(root, { recursive: true, force: true }));
  const folder = path.join(root, 'drive');
  fs.mkdirSync(folder);
  fs.mkdirSync(path.join(root, 'photos'));
  fs.mkdirSync(path.join(root, 'home'));
  const world = { uuid: 'SPARE', staged: { A: 'moveDelete', C: 'delete' } as Staged };
  const entry = (id: string): LibraryItem => ({
    id,
    name: `IMG_${id}.JPG`,
    day: '2021-03-04',
    kind: 'Photos',
    place: 'library',
    cloud: 1000,
    local: 0,
    cloudUnknown: false,
    localUnknown: false,
    sharing: 'none',
  });
  const drive: Drive = {
    volume: async (asked) => {
      const onSpare = asked === folder;
      return { uuid: onSpare ? world.uuid : 'MAC', mount: asked, name: 'Spare', internal: !onSpare, virtual: false, readOnly: false, free: 1e12 };
    },
    copy: async () => undefined,
    hash: async () => '',
  };
  const move = createMoveHandlers({
    dataFolder: path.join(root, 'settings'),
    helperPath,
    homeFolder: path.join(root, 'home'),
    libraryPath: path.join(root, 'photos'),
    readLibrary: async () => ({ items: [entry('A'), entry('C')], previewBytesOnMac: 0, sharedExcluded: 0 }),
    assertTestedMacos: () => undefined,
    env: { ICLOUD_MOVER_FAKE_PHOTOS: path.join(root, 'photos') },
    pickFolder: () => Promise.resolve(folder),
    reveal: () => undefined,
    staged: () => Promise.resolve(world.staged),
    drive,
    onChange: () => undefined,
  });
  const edit = () => fs.writeFileSync(path.join(root, 'photos/library.json'), JSON.stringify({ items: { A: { modified: '2030-01-01T00:00:00Z' } } }));
  const review = async () => {
    await move.readLibrary();
    await move.chooseDrive();
    return move.review(world.staged, 'month');
  };
  return { move, world, edit, review, root };
}

it.each([
  ['the staged list changed', ({ world }: ReturnType<typeof openReview>) => (world.staged = { A: 'move', C: 'delete' })],
  ['the drive was swapped', ({ world }: ReturnType<typeof openReview>) => (world.uuid = 'OTHER')],
  ['an item was edited', ({ edit }: ReturnType<typeof openReview>) => edit()],
])('starts nothing from a review made before %s', async (_case, change) => {
  const setup = openReview();
  const { id } = await setup.review();
  change(setup);
  await expect(setup.move.start(id, true)).rejects.toThrow(/Review again/);
  expect((await setup.move.state()).job).toBeNull();
});

it('does not review onto a different disk now found at the chosen path (ICLOUDMOVE-37)', async () => {
  const { move, world } = openReview();
  await move.readLibrary();
  await move.chooseDrive();
  world.uuid = 'OTHER';
  await expect(move.review(world.staged, 'month')).rejects.toThrow(/not the drive you chose/);
});

it('reviews without changing anything, and starts deletions only once they are confirmed', async () => {
  const { move, review, root } = openReview();
  const made = await review();
  expect(made).toMatchObject({ problem: null, deletions: [{ id: 'C' }], chunks: [{ kind: 'copy' }, { kind: 'delete' }] });
  expect(fs.readdirSync(path.join(root, 'drive'))).toEqual([]);
  expect(fs.existsSync(path.join(root, 'settings/jobs'))).toBe(false);
  await expect(move.start(made.id, false)).rejects.toThrow(/Confirm/);
  await move.start(made.id, true);
  expect((await move.state()).job).toMatchObject({ batches: 2 });
});
