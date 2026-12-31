import { useEffect, useState } from 'react';
import { isVideo } from '../shared/browse';
import type { LibraryItem } from '../shared/libraryMap';
import type { Direction } from './stills';

const VIDEOS_AHEAD = 3;
const VIDEOS_BEHIND = 1;
const ITEMS_SEARCHED = 40;

export function playsFromThisMac(item: LibraryItem): boolean {
  return isVideo(item) && !item.originalOnlyInCloud;
}

function videosFrom(items: readonly LibraryItem[], index: number, direction: Direction, count: number): LibraryItem[] {
  const near = Array.from({ length: ITEMS_SEARCHED }, (_, step) => items[index + direction * (step + 1)]);
  return near.filter((item) => item && playsFromThisMac(item)).slice(0, count);
}

function videosNear(items: readonly LibraryItem[], index: number, direction: Direction): LibraryItem[] {
  const current = items[index];
  const behind: Direction = direction === 1 ? -1 : 1;
  return [
    ...(playsFromThisMac(current) ? [current] : []),
    ...videosFrom(items, index, direction, VIDEOS_AHEAD),
    ...videosFrom(items, index, behind, VIDEOS_BEHIND),
  ];
}

export function useNearbyVideos(items: readonly LibraryItem[], index: number, direction: Direction, settled: boolean): LibraryItem[] {
  const [loadedIds, setLoadedIds] = useState<ReadonlySet<string>>(new Set());
  const near = videosNear(items, index, direction);
  const nearIds = near.map(({ id }) => id).join(' ');
  useEffect(() => {
    const wanted = new Set(nearIds.split(' '));
    setLoadedIds((loaded) => (settled ? wanted : new Set([...loaded].filter((id) => wanted.has(id)))));
  }, [nearIds, settled]);
  return near.filter(({ id }) => loadedIds.has(id));
}
