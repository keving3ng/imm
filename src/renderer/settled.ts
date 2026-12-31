import { useEffect, useState } from 'react';
import { arrowDirection } from './arrowKeys';

const SETTLE_MS = 200;

function holdsArrow(event: KeyboardEvent): boolean {
  const movesTheViewer = !event.metaKey && !(event.target instanceof HTMLSelectElement);
  return movesTheViewer && arrowDirection(event.key) !== null;
}

function useArrowHeld(): boolean {
  const [held, setHeld] = useState(false);
  useEffect(() => {
    const press = (event: KeyboardEvent) => setHeld(holdsArrow(event));
    const release = (event: KeyboardEvent) => arrowDirection(event.key) && setHeld(false);
    const letGo = () => setHeld(false);
    window.addEventListener('keydown', press, true);
    window.addEventListener('keyup', release, true);
    window.addEventListener('pointerdown', letGo, true);
    window.addEventListener('blur', letGo);
    return () => {
      window.removeEventListener('keydown', press, true);
      window.removeEventListener('keyup', release, true);
      window.removeEventListener('pointerdown', letGo, true);
      window.removeEventListener('blur', letGo);
    };
  }, []);
  return held;
}

export function useSettled(id: string): boolean {
  const held = useArrowHeld();
  const [settledOn, setSettledOn] = useState<string | null>(null);
  useEffect(() => () => setSettledOn(null), [id]);
  useEffect(() => {
    if (held) return;
    const timer = setTimeout(() => setSettledOn(id), SETTLE_MS);
    return () => clearTimeout(timer);
  }, [id, held]);
  return settledOn === id;
}
