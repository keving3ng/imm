import type { Direction } from './stills';

export function arrowDirection(key: string): Direction | null {
  if (key === 'ArrowLeft' || key === 'ArrowUp') return -1;
  return key === 'ArrowRight' || key === 'ArrowDown' ? 1 : null;
}
