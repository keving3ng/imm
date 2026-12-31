import { useEffect, useState, type RefObject } from 'react';

export function useFullscreen(target: RefObject<HTMLElement>) {
  const [isOn, setIsOn] = useState(false);
  const [refused, setRefused] = useState(false);
  useEffect(() => {
    const read = () => setIsOn(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', read);
    return () => document.removeEventListener('fullscreenchange', read);
  }, []);
  const change = (on: boolean) => {
    setRefused(false);
    const changing = on ? target.current?.requestFullscreen() : document.exitFullscreen();
    changing?.catch(() => setRefused(true));
  };
  return { isOn, refused, change };
}
