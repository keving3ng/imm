import type { MediaKind, RequiredPart, Sharing } from './libraryMap';

export type Layout = 'month' | 'year' | 'flat';

export const LAYOUTS: readonly { id: Layout; label: string }[] = [
  { id: 'month', label: 'Folders by year and month' },
  { id: 'year', label: 'Folders by year' },
  { id: 'flat', label: 'One folder' },
];

export const BATCH_ITEMS = 500;
export const DRIVE_MARGIN_BYTES = 1e9;
export const MAC_RESERVE_BYTES = 5e9;

export type Action = 'move' | 'moveDelete' | 'delete';

export type Staged = Record<string, Action>;

export const DEFAULT_ACTION: Action = 'moveDelete';

export const ACTIONS: readonly { id: Action; label: string; explain: string }[] = [
  { id: 'move', label: 'Move', explain: 'Copied to the drive and checked. It stays in Photos.' },
  { id: 'moveDelete', label: 'Move & delete', explain: 'Copied to the drive and checked, then removed from Photos.' },
  { id: 'delete', label: 'Delete', explain: 'Removed from Photos with no copy anywhere.' },
];

export interface Seen {
  modified: string;
  resources: string[];
}

export interface Note {
  name: string;
  reason: string;
}

export interface Chunk {
  kind: 'copy' | 'delete';
  count: number;
  bytes: number;
}

export interface Review {
  id: string;
  checked: string[];
  actions: Staged;
  totals: Record<Action, Totals>;
  deletions: { id: string; name: string; day: string | null; bytes: number; sizeUnknown: boolean }[];
  drive: { volumeName: string; folder: string; freeBytes: number; neededBytes: number } | null;
  mac: { freeBytes: number; neededBytes: number } | null;
  download: Totals;
  chunks: Chunk[];
  kept: Note[];
  skipped: Note[];
  unknownSizes: number;
  problem: string | null;
}

export interface MoveItem {
  id: string;
  name: string;
  day: string | null;
  kind: MediaKind;
  bytes: number;
  sizeUnknown: boolean;
  sharing: Sharing;
  parts?: RequiredPart[];
  action?: Action;
  seen?: Seen;
  keep?: string;
}

export type ItemStatus = 'pending' | 'copied' | 'failed' | 'removed' | 'gone';

export interface JobItem extends MoveItem {
  status: ItemStatus;
  reason?: string;
  path?: string;
}

export interface DriveCheck {
  folder: string;
  volumeName: string;
  freeBytes: number;
  problem: string | null;
}

export interface Totals {
  count: number;
  bytes: number;
}

export interface JobView {
  id: string;
  folder: string;
  volumeName: string;
  phase: 'run' | 'done';
  stage: 'copy' | 'delete';
  batch: number;
  batches: number;
  items: JobItem[];
  askBeforeRemoving: boolean;
  total: Totals;
  copied: Totals;
  removed: Totals;
  failed: number;
  skipped: Note[];
}

export interface MoveState {
  job: JobView | null;
  running: 'copying' | 'checking' | 'removing' | 'confirming' | 'pausing' | null;
  current: { name: string; progress: number } | null;
  stopReason: string | null;
  testMode: boolean;
}

export interface HistoryEntry {
  id: string;
  kind: 'move' | 'delete';
  at: string;
  folder: string | null;
  copied: Totals;
  removed: Totals;
  finished: boolean;
}

function inBatches(items: readonly MoveItem[]): string[][] {
  const batches: string[][] = [];
  for (let start = 0; start < items.length; start += BATCH_ITEMS) {
    batches.push(items.slice(start, start + BATCH_ITEMS).map((item) => item.id));
  }
  return batches;
}

export function planRun(items: readonly MoveItem[]): string[][] {
  const deletions = items.filter((item) => item.action === 'delete');
  return [...inBatches(items.filter((item) => item.action !== 'delete')), ...inBatches(deletions)];
}
