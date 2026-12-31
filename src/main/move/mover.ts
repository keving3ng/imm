import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import {
  DRIVE_MARGIN_BYTES,
  MAC_RESERVE_BYTES,
  planRun,
  type HistoryEntry,
  type JobItem,
  type Layout,
  type MoveItem,
  type MoveState,
  type Note,
} from '../../shared/move';
import type { Sharing } from '../../shared/libraryMap';
import { ensureFolder, HelperError, isRealFile, pathExists, requireUnmoved, syncFolder, type Drive } from './drive';
import { JobLog, REVIEWED_MARK, type CopiedFile, type JobEvent } from './jobLog';
import { applyEvent, batchItems, foldJob, historyEntry, outstanding, viewJob, type Job } from './jobState';
import { ARCHIVE_FOLDER, fileNames, itemFolder } from './names';
import type { AssetInfo, ExportedFile, Photos } from './photos';
import { changedSince, missingPart, removalBlock } from './rules';
import { requireOwnFolder } from '../safeFiles';

export interface MoverOptions {
  photos: Photos;
  drive: Drive;
  dataFolder: string;
  testMode: boolean;
  destinationProblem: (folder: string) => Promise<string | null>;
  onChange: (state: MoveState) => void;
  macFreeBytes?: (folder: string) => Promise<number>;
  sharingNow: (ids: string[]) => Promise<Map<string, Sharing>>;
}

export interface Destination {
  folder: string;
  volumeUuid: string;
  volumeName: string;
  freeBytes: number;
}

class StopRun extends Error {}

const STOPPING_CODES = new Set(['ENOSPC', 'EROFS', 'EIO', 'ENXIO', 'ENODEV']);
const CHANGED_REASON = 'It changed in Photos after you reviewed it. Review it again.';

