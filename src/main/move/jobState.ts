import type { HistoryEntry, JobItem, JobView, Note, Totals } from '../../shared/move';
import type { CopiedFile, JobEvent } from './jobLog';

export interface Copy {
  modified: string;
  resources: string[];
  files: CopiedFile[];
}

export interface Job {
  id: string;
  at: string;
  folder: string;
  volumeUuid: string;
  volumeName: string;
  layout: 'month' | 'year' | 'flat';
  items: Map<string, JobItem>;
  batches: string[][];
  planned: Map<string, CopiedFile[]>;
  copies: Map<string, Copy>;
  requested: Set<string>;
  closedBatches: number;
  reviewed: boolean;
  skipped: Note[];
  receiptStale: boolean;
  finished: boolean;
}

function patch(job: Job, id: string, change: Partial<JobItem>): void {
  const item = job.items.get(id);
  if (item) job.items.set(id, { ...item, ...change });
}

export function applyEvent(job: Job, event: JobEvent): void {
  switch (event.type) {
    case 'planned':
      job.planned.set(event.id, event.files);
      return;
    case 'copied':
      job.copies.set(event.id, { modified: event.modified, resources: event.resources, files: event.files });
      patch(job, event.id, { status: 'copied', reason: undefined, path: event.files[0]?.rel });
      return;
    case 'failed':
      job.receiptStale = job.copies.delete(event.id) || job.receiptStale;
      patch(job, event.id, { status: 'failed', reason: event.reason });
      return;
    case 'copyLost':
      job.receiptStale = job.copies.delete(event.id) || job.receiptStale;
      patch(job, event.id, { reason: event.reason });
      return;
    case 'retry':
      for (const id of event.ids) patch(job, id, { status: 'pending', reason: undefined });
      return;
    case 'held':
      patch(job, event.id, { reason: event.reason });
      return;
    case 'kept':
      for (const id of event.ids) patch(job, id, { reason: 'You chose to keep it in Photos.' });
      return;
    case 'removalRequested':
      for (const id of event.ids) job.requested.add(id);
      return;
    case 'removed':
    case 'gone':
      for (const id of event.ids) patch(job, id, { status: event.type, reason: undefined });
      return;
    case 'declined':
      job.requested.clear();
      return;
    case 'batchClosed':
      job.closedBatches = event.batch + 1;
      return;
    case 'closed':
      job.finished = true;
  }
}

export function foldJob(id: string, events: JobEvent[]): Job | null {
  const [first, ...rest] = events;
  if (first?.type !== 'created') return null;
  const job: Job = {
    ...first,
    reviewed: first.reviewed ?? false,
    skipped: first.skipped ?? [],
    id,
    items: new Map(first.items.map((item) => [item.id, { ...item, status: 'pending' }])),
    planned: new Map(),
    copies: new Map(),
    requested: new Set(),
    closedBatches: 0,
    receiptStale: false,
    finished: false,
  };
  for (const event of rest) applyEvent(job, event);
  return job;
}

function totals(items: JobItem[]): Totals {
  return { count: items.length, bytes: items.reduce((sum, item) => sum + item.bytes, 0) };
}

export function batchItems(job: Job): JobItem[] {
  const ids = job.batches[job.closedBatches] ?? [];
  return ids.flatMap((id) => job.items.get(id) ?? []);
}

export function outstanding(item: JobItem): boolean {
  if (item.reason) return false;
  return item.status === 'pending' || (item.status === 'copied' && item.action !== 'move');
}

export function viewJob(job: Job): JobView {
  const all = [...job.items.values()];
  const batch = batchItems(job);
  return {
    id: job.id,
    folder: job.folder,
    volumeName: job.volumeName,
    phase: batch.length ? 'run' : 'done',
    stage: batch[0]?.action === 'delete' ? 'delete' : 'copy',
    batch: Math.min(job.closedBatches + 1, job.batches.length),
    batches: job.batches.length,
    items: batch.length ? batch : all.filter((item) => item.status === 'failed' || item.reason),
    askBeforeRemoving: !job.reviewed,
    total: totals(all),
    copied: totals(all.filter((item) => job.copies.has(item.id))),
    removed: totals(all.filter((item) => item.status === 'removed')),
    failed: all.filter((item) => item.status === 'failed').length,
    skipped: job.skipped,
  };
}

export function historyEntry(id: string, events: JobEvent[]): HistoryEntry | null {
  const [first] = events;
  if (first?.type === 'deletion') {
    const removed = new Set(events.flatMap((event) => (event.type === 'removed' ? event.ids : [])));
    const items = first.items.filter((item) => removed.has(item.id));
    return {
      id,
      kind: 'delete',
      at: first.at,
      folder: null,
      copied: { count: 0, bytes: 0 },
      removed: { count: items.length, bytes: items.reduce((sum, item) => sum + item.bytes, 0) },
      finished: true,
    };
  }
  const job = foldJob(id, events);
  if (!job) return null;
  const view = viewJob(job);
  const kind = job.folder ? 'move' : 'delete';
  return { id, kind, at: job.at, folder: job.folder || null, copied: view.copied, removed: view.removed, finished: job.finished };
}
