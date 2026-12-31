import { useCallback, useEffect, useState } from 'react';
import type { LibraryItem } from '../shared/libraryMap';

export type StillState = 'loading' | 'ready' | 'missing';
type Stills = ReadonlyMap<string, StillState>;
export type Direction = 1 | -1;

const LOADS_AT_ONCE = 2;
const ITEMS_AHEAD = 3;

function idsToLoad(items: readonly LibraryItem[], index: number, direction: Direction): string[] {
  const ahead = Array.from({ length: ITEMS_AHEAD }, (_, step) => index + direction * (step + 1));
  return [index, ...ahead, index - direction].flatMap((position) => items[position]?.id ?? []);
}

function planLoads(stills: Stills, wanted: readonly string[]): Stills {
  const next = new Map([...stills].filter(([id, state]) => state === 'loading' || wanted.includes(id)));
  let loading = [...next.values()].filter((state) => state === 'loading').length;
  for (const id of wanted) {
    if (loading >= LOADS_AT_ONCE) break;
    if (next.has(id)) continue;
    next.set(id, 'loading');
    loading += 1;
  }
  return next;
}

export function useStills(items: readonly LibraryItem[], index: number, direction: Direction) {
  const [stills, setStills] = useState<Stills>(new Map());
  const wantedKey = idsToLoad(items, index, direction).join(' ');
  useEffect(() => setStills((current) => planLoads(current, wantedKey.split(' '))), [wantedKey]);
  const settle = useCallback(
    (id: string, state: 'ready' | 'missing') => setStills((current) => planLoads(new Map(current).set(id, state), wantedKey.split(' '))),
    [wantedKey],
  );
  return { stills, settle };
}
