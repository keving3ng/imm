import type { Sharing } from '../../shared/libraryMap';
import type { MoveItem } from '../../shared/move';
import type { AssetInfo } from './photos';

const SHARED_REASON = 'It is in the iCloud Shared Photo Library, so removing it would affect other people.';
const UNKNOWN_SHARING_REASON = 'imm cannot tell whether it is in the Shared Photo Library, so it stays in Photos.';
const BURST_REASON = 'It is part of a burst, and only one frame was copied.';

export function removalBlock(sharing: Sharing | undefined, asset: AssetInfo): string | null {
  if (sharing === 'shared') return SHARED_REASON;
  if (sharing !== 'none') return UNKNOWN_SHARING_REASON;
  if (asset.burst) return BURST_REASON;
  return asset.canDelete ? null : 'Photos does not allow this item to be removed.';
}

export function missingPart(item: MoveItem, asset: AssetInfo, types: readonly string[]): string | null {
  const has = (type: string) => types.includes(type);
  const live = asset.live || item.kind === 'Live Photos' || item.parts?.includes('pairedVideo');
  if (live && !has('pairedVideo')) return 'The video half of this Live Photo is missing';
  if (item.parts?.includes('alternatePhoto') && !has('alternatePhoto')) return 'The RAW half of this photo is missing';
  const editedMain = has('photo') ? 'editedPhoto' : 'editedVideo';
  const editMissing = asset.adjusted && !has(editedMain);
  if (editMissing || (item.parts?.includes('editedPairedVideo') && !has('editedPairedVideo'))) {
    return 'Photos did not provide the edited version of this item';
  }
  return null;
}

export function changedSince(item: MoveItem, asset: AssetInfo): boolean {
  if (!item.seen) return false;
  return asset.modified !== item.seen.modified || asset.resources.join('\n') !== item.seen.resources.join('\n');
}
