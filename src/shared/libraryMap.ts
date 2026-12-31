export type MediaKind = 'Videos' | 'Screen recordings' | 'Live Photos' | 'Photos' | 'Screenshots' | 'RAW' | 'Bursts';

export type Sharing = 'none' | 'shared' | 'unknown';

export type RequiredPart = 'pairedVideo' | 'alternatePhoto' | 'editedPairedVideo';

export type ItemPlace = 'library' | 'deleted' | 'hidden';

export interface LibraryItem {
  id: string;
  name: string;
  day: string | null;
  kind: MediaKind;
  place: ItemPlace;
  cloud: number;
  local: number;
  cloudUnknown: boolean;
  localUnknown: boolean;
  originalOnlyInCloud?: boolean;
  sharing?: Sharing;
  parts?: RequiredPart[];
}

export interface LibraryMap {
  items: LibraryItem[];
  previewBytesOnMac: number;
  previewsIncomplete?: boolean;
  sharedExcluded: number;
}

export type SizeMode = 'cloud' | 'local';

export type Grouping = 'date' | 'kind';

export interface MapNode {
  name: string;
  cloud: number;
  local: number;
  cloudUnknown: number;
  localUnknown: number;
  count: number;
  detail?: string;
  children?: MapNode[];
}

export const CHILD_LIMIT = 150;
export const LARGEST_LIMIT = 200;

export const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const NO_DATE = 'No date';

function yearOf(item: LibraryItem): string {
  return item.day?.slice(0, 4) ?? NO_DATE;
}

function monthOf(item: LibraryItem): string {
  return item.day ? MONTHS[Number(item.day.slice(5, 7)) - 1] : NO_DATE;
}

function total(name: string, children: MapNode[]): MapNode {
  const node: MapNode = { name, cloud: 0, local: 0, cloudUnknown: 0, localUnknown: 0, count: 0, children };
  for (const child of children) {
    node.cloud += child.cloud;
    node.local += child.local;
    node.cloudUnknown += child.cloudUnknown;
    node.localUnknown += child.localUnknown;
    node.count += child.count;
  }
  return node;
}

function leaf(item: LibraryItem): MapNode {
  return {
    name: item.name,
    cloud: item.cloud,
    local: item.local,
    cloudUnknown: Number(item.cloudUnknown),
    localUnknown: Number(item.localUnknown),
    count: 1,
    detail: `${item.kind}, ${item.day ?? NO_DATE.toLowerCase()}`,
  };
}

function groupBy(items: readonly LibraryItem[], keys: ((item: LibraryItem) => string)[]): MapNode[] {
  const [key, ...rest] = keys;
  if (!key) return items.map(leaf);
  const groups = new Map<string, LibraryItem[]>();
  for (const item of items) {
    const name = key(item);
    const group = groups.get(name);
    if (group) group.push(item);
    else groups.set(name, [item]);
  }
  return [...groups].map(([name, group]) => total(name, groupBy(group, rest)));
}

export function buildTree(items: readonly LibraryItem[], grouping: Grouping): MapNode {
  const keys = grouping === 'date' ? [yearOf, monthOf] : [(item: LibraryItem) => item.kind, yearOf];
  const groups = groupBy(items.filter((item) => item.place === 'library'), keys);
  const deleted = items.filter((item) => item.place === 'deleted');
  const hidden = items.filter((item) => item.place === 'hidden');
  if (deleted.length) groups.push(total('Recently Deleted', deleted.map(leaf)));
  if (hidden.length) groups.push({ ...total('Hidden', hidden.map(leaf)), children: undefined });
  return total('Photo library', groups);
}

export function visibleChildren(node: MapNode, mode: SizeMode): MapNode[] {
  const sorted = [...(node.children ?? [])].sort((a, b) => b[mode] - a[mode]);
  if (sorted.length <= CHILD_LIMIT) return sorted;
  const rest = sorted.slice(CHILD_LIMIT);
  const merged = total(`${rest.length.toLocaleString()} smaller items`, rest);
  return [...sorted.slice(0, CHILD_LIMIT), { ...merged, children: undefined }];
}

export function largestItems(items: readonly LibraryItem[], mode: SizeMode, videosOnly: boolean): LibraryItem[] {
  return items
    .filter((item) => item.place !== 'hidden' && item[mode] > 0)
    .filter((item) => !videosOnly || item.kind === 'Videos' || item.kind === 'Screen recordings')
    .sort((a, b) => b[mode] - a[mode])
    .slice(0, LARGEST_LIMIT);
}
