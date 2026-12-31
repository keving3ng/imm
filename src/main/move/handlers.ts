import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { LAYOUTS, type DriveCheck, type Layout, type MoveState, type Review, type Staged } from '../../shared/move';
import type { LibraryItem, LibraryMap } from '../../shared/libraryMap';
import { helperDrive, inspectFolder, type Drive } from './drive';
import { isStaged } from '../marks';
import { Mover, statfsFree, type Destination } from './mover';
import { createPhotos } from './photos';
import { fingerprint, planItems, reviewPlan, type Plan } from './plan';

export interface MoveSetup {
  dataFolder: string;
  helperPath: string;
  homeFolder: string;
  libraryPath: string;
  readLibrary: () => Promise<LibraryMap>;
  assertTestedMacos: () => void;
  env: Record<string, string | undefined>;
  pickFolder: () => Promise<string | null>;
  reveal: (folder: string) => void;
  staged: () => Promise<Staged>;
  drive?: Drive;
  onChange: (state: MoveState) => void;
}

const STALE = 'Something changed since the review. Review again before starting.';

function sameStaged(a: Staged, b: Staged): boolean {
  const ids = Object.keys(a);
  return ids.length === Object.keys(b).length && ids.every((id) => a[id] === b[id]);
}

export function createMoveHandlers(setup: MoveSetup) {
  const testMode = Boolean(setup.env.ICLOUD_MOVER_FAKE_PHOTOS);
  const drive = setup.drive ?? helperDrive(setup.helperPath);
  let library: Map<string, LibraryItem> | null = null;
  const sharingNow = async (ids: string[]) => {
    const now = new Map((await setup.readLibrary()).items.map((item) => [item.id, item.sharing ?? 'none']));
    return new Map(ids.map((id) => [id, now.get(id) ?? 'unknown']));
  };
  const photos = createPhotos(setup.env, setup.helperPath);
  const mover = new Mover({
    sharingNow,
    photos,
    drive,
    destinationProblem: async (folder) => (await inspectFolder(drive, folder, [setup.homeFolder, setup.libraryPath], testMode)).problem,
    dataFolder: setup.dataFolder,
    testMode,
    onChange: setup.onChange,
  });
  const loaded = mover.load();
  let destination: Destination | null = null;

  let reviewed: { id: string; staged: Staged; layout: Layout; print: string } | null = null;

  const currentDestination = async (): Promise<Destination | null> => {
    if (!destination) return null;
    const { volume, problem } = await inspectFolder(drive, destination.folder, [setup.homeFolder, setup.libraryPath], testMode).catch(
      (error: unknown) => {
        throw new Error(`The drive “${destination?.volumeName}” is not connected.`, { cause: error });
      },
    );
    if (problem) throw new Error(problem);
    if (volume.uuid !== destination.volumeUuid) throw new Error('This is not the drive you chose. Choose the folder again, then Review again.');
    return { ...destination, volumeName: volume.name, freeBytes: volume.free };
  };

  const makePlan = async (staged: Staged, layout: Layout) => {
    if (!library) throw new Error('Read the photo library first');
    const items = new Map((await setup.readLibrary()).items.map((item) => [item.id, item]));
    const ids = Object.keys(staged).filter((id) => items.get(id)?.place === 'library');
    const plan: Plan = planItems(staged, items, ids.length ? await photos.inspect(ids) : []);
    const copying = plan.items.some((item) => item.action !== 'delete');
    const target = copying ? await currentDestination() : null;
    if (copying && !target) throw new Error('Choose a drive first');
    return { plan, ids, items, target, print: fingerprint(plan, layout, target) };
  };

  return {
    async readLibrary(): Promise<LibraryMap> {
      const map = await setup.readLibrary();
      library = new Map(map.items.map((item) => [item.id, item]));
      return map;
    },
    async state(): Promise<MoveState> {
      await loaded;
      return mover.state();
    },
    async chooseDrive(): Promise<DriveCheck | null> {
      if (!library) throw new Error('Read the photo library first');
      const chosen = await setup.pickFolder();
      if (!chosen) return null;
      destination = null;
      reviewed = null;
      const { folder, volume, problem } = await inspectFolder(drive, chosen, [setup.homeFolder, setup.libraryPath], testMode);
      if (!problem) destination = { folder, volumeUuid: volume.uuid, volumeName: volume.name, freeBytes: volume.free };
      return { folder, volumeName: volume.name, freeBytes: volume.free, problem };
    },
    async review(staged: unknown, layout: unknown): Promise<Review> {
      await loaded;
      reviewed = null;
      if (!isStaged(staged)) throw new Error('Expected a staged list');
      const chosen = LAYOUTS.find((option) => option.id === layout)?.id;
      if (!chosen) throw new Error('Unknown folder layout');
      const { plan, ids, items, target, print } = await makePlan(staged, chosen);
      const id = randomUUID();
      reviewed = { id, staged, layout: chosen, print };
      return reviewPlan(plan, {
        id,
        checked: ids,
        destination: target,
        macFreeBytes: await statfsFree(setup.homeFolder),
        localBytes: (itemId) => items.get(itemId)?.local ?? 0,
      });
    },
    async start(reviewId: unknown, confirmedDeletion: unknown): Promise<void> {
      await loaded;
      setup.assertTestedMacos();
      const approved = reviewed;
      if (!approved || approved.id !== reviewId) throw new Error(STALE);
      if (!sameStaged(await setup.staged(), approved.staged)) throw new Error(STALE);
      const { plan, target, print } = await makePlan(approved.staged, approved.layout);
      if (print !== approved.print) throw new Error(STALE);
      if (confirmedDeletion !== true && plan.items.some((item) => item.action === 'delete')) {
        throw new Error('Confirm the items that will be deleted with no copy');
      }
      reviewed = null;
      await mover.start(plan.items, target, approved.layout, plan.skipped);
    },
    run: async (): Promise<string[]> => {
      setup.assertTestedMacos();
      return mover.run();
    },
    pause: () => mover.pause(),
    remove: (ids: unknown) => {
      if (!Array.isArray(ids)) throw new Error('Expected a list of items');
      return mover.remove(ids.map(String));
    },
    keep: () => mover.keep(),
    finish: () => mover.finish(),
    history: () => mover.history(),
    async reveal(id: unknown): Promise<void> {
      const entry = (await mover.history()).find((candidate) => candidate.id === id);
      if (entry?.folder) setup.reveal(path.join(entry.folder, 'iCloud Media Mover'));
    },
  };
}
