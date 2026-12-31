export interface Tile<T> {
  item: T;
  x: number;
  y: number;
  width: number;
  height: number;
}

interface Weighted<T> {
  item: T;
  area: number;
}

function worstRatio<T>(row: readonly Weighted<T>[], sum: number, side: number): number {
  const thick = sum / side;
  let worst = 0;
  for (const { area } of row) {
    const long = area / thick;
    worst = Math.max(worst, long / thick, thick / long);
  }
  return worst;
}

export function squarify<T>(items: readonly T[], value: (item: T) => number, width: number, height: number): Tile<T>[] {
  const total = items.reduce((sum, item) => sum + value(item), 0);
  if (total <= 0) return [];
  const queue = items.map((item) => ({ item, area: (value(item) / total) * width * height }));
  const placed: Tile<T>[] = [];
  let x = 0;
  let y = 0;
  let w = width;
  let h = height;
  let at = 0;
  while (at < queue.length) {
    const side = Math.min(w, h);
    const row = [queue[at]];
    let sum = queue[at].area;
    for (at += 1; at < queue.length; at += 1) {
      const longer = [...row, queue[at]];
      if (worstRatio(longer, sum + queue[at].area, side) > worstRatio(row, sum, side)) break;
      row.push(queue[at]);
      sum += queue[at].area;
    }
    const thick = sum / side;
    const sideways = w >= h;
    let along = 0;
    for (const { item, area } of row) {
      const long = area / thick;
      placed.push(
        sideways ? { item, x, y: y + along, width: thick, height: long } : { item, x: x + along, y, width: long, height: thick },
      );
      along += long;
    }
    if (sideways) {
      x += thick;
      w -= thick;
    } else {
      y += thick;
      h -= thick;
    }
  }
  return placed;
}
