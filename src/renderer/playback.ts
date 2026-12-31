import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { LibraryItem } from '../shared/libraryMap';
import { playsFromThisMac, useNearbyVideos } from './nearbyVideos';
import { useSettled } from './settled';
import type { Direction } from './stills';

interface Watching {
  id: string;
  paused: boolean;
}

interface Place {
  items: readonly LibraryItem[];
  index: number;
  direction: Direction;
}

export function usePlayback({ items, index, direction }: Place, autoplay: boolean) {
  const item = items[index];
  const elements = useRef(new Map<string, HTMLVideoElement>());
  const [started, setStarted] = useState<Watching | null>(null);
  const [failedIds, setFailedIds] = useState<ReadonlySet<string>>(new Set());
  const settled = useSettled(item.id);
  const nearby = useNearbyVideos(items, index, direction, settled);
  const failed = failedIds.has(item.id);
  const canPlay = playsFromThisMac(item) && !failed;
  const watching = canPlay && started?.id === item.id ? started : null;
  const isWatching = watching !== null;

  const keepElement = useCallback((id: string, element: HTMLVideoElement | null) => {
    if (element) elements.current.set(id, element);
    else elements.current.delete(id);
  }, []);
  const fail = useCallback((id: string) => setFailedIds((ids) => new Set(ids).add(id)), []);
  const report = useCallback((id: string, paused: boolean) => setStarted((current) => (current?.id === id ? { id, paused } : current)), []);
  const play = useCallback(
    (id: string) => {
      elements.current.get(id)?.play().catch((error: unknown) => {
        const interrupted = error instanceof DOMException && error.name === 'AbortError';
        if (!interrupted) fail(id);
      });
    },
    [fail],
  );

  const startedNow = useRef(started);
  useLayoutEffect(() => {
    startedNow.current = started;
  }, [started]);
  const playUnlessPaused = useCallback(
    (id: string) => {
      if (!startedNow.current?.paused) play(id);
    },
    [play],
  );
  useEffect(() => () => setStarted(null), [item.id]);
  useEffect(() => () => setFailedIds(new Set()), [items]);
  useEffect(() => {
    if (autoplay && settled && canPlay) setStarted((current) => (current?.id === item.id ? current : { id: item.id, paused: false }));
  }, [autoplay, settled, canPlay, item.id]);

  const toggle = () => {
    if (!canPlay) return;
    const element = elements.current.get(item.id);
    if (!isWatching || !element) setStarted({ id: item.id, paused: false });
    else if (element.paused) play(item.id);
    else element.pause();
  };
  const loaded = nearby.filter(({ id }) => !failedIds.has(id));
  const needed = isWatching && !loaded.includes(item) ? [item, ...loaded] : loaded;
  const videos = [...needed].sort((a, b) => a.id.localeCompare(b.id));
  return { videos, watching, failed, canPlay, keepElement, playUnlessPaused, report, fail, toggle };
}
