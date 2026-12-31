import type { LibraryItem, MediaKind } from './libraryMap';

export const DATE_RANGES = [
  { id: 'all', label: 'Any date', from: null, until: null },
  { id: 'week', label: 'Last week', from: { days: 7 }, until: null },
  { id: 'month', label: 'Last month', from: { months: 1 }, until: null },
  { id: 'quarter', label: 'Last 3 months', from: { months: 3 }, until: null },
  { id: 'half', label: 'Last 6 months', from: { months: 6 }, until: null },
  { id: 'halfToYear', label: '6 to 12 months ago', from: { months: 12 }, until: { months: 6 } },
  { id: 'old', label: 'Over a year ago', from: null, until: { months: 12 } },
] as const;

export type DateRangeId = (typeof DATE_RANGES)[number]['id'];

export interface BrowseFilter {
  kinds: ReadonlySet<MediaKind>;
  range: DateRangeId;
  takenBefore: string;
  period?: string;
}

interface Age {
  days?: number;
  months?: number;
}

export function dayBefore(today: Date, { days = 0, months = 0 }: Age): string {
  const year = today.getFullYear();
  const month = today.getMonth() - months;
  const lastDay = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  const day = Math.min(today.getDate(), lastDay) - days;
  return new Date(Date.UTC(year, month, day)).toISOString().slice(0, 10);
}

export function endOfOldest(items: readonly LibraryItem[], months: number): string {
  let first = '';
  for (const { day, place } of items) {
    if (day && place === 'library' && (!first || day < first)) first = day;
  }
  if (!first) return '';
  const [year, month, day] = first.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1 + months, day)).toISOString().slice(0, 10);
}

export function browseItems(items: readonly LibraryItem[], filter: BrowseFilter, today: Date): LibraryItem[] {
  const range = DATE_RANGES.find(({ id }) => id === filter.range) ?? DATE_RANGES[0];
  const from = range.from && dayBefore(today, range.from);
  const until = range.until && dayBefore(today, range.until);
  const inDates = (day: string | null) => {
    if (!from && !until && !filter.takenBefore) return true;
    if (!day) return false;
    if (from && day < from) return false;
    if (until && day >= until) return false;
    return !filter.takenBefore || day < filter.takenBefore;
  };
  return items
    .filter((item) => item.place === 'library')
    .filter((item) => filter.kinds.size === 0 || filter.kinds.has(item.kind))
    .filter((item) => inDates(item.day))
    .filter((item) => !filter.period || Boolean(item.day?.startsWith(filter.period)))
    .sort((a, b) => b.cloud - a.cloud);
}

export function isVideo(item: LibraryItem): boolean {
  return item.kind === 'Videos' || item.kind === 'Screen recordings';
}

export interface Tally {
  count: number;
  bytes: number;
  unknown: number;
}

export function tally(items: readonly LibraryItem[]): Tally {
  return {
    count: items.length,
    bytes: items.reduce((sum, item) => sum + item.cloud, 0),
    unknown: items.filter((item) => item.cloudUnknown).length,
  };
}
