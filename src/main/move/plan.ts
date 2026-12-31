import type { LibraryItem } from '../../shared/libraryMap';
import {
  DRIVE_MARGIN_BYTES,
  MAC_RESERVE_BYTES,
  planRun,
  type Action,
  type Layout,
  type MoveItem,
  type Note,
  type Review,
  type Staged,
  type Totals,
} from '../../shared/move';
import type { Destination } from './mover';
import type { AssetInfo } from './photos';
import { missingPart, removalBlock } from './rules';

export interface Plan {
  items: MoveItem[];
  kept: Note[];
  skipped: Note[];
}

interface Candidate {
  item: MoveItem;
  asset: AssetInfo;
}

function skipReason({ item, asset }: Candidate): string | null {
  if (item.action === 'delete') return removalBlock(item.sharing, asset);
  return missingPart(item, asset, asset.resources.map((resource) => resource.slice(0, resource.indexOf(':'))));
}

export function planItems(staged: Staged, library: ReadonlyMap<string, LibraryItem>, assets: readonly AssetInfo[]): Plan {
  const found = new Map(assets.map((asset) => [asset.id, asset]));
  const plan: Plan = { items: [], kept: [], skipped: [] };
  const entries = Object.entries(staged).flatMap(([id, action]) => {
    const entry = library.get(id);
    return entry?.place === 'library' ? [{ entry, action }] : [];
  });
  for (const { entry, action } of entries.sort((a, b) => b.entry.cloud - a.entry.cloud)) {
    const { id, name, day, kind, cloud, cloudUnknown, sharing, parts } = entry;
    const asset = found.get(id);
    if (!asset) {
      plan.skipped.push({ name, reason: 'Photos no longer has this item.' });
      continue;
    }
    const seen = { modified: asset.modified, resources: asset.resources };
    const item: MoveItem = { id, name, day, kind, bytes: cloud, sizeUnknown: cloudUnknown, sharing: sharing ?? 'none', parts, action, seen };
    const reason = skipReason({ item, asset });
    if (reason) {
      plan.skipped.push({ name, reason });
      continue;
    }
    const block = action === 'moveDelete' ? removalBlock(item.sharing, asset) : null;
    plan.items.push(block ? { ...item, keep: block } : item);
    if (block) plan.kept.push({ name, reason: block });
  }
  return plan;
}

export function fingerprint(plan: Plan, layout: Layout, destination: Destination | null): string {
  const drive = destination && [destination.folder, destination.volumeUuid];
  const items = [...plan.items].sort((a, b) => a.id.localeCompare(b.id));
  return JSON.stringify([layout, drive, items, plan.kept, plan.skipped]);
}

function totals(items: readonly MoveItem[]): Totals {
  return { count: items.length, bytes: items.reduce((sum, item) => sum + item.bytes, 0) };
}

export interface ReviewContext {
  id: string;
  checked: string[];
  destination: Destination | null;
  macFreeBytes: number;
  localBytes: (id: string) => number;
}

function startProblem(plan: Plan, drive: Review['drive'], mac: Review['mac']): string | null {
  if (!plan.items.length) return 'There is nothing to do: everything staged is being skipped.';
  if (drive && drive.neededBytes > drive.freeBytes) return 'The drive does not have room for everything that will be copied.';
  if (mac && mac.neededBytes > mac.freeBytes) return 'This Mac does not have enough free space to prepare the largest item.';
  return null;
}

export function reviewPlan(plan: Plan, context: ReviewContext): Review {
  const of = (action: Action) => plan.items.filter((item) => item.action === action);
  const copying = plan.items.filter((item) => item.action !== 'delete');
  const { destination } = context;
  const drive = destination && copying.length
    ? {
        volumeName: destination.volumeName,
        folder: destination.folder,
        freeBytes: destination.freeBytes,
        neededBytes: totals(copying).bytes + DRIVE_MARGIN_BYTES,
      }
    : null;
  const largest = Math.max(0, ...copying.map((item) => item.bytes));
  const mac = copying.length ? { freeBytes: context.macFreeBytes, neededBytes: largest + MAC_RESERVE_BYTES } : null;
  const downloads = copying.map((item) => Math.max(0, item.bytes - context.localBytes(item.id))).filter((bytes) => bytes > 0);
  const byId = new Map(plan.items.map((item) => [item.id, item]));
  const chunks = planRun(plan.items).map((ids) => {
    const items = ids.flatMap((id) => byId.get(id) ?? []);
    return { kind: items[0].action === 'delete' ? ('delete' as const) : ('copy' as const), ...totals(items) };
  });
  return {
    id: context.id,
    checked: context.checked,
    actions: Object.fromEntries(plan.items.flatMap(({ id, action }) => (action ? [[id, action]] : []))),
    totals: { move: totals(of('move')), moveDelete: totals(of('moveDelete')), delete: totals(of('delete')) },
    deletions: of('delete').map(({ id, name, day, bytes, sizeUnknown }) => ({ id, name, day, bytes, sizeUnknown })),
    drive,
    mac,
    download: { count: downloads.length, bytes: downloads.reduce((sum, bytes) => sum + bytes, 0) },
    chunks,
    kept: plan.kept,
    skipped: plan.skipped,
    unknownSizes: plan.items.filter((item) => item.sizeUnknown).length,
    problem: startProblem(plan, drive, mac),
  };
}
