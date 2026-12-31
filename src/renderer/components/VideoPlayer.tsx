import { useEffect, useRef, useState } from 'react';
import type { LibraryItem } from '../../shared/libraryMap';

const SECONDS_IN_MINUTE = 60;

interface Props {
  item: LibraryItem;
  shown: boolean;
  muted: boolean;
  onElement: (id: string, element: HTMLVideoElement | null) => void;
  onShown: (id: string) => void;
  onToggle: () => void;
  onPaused: (id: string, paused: boolean) => void;
  onFail: (id: string) => void;
  onSeeked: () => void;
}

function clock(seconds: number): string {
  const whole = Math.floor(seconds);
  return `${Math.floor(whole / SECONDS_IN_MINUTE)}:${String(whole % SECONDS_IN_MINUTE).padStart(2, '0')}`;
}

export function VideoPlayer({ item, shown, muted, onElement, onShown, onToggle, onPaused, onFail, onSeeked }: Props) {
  const { id, name } = item;
  const video = useRef<HTMLVideoElement>(null);
  const [time, setTime] = useState(0);
  const [duration, setDuration] = useState(0);
  useEffect(() => {
    const element = video.current;
    if (!element) return;
    element.src = `preview://video/${id}`;
    onElement(id, element);
    return () => {
      onElement(id, null);
      element.removeAttribute('src');
      element.load();
    };
  }, [id, onElement]);
  useEffect(() => {
    const element = video.current;
    if (!shown || !element) return;
    onShown(id);
    return () => {
      element.pause();
      element.currentTime = 0;
    };
  }, [shown, id, onShown]);
  const seek = (seconds: number) => {
    setTime(seconds);
    if (video.current) video.current.currentTime = seconds;
  };
  return (
    <>
      <video
        ref={video}
        aria-label={name}
        preload="auto"
        hidden={!shown}
        muted={muted || !shown}
        onClick={onToggle}
        onPlay={() => (shown ? onPaused(id, false) : video.current?.pause())}
        onPause={() => onPaused(id, true)}
        onError={() => onFail(id)}
        onDurationChange={(event) => setDuration(Number.isFinite(event.currentTarget.duration) ? event.currentTarget.duration : 0)}
        onTimeUpdate={(event) => setTime(event.currentTarget.currentTime)}
      />
      {shown && duration > 0 && (
        <div className="viewer-seek">
          <input
            type="range"
            aria-label="Position in the video"
            aria-valuetext={`${clock(time)} of ${clock(duration)}`}
            min={0}
            max={duration}
            step="any"
            value={time}
            onChange={(event) => seek(Number(event.target.value))}
            onPointerUp={onSeeked}
          />
          <span>
            {clock(time)} / {clock(duration)}
          </span>
        </div>
      )}
    </>
  );
}
