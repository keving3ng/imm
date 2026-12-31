import type { LibraryItem } from '../shared/libraryMap';
import type { DriveCheck, Review, Staged } from '../shared/move';

export function stagedItems(items: readonly LibraryItem[], staged: Staged): LibraryItem[] {
  return items.filter((item) => item.place === 'library' && staged[item.id]);
}

export function lacksDrive(chosen: readonly LibraryItem[], staged: Staged, drive: DriveCheck | null): boolean {
  return chosen.some((item) => staged[item.id] !== 'delete') && (!drive || Boolean(drive.problem));
}

export function plansOnly(chosen: readonly LibraryItem[], staged: Staged, review: Review): boolean {
  const shown = new Set(chosen.map((item) => item.id));
  const sameItems = review.checked.length === shown.size && review.checked.every((id) => shown.has(id));
  return sameItems && Object.entries(review.actions).every(([id, action]) => shown.has(id) && staged[id] === action);
}