export async function statfsFree(folder: string): Promise<number> {
  const stats = await fs.statfs(folder);
  return stats.bavail * stats.bsize;
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function stopsRun(error: unknown): boolean {
  if (error instanceof StopRun) return true;
  if (error instanceof HelperError) return error.stopsRun;
  return STOPPING_CODES.has((error as NodeJS.ErrnoException).code ?? '');
}

export class Mover {
  private readonly log: JobLog;
  private job: Job | null = null;
  private running: MoveState['running'] = null;
  private current: MoveState['current'] = null;
  private stopReason: string | null = null;
  private busy = false;
  private destinationChecked = false;
  private readonly intact = new Set<string>();

  constructor(private readonly options: MoverOptions) {
    this.log = new JobLog(path.join(options.dataFolder, 'jobs'));
  }

  async load(): Promise<void> {
    await this.clearStaging();
    for (const id of (await this.log.ids()).reverse()) {
      const job = foldJob(id, await this.log.read(id));
      if (job && !job.finished) {
        this.job = job;
        return;
      }
    }
  }

  state(): MoveState {
    return {
      job: this.job && viewJob(this.job),
      running: this.running,
      current: this.current,
      stopReason: this.stopReason,
      testMode: this.options.testMode,
    };
  }

  start(items: MoveItem[], destination: Destination | null, layout: Layout, skipped: Note[] = []): Promise<void> {
    return this.exclusive(() => this.startJob(items, destination, layout, skipped));
  }

  private async exclusive<T>(action: () => Promise<T>): Promise<T> {
    if (this.busy) throw new Error('Wait for the current step to finish');
    this.busy = true;
    this.destinationChecked = false;
    try {
      return await action();
    } finally {
      this.busy = false;
    }
  }

  private async startJob(items: MoveItem[], destination: Destination | null, layout: Layout, skipped: Note[]): Promise<void> {
    if (this.job) throw new Error('Finish or close the current move first');
    if (!items.length) throw new Error('Nothing is staged');
    const copying = items.filter((item) => item.action !== 'delete');
    if (copying.length && !destination) throw new Error('Choose a drive first');
    const needed = copying.reduce((sum, item) => sum + item.bytes, DRIVE_MARGIN_BYTES);
    if (destination && copying.length && needed > destination.freeBytes) throw new Error('The drive does not have room for everything staged');
    const drive = copying.length ? destination : null;
    const id = `${new Date().toISOString().replace(/[:.]/g, '-')}-${randomUUID().slice(0, 8)}${REVIEWED_MARK}`;
    await this.log.append(id, {
      type: 'created',
      at: new Date().toISOString(),
      folder: drive?.folder ?? '',
      volumeUuid: drive?.volumeUuid ?? '',
      volumeName: drive?.volumeName ?? '',
      layout,
      items,
      batches: planRun(items),
      reviewed: true,
      skipped,
    });
    this.job = foldJob(id, await this.log.read(id));
    this.stopReason = null;
    this.changed();
  }

  pause(): void {
    if (this.running !== 'copying' && this.running !== 'checking' && this.running !== 'removing') return;
    this.running = 'pausing';
    this.changed();
  }

  run(): Promise<string[]> {
    return this.exclusive(() => this.runJob());
  }

  private pausing(): boolean {
    return this.running === 'pausing';
  }

  private async runJob(): Promise<string[]> {
    const job = this.requireIdleJob();
    const before = new Set(this.removedIds(job));
    this.intact.clear();
    this.running = 'copying';
    this.stopReason = null;
    this.changed();
    try {
      while (batchItems(job).length && !this.pausing()) {
        if (!(await this.runBatch(job))) break;
      }
    } catch (error) {
      this.stopReason = message(error);
    } finally {
      this.running = null;
      this.current = null;
      this.changed();
    }
    return this.removedIds(job).filter((id) => !before.has(id));
  }

  private removedIds(job: Job): string[] {
    return [...job.items.values()].filter((item) => item.status === 'removed').map((item) => item.id);
  }

  private async runBatch(job: Job): Promise<boolean> {
    if (batchItems(job).every((item) => item.action === 'delete')) await this.deleteBatch(job);
    else await this.moveBatch(job);
    if (batchItems(job).some(outstanding)) return false;
    const closed = await this.closeBatch(job);
    this.changed();
    return closed;
  }

  private async moveBatch(job: Job): Promise<void> {
    const pending = batchItems(job).filter((item) => item.status === 'pending' && !item.reason);
    if (pending.length) {
      this.running = this.pausing() ? 'pausing' : 'copying';
      for (const item of pending) {
        if (this.pausing()) return;
        await this.copyOne(item);
      }
      await this.writeReceipt();
    }
    const ids = batchItems(job).filter((item) => item.status === 'copied' && outstanding(item)).map((item) => item.id);
    if (!job.reviewed || !ids.length || this.pausing()) return;
    this.running = 'removing';
    this.changed();
    await this.removeCopied(job, ids);
  }

  private async deleteBatch(job: Job): Promise<void> {
    const candidates = batchItems(job).filter(outstanding);
    if (!candidates.length) return;
    this.running = 'removing';
    this.changed();
    const ids = candidates.map((item) => item.id);
    const assets = new Map((await this.options.photos.inspect(ids)).map((asset) => [asset.id, asset]));
    const sharing = await this.options.sharingNow(ids);
    const eligible: string[] = [];
    for (const item of candidates) {
      const asset = assets.get(item.id);
      if (!asset) {
        await this.record({ type: job.requested.has(item.id) ? 'removed' : 'gone', ids: [item.id] });
        continue;
      }
      const block = removalBlock(sharing.get(item.id), asset) ?? (changedSince(item, asset) ? CHANGED_REASON : null);
      if (block) await this.record({ type: 'held', id: item.id, reason: block });
      else eligible.push(item.id);
    }
    if (eligible.length && !this.pausing()) await this.askPhotosToRemove(eligible);
    await this.writeReceipt().catch((error: unknown) => {
      this.stopReason ??= `The record on the drive was not updated: ${message(error)}`;
    });
  }

  remove(shown: string[]): Promise<string[]> {
    return this.exclusive(() => this.removeShown(new Set(shown)));
  }

  private async removeShown(shown: ReadonlySet<string>): Promise<string[]> {
    const job = this.requireIdleJob();
    if (job.reviewed) throw new Error('This run removes what the review listed. Resume it instead.');
    if (batchItems(job).some((item) => item.status === 'pending')) throw new Error('This batch has not finished copying');
    this.running = 'removing';
    this.stopReason = null;
    this.changed();
    const before = new Set(this.removedIds(job));
    try {
      const ids = batchItems(job).filter((item) => item.status === 'copied' && shown.has(item.id)).map((item) => item.id);
      await this.removeCopied(job, ids);
      const left = batchItems(job).filter((item) => item.status !== 'removed' && item.status !== 'gone');
      if (!left.length) await this.closeBatch(job);
    } catch (error) {
      this.stopReason = message(error);
    } finally {
      this.running = null;
      this.current = null;
      this.changed();
    }
    return this.removedIds(job).filter((id) => !before.has(id));
  }

  private async removeCopied(job: Job, ids: string[]): Promise<void> {
    await this.requireDrive(job);
    const wanted = new Set(ids);
    const candidates = batchItems(job).filter((item) => wanted.has(item.id));
    const assets = new Map((await this.options.photos.inspect(ids)).map((asset) => [asset.id, asset]));
    const sharing = await this.options.sharingNow(ids);
    const eligible: string[] = [];
    for (const item of candidates) {
      if (this.pausing()) return;
      this.current = { name: item.name, progress: 0 };
      this.changed();
      const asset = assets.get(item.id);
      if (!asset) {
        await this.record({ type: job.requested.has(item.id) ? 'removed' : 'gone', ids: [item.id] });
        continue;
      }
      const block = item.keep ?? removalBlock(sharing.get(item.id), asset) ?? (await this.copyProblem(job, item.id, asset));
      if (block) await this.record({ type: 'held', id: item.id, reason: block });
      else eligible.push(item.id);
    }
    const still = await this.stillRemovable(eligible);
    if (still.length) {
      await this.requireCopiesPresent(job, still);
      if (!this.pausing()) await this.askPhotosToRemove(still);
    }
    await this.writeReceipt();
  }

  private async askPhotosToRemove(ids: string[]): Promise<void> {
    await this.record({ type: 'removalRequested', ids });
    const before = this.running;
    this.running = 'confirming';
    this.current = null;
    this.changed();
    const result = await this.options.photos.remove(ids).finally(() => {
      this.running = before;
      this.changed();
    });
    if (result.declined) {
      await this.record({ type: 'declined' });
      this.stopReason = 'You chose not to remove them, so they are still in Photos.';
      return;
    }
    if (result.deleted.length) await this.record({ type: 'removed', ids: result.deleted });
    for (const id of ids.filter((candidate) => !result.deleted.includes(candidate))) {
      await this.record({ type: 'held', id, reason: 'Photos did not remove it.' });
    }
  }

  keep(): Promise<void> {
    return this.exclusive(() => this.keepBatch());
  }

  private async keepBatch(): Promise<void> {
    const job = this.requireIdleJob();
    if (batchItems(job).some((item) => item.status === 'pending' && item.action !== 'delete')) {
      throw new Error('This batch has not finished copying');
    }
    const ids = batchItems(job).filter(outstanding).map((item) => item.id);
    if (ids.length) await this.record({ type: 'kept', ids });
    await this.closeBatch(job);
    this.stopReason = null;
    this.changed();
  }

  finish(): Promise<string[]> {
    return this.exclusive(() => this.finishJob());
  }

  private async finishJob(): Promise<string[]> {
    const job = this.requireIdleJob();
    const handled = [...job.items.values()].filter((item) => {
      if (item.status === 'removed' || item.status === 'gone') return true;
      return item.status === 'copied' && item.action === 'move';
    });
    await this.record({ type: 'closed' });
    this.job = null;
    this.stopReason = null;
    this.changed();
    return handled.map((item) => item.id);
  }

  async history(): Promise<HistoryEntry[]> {
    const entries = await Promise.all((await this.log.ids()).map(async (id) => historyEntry(id, await this.log.read(id))));
    return entries.flatMap((entry) => entry ?? []).sort((a, b) => b.at.localeCompare(a.at));
  }

  private staging(): string {
    return path.join(this.options.dataFolder, 'staging');
  }

  private async clearStaging(): Promise<void> {
    await requireOwnFolder(this.staging());
    await fs.rm(this.staging(), { recursive: true, force: true });
  }

  private changed(): void {
    this.options.onChange(this.state());
  }

  private requireJob(): Job {
    if (!this.job) throw new Error('There is no move in progress');
    return this.job;
  }

  private requireIdleJob(): Job {
    const job = this.requireJob();
    if (this.running) throw new Error('Wait for the current step to finish');
    return job;
  }

  private async record(event: JobEvent): Promise<void> {
    if (!this.job) throw new Error('There is no move in progress');
    await this.log.append(this.job.id, event);
    applyEvent(this.job, event);
  }

  private async closeBatch(job: Job): Promise<boolean> {
    const isLast = job.closedBatches === job.batches.length - 1;
    if (isLast && !(await this.recheckEarlierCopies(job))) return false;
    await this.record({ type: 'batchClosed', batch: job.closedBatches });
    return true;
  }

  private async recheckEarlierCopies(job: Job): Promise<boolean> {
    const earlier = [...job.items.values()].filter((item) => job.copies.has(item.id) && !this.intact.has(item.id));
    if (!earlier.length && !job.receiptStale) return true;
    if (this.pausing()) return false;
    const before = this.running;
    this.running = 'checking';
    try {
      await this.requireDrive(job);
      for (const item of earlier) {
        if (this.pausing()) return false;
        this.current = { name: item.name, progress: 0 };
        this.changed();
        await this.driveProblem(job, item.id);
      }
      await this.writeReceipt();
      return true;
    } finally {
      this.running = before;
      this.current = null;
      this.changed();
    }
  }

  private async requireDrive(job: Job, folder = job.folder): Promise<void> {
    const volume = await this.options.drive.volume(folder).catch((error: unknown) => {
      throw new StopRun(`The drive “${job.volumeName}” is not connected. Plug it back in and try again.`, { cause: error });
    });
    if (volume.uuid !== job.volumeUuid) throw new StopRun(`This is not the same drive as “${job.volumeName}”. Plug that one back in.`);
    if (volume.readOnly) throw new StopRun(`The drive “${job.volumeName}” has become read-only.`);
    await requireUnmoved(job.folder).catch((error: unknown) => {
      throw new StopRun(message(error), { cause: error });
    });
    if (this.destinationChecked) return;
    const problem = await this.options.destinationProblem(job.folder).catch((error: unknown) => {
      throw new StopRun(message(error), { cause: error });
    });
    if (problem) throw new StopRun(problem);
    this.destinationChecked = true;
  }

  private async copyOne(item: JobItem): Promise<void> {
    const job = this.job;
    if (!job) return;
    const staging = path.join(this.staging(), job.id);
    this.current = { name: item.name, progress: 0 };
    this.changed();
    try {
      await this.requireDrive(job);
      await this.clearStaging();
      await requireOwnFolder(staging);
      const free = await (this.options.macFreeBytes ?? statfsFree)(staging);
      if (free < item.bytes + MAC_RESERVE_BYTES) throw new StopRun('This Mac is too low on free space to prepare the next item. Free some space, then resume.');
      const [asset] = await this.options.photos.inspect([item.id]);
      if (!asset) throw new Error('Photos no longer has this item');
      if (changedSince(item, asset)) throw new Error(CHANGED_REASON);
      const files = await this.options.photos.export(item.id, staging, (progress) => {
        this.current = { name: item.name, progress };
        this.changed();
      });
      this.requireComplete(item, asset, files);
      const written = await this.writeItem(job, item, asset, files);
      await this.record({ type: 'copied', id: item.id, modified: asset.modified, resources: asset.resources, files: written });
      this.intact.add(item.id);
    } catch (error) {
      if (stopsRun(error)) throw new StopRun(`Copying stopped: ${message(error)}`, { cause: error });
      await this.requireDrive(job);
      await this.record({ type: 'failed', id: item.id, reason: message(error) });
    } finally {
      await this.clearStaging();
    }
    this.changed();
  }

  private requireComplete(item: MoveItem, asset: AssetInfo, files: ExportedFile[]): void {
    const exported = files.map((file) => `${file.type}:${file.name}`).sort();
    if (!files.length || exported.join('\n') !== asset.resources.join('\n')) throw new Error('Photos did not return every file of this item');
    const reason = missingPart(item, asset, files.map((file) => file.type));
    if (reason) throw new Error(reason);
  }

  private async writeItem(job: Job, item: JobItem, asset: AssetInfo, files: ExportedFile[]): Promise<CopiedFile[]> {
    const folder = itemFolder(item, job.layout);
    const staged = await Promise.all(
      files.map(async (file) => ({
        source: file.path,
        bytes: (await fs.stat(file.path)).size,
        sha256: await this.options.drive.hash(file.path),
      })),
    );
    if (staged.some((file) => file.bytes === 0)) throw new Error('Photos provided an empty file');
    const sidecarSource = path.join(path.dirname(files[0].path), 'metadata.json');
    await fs.writeFile(sidecarSource, JSON.stringify({ ...item, status: undefined, reason: undefined, path: undefined, action: undefined, seen: undefined, keep: undefined, ...asset }, null, 2), { flag: 'wx' });
    staged.push({ source: sidecarSource, bytes: (await fs.stat(sidecarSource)).size, sha256: await this.options.drive.hash(sidecarSource) });

    const absoluteFolder = await ensureFolder(job.folder, folder);
    await this.requireDrive(job, absoluteFolder);
    const planned = job.planned.get(item.id) ?? [];
    const targets = await this.freeNames(job, folder, files, item, staged, planned);
    const copied = staged.map(({ bytes, sha256 }, index) => ({ rel: targets[index], bytes, sha256 }));
    await this.record({ type: 'planned', id: item.id, files: copied });
    for (const [index, { source }] of staged.entries()) await this.place(job, source, copied[index]);
    return copied;
  }

  private async freeNames(
    job: Job,
    folder: string,
    files: ExportedFile[],
    item: MoveItem,
    staged: { sha256: string }[],
    planned: CopiedFile[],
  ): Promise<string[]> {
    const claimed = new Set([...job.copies.values()].flatMap((copy) => copy.files.map((file) => file.rel.toLowerCase())));
    const id = item.id.replace(/[^A-Za-z0-9]/g, '').slice(0, 8);
    for (let attempt = 0; attempt < 100; attempt += 1) {
      const tag = attempt === 0 ? '' : attempt === 1 ? `_${id}` : `_${id}_${attempt}`;
      const { names, sidecar } = fileNames(files, tag);
      const targets = [...names, sidecar].map((name) => path.join(folder, name));
      const free = await Promise.all(
        targets.map(async (rel, index) => {
          if (claimed.has(rel.toLowerCase())) return false;
          const absolute = path.join(job.folder, rel);
          if (!(await pathExists(absolute))) return true;
          return planned.some((file) => file.rel === rel) && (await this.options.drive.hash(absolute)) === staged[index].sha256;
        }),
      );
      if (free.every(Boolean)) return targets;
    }
    throw new Error('Could not find a free file name on the drive');
  }

  private async place(job: Job, source: string, file: CopiedFile): Promise<void> {
    const target = path.join(job.folder, file.rel);
    await ensureFolder(job.folder, path.dirname(file.rel));
    if (!(await pathExists(target))) {
      const partial = `${target}.partial-${job.id.slice(-8)}`;
      await fs.rm(partial, { force: true });
      await this.options.drive.copy(source, partial);
      if (await pathExists(target)) throw new Error('A file with that name appeared on the drive');
      await fs.rename(partial, target);
      await syncFolder(path.dirname(target));
    }
    if (!(await isRealFile(job.folder, file.rel)) || (await this.options.drive.hash(target)) !== file.sha256) throw new Error('The copy on the drive does not match the original');
  }

  private async copyProblem(job: Job, id: string, asset: AssetInfo): Promise<string | null> {
    const copy = job.copies.get(id);
    if (!copy) return 'There is no verified copy.';
    if (asset.modified !== copy.modified || asset.resources.join('\n') !== copy.resources.join('\n')) {
      await this.record({ type: 'failed', id, reason: 'It changed in Photos after it was copied. Copy it again.' });
      return 'It changed in Photos after it was copied. Copy it again.';
    }
    return this.driveProblem(job, id);
  }

  private async driveProblem(job: Job, id: string): Promise<string | null> {
    for (const file of job.copies.get(id)?.files ?? []) {
      const target = path.join(job.folder, file.rel);
      const problem = await isRealFile(job.folder, file.rel)
        .then(async (real) => (real && (await this.options.drive.hash(target)) === file.sha256 ? null : 'Its copy on the drive is missing or different.'))
        .catch((error: unknown) => {
          if (stopsRun(error)) throw new StopRun(`Checking stopped: ${message(error)}`, { cause: error });
          return `Its copy on the drive could not be read: ${message(error)}.`;
        });
      if (!problem) continue;
      await this.requireDrive(job);
      return this.recordLostCopy(job, id, problem);
    }
    this.intact.add(id);
    return null;
  }

  private async recordLostCopy(job: Job, id: string, problem: string): Promise<string> {
    const status = job.items.get(id)?.status;
    const hasLeftPhotos = status === 'removed' || status === 'gone';
    const reason = `${problem} ${hasLeftPhotos ? 'Look for the original in Recently Deleted in Photos.' : 'Copy it again.'}`;
    await this.record({ type: hasLeftPhotos ? 'copyLost' : 'failed', id, reason });
    return reason;
  }

  private async stillRemovable(ids: string[]): Promise<string[]> {
    if (!ids.length) return [];
    const sharing = await this.options.sharingNow(ids);
    const assets = new Map((await this.options.photos.inspect(ids)).map((asset) => [asset.id, asset]));
    const still: string[] = [];
    for (const id of ids) {
      const asset = assets.get(id);
      const copy = this.requireJob().copies.get(id);
      const block = asset ? removalBlock(sharing.get(id), asset) : 'It left Photos while the copies were being checked.';
      const edited = asset && copy && (asset.modified !== copy.modified || asset.resources.join('\n') !== copy.resources.join('\n'));
      const changed = edited ? 'It changed in Photos while the copies were being checked.' : null;
      if (block ?? changed) await this.record({ type: 'held', id, reason: block ?? changed ?? '' });
      else still.push(id);
    }
    return still;
  }

  private async requireCopiesPresent(job: Job, ids: string[]): Promise<void> {
    await this.requireDrive(job);
    for (const file of ids.flatMap((id) => job.copies.get(id)?.files ?? [])) {
      const present = (await isRealFile(job.folder, file.rel)) && (await fs.stat(path.join(job.folder, file.rel))).size === file.bytes;
      if (!present) throw new StopRun('A copy disappeared from the drive while it was being checked. Nothing was removed.');
    }
    await syncFolder(job.folder);
  }

  private async writeReceipt(): Promise<void> {
    const job = this.job;
    if (!job?.folder) return;
    await this.requireDrive(job);
    const folder = await ensureFolder(job.folder, path.join(ARCHIVE_FOLDER, 'Move records'));
    const lines = [...job.items.values()].map((item) => {
      const copied = job.copies.get(item.id)?.files.map((file) => file.rel).join(', ') ?? (item.status === 'removed' || item.status === 'gone' ? 'copy missing or different' : 'not copied');
      const files = item.action === 'delete' ? 'deleted without a copy' : copied;
      const photos = item.status === 'removed' || item.status === 'gone' ? 'no longer in Photos' : 'still in Photos';
      return `${item.name} | ${item.day ?? 'no date'} | ${files} | ${photos}`;
    });
    const summary = path.join(folder, `${job.id}.txt`);
    const record = path.join(folder, `${job.id}.jsonl`);
    await fs.rm(summary, { force: true });
    await fs.rm(record, { force: true });
    await fs.writeFile(summary, `imm (iCloud Media Mover) move record\nName | Date | Files on this drive | Photos\n${lines.join('\n')}\n`, { flag: 'wx' });
    await fs.writeFile(record, await this.log.text(job.id), { flag: 'wx' });
    job.receiptStale = false;
  }
}
