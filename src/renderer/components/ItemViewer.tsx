import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { isVideo } from '../../shared/browse';
import type { LibraryItem } from '../../shared/libraryMap';
import { ACTIONS, type Action, type Staged } from '../../shared/move';
import { arrowDirection } from '../arrowKeys';
import { sizeText } from '../formatSize';
import { useFullscreen } from '../fullscreen';
import { usePlayback } from '../playback';
import { useSavedSwitch } from '../savedSwitch';
import { useStills, type Direction, type StillState } from '../stills';
import { actionLabel } from './ActionGroups';
import { VideoPlayer } from './VideoPlayer';

const KEYS_BELONG_ELSEWHERE = 'input:not([type="range"], [type="checkbox"]), select, textarea, [contenteditable]';
const OPEN_ELSEWHERE = '[role="alertdialog"], .menu';
const ACTION_KEYS: Record<Action, string> = { move: 'A', moveDelete: 'S', delete: 'D' };
const UNSTAGE_KEY = 'X';
const AUTOPLAY_KEY = 'P';
const MUTE_KEY = 'M';

interface Props {
  items: LibraryItem[];
  index: number;
  staged: Staged;
  large: boolean;
  onShow: (index: number) => void;
  onStage: (ids: string[], action: Action | null) => void;
  onLarge: (large: boolean) => void;
}

interface Shortcuts {
  step: (towards: Direction) => void;
  stage: (action: Action | null) => void;
  togglePlayback: () => void;
  toggleAutoplay: () => void;
  toggleMute: () => void;
  setLarge: (large: boolean) => void;
  setFullscreen: (on: boolean) => void;
}

function actionFor(key: string): Action | null | undefined {
  const pressed = key.toUpperCase();
  if (pressed === UNSTAGE_KEY) return null;
  return ACTIONS.find(({ id }) => ACTION_KEYS[id] === pressed)?.id;
}

function pressesItself(target: EventTarget | null): boolean {
  return target instanceof Element && Boolean(target.closest('button, [type="checkbox"]'));
}

function shortcutFor(event: KeyboardEvent, large: boolean, shortcuts: Shortcuts): (() => void) | null {
  if (event.metaKey || event.ctrlKey || event.altKey) return null;
  const direction = arrowDirection(event.key);
  if (direction) {
    const onSeekBar = event.target instanceof HTMLInputElement && event.target.type === 'range';
    return onSeekBar ? null : () => shortcuts.step(direction);
  }
  const once = (act: () => void) => (event.repeat ? () => undefined : act);
  const action = actionFor(event.key);
  if (action !== undefined) return once(() => shortcuts.stage(action));
  if (event.key.toUpperCase() === AUTOPLAY_KEY) return once(shortcuts.toggleAutoplay);
  if (event.key.toUpperCase() === MUTE_KEY) return once(shortcuts.toggleMute);
  if (event.key.toLowerCase() === 'f') return once(() => shortcuts.setFullscreen(!document.fullscreenElement));
  if (event.key === 'Escape' && document.fullscreenElement) return once(() => shortcuts.setFullscreen(false));
  if (event.key === 'Escape') return large ? once(() => shortcuts.setLarge(false)) : null;
  if (pressesItself(event.target)) return null;
  if (event.key === 'Enter' && !document.fullscreenElement) return once(() => shortcuts.setLarge(!large));
  return event.key === ' ' ? once(shortcuts.togglePlayback) : null;
}

function useShortcuts(large: boolean, shortcuts: Shortcuts) {
  const latest = useRef({ large, shortcuts });
  useLayoutEffect(() => {
    latest.current = { large, shortcuts };
  });
  useEffect(() => {
    const press = (event: KeyboardEvent) => {
      const typing = event.target instanceof Element && event.target.closest(KEYS_BELONG_ELSEWHERE);
      if (typing || document.querySelector(OPEN_ELSEWHERE)) return;
      const action = shortcutFor(event, latest.current.large, latest.current.shortcuts);
      if (!action) return;
      event.preventDefault();
      action();
    };
    window.addEventListener('keydown', press, true);
    return () => window.removeEventListener('keydown', press, true);
  }, []);
}

interface KeyButtonProps {
  keyName: string;
  shortcut: string;
  className?: string;
  disabled?: boolean;
  pressed?: boolean;
  title?: string;
  onPress: () => void;
  children: ReactNode;
}

function KeyButton({ keyName, shortcut, className = 'icon-btn', disabled = false, pressed, title, onPress, children }: KeyButtonProps) {
  return (
    <button
      type="button"
      className={className}
      title={title}
      aria-disabled={disabled}
      aria-pressed={pressed}
      aria-keyshortcuts={shortcut}
      onClick={() => !disabled && onPress()}
    >
      {children} <kbd aria-hidden="true">{keyName}</kbd>
    </button>
  );
}

function StageButtons({ action, onStage }: { action: Action | undefined; onStage: (action: Action | null) => void }) {
  return (
    <div className="viewer-actions" role="group" aria-label="Stage this item">
      {ACTIONS.map(({ id, label, explain }) => (
        <KeyButton key={id} keyName={ACTION_KEYS[id]} shortcut={ACTION_KEYS[id]} className={`icon-btn ${id}`} pressed={action === id} title={explain} onPress={() => onStage(id)}>
          {label}
        </KeyButton>
      ))}
      <KeyButton keyName={UNSTAGE_KEY} shortcut={UNSTAGE_KEY} disabled={!action} onPress={() => onStage(null)}>
        Unstage
      </KeyButton>
    </div>
  );
}

function originalNote(item: LibraryItem, still: StillState | undefined, failed: boolean): string {
  const notes: string[] = [];
  if (still === 'missing') notes.push('No preview could be shown from this Mac.');
  if (item.originalOnlyInCloud) notes.push(isVideo(item) ? 'The original is only in iCloud, so it cannot play here.' : 'The original is only in iCloud.');
  if (failed) notes.push('This video cannot play here.');
  return notes.join(' ');
}

export function ItemViewer({ items, index, staged, large, onShow, onStage, onLarge }: Props) {
  const item = items[index];
  const [direction, setDirection] = useState<Direction>(1);
  const autoplay = useSavedSwitch('autoplay');
  const mute = useSavedSwitch('mute');
  const { stills, settle } = useStills(items, index, direction);
  const { videos, watching, failed, canPlay, keepElement, playUnlessPaused, report, fail, toggle } = usePlayback({ items, index, direction }, autoplay.isOn);
  const viewer = useRef<HTMLElement>(null);
  const fullscreen = useFullscreen(viewer);
  const focusViewer = () => viewer.current?.focus();
  useEffect(() => {
    if (large) viewer.current?.focus();
  }, [large]);

  const action = staged[item.id];
  const position = `${(index + 1).toLocaleString()} of ${items.length.toLocaleString()}`;
  const still = stills.get(item.id);
  const step = (towards: Direction) => {
    if (!items[index + towards]) return;
    setDirection(towards);
    onShow(index + towards);
  };
  const stage = (next: Action | null) => {
    if (next !== (action ?? null)) onStage([item.id], next);
  };
  useShortcuts(large, {
    step,
    stage,
    togglePlayback: toggle,
    toggleAutoplay: autoplay.toggle,
    toggleMute: () => watching && mute.toggle(),
    setLarge: onLarge,
    setFullscreen: fullscreen.change,
  });

  return (
    <section ref={viewer} className="viewer" aria-label="Viewer" tabIndex={-1}>
      <p className="only-read" role="status">
        {item.name}, {position}, {actionLabel(action)}
      </p>
      <header className="viewer-head">
        <strong>{item.name}</strong>
        <KeyButton keyName="F" shortcut="F" onPress={() => fullscreen.change(!fullscreen.isOn)}>
          {fullscreen.isOn ? 'Leave full screen' : 'Full screen'}
        </KeyButton>
        <KeyButton
          className={fullscreen.isOn ? 'icon-btn viewer-unused' : 'icon-btn'}
          keyName={large ? 'esc' : 'return'}
          shortcut={large ? 'Escape' : 'Enter'}
          onPress={() => onLarge(!large)}
        >
          {large ? 'Back to list' : 'Enlarge'}
        </KeyButton>
      </header>
      <div className={`viewer-stage ${action ?? 'none'}`}>
        {[...stills].map(([id, state]) =>
          state === 'missing' ? null : (
            <img
              key={id}
              src={`preview://still/${id}`}
              alt={id === item.id ? item.name : ''}
              hidden={id !== item.id || state !== 'ready' || watching !== null}
              onLoad={() => settle(id, 'ready')}
              onError={() => settle(id, 'missing')}
            />
          ),
        )}
        {videos.map((nearby) => (
          <VideoPlayer
            key={`video-${nearby.id}`}
            item={nearby}
            shown={watching?.id === nearby.id}
            muted={mute.isOn}
            onElement={keepElement}
            onShown={playUnlessPaused}
            onToggle={toggle}
            onPaused={report}
            onFail={fail}
            onSeeked={focusViewer}
          />
        ))}
        {!watching && still === 'missing' && <p className="browse-missing">No preview</p>}
        {!watching && still !== 'missing' && still !== 'ready' && <p className="browse-missing viewer-loading">Loading preview…</p>}
        {canPlay && (
          <div className="viewer-play">
            <KeyButton keyName="space" shortcut="Space" onPress={toggle}>
              {watching && !watching.paused ? 'Pause' : 'Play'}
            </KeyButton>
            {watching && (
              <KeyButton keyName={MUTE_KEY} shortcut={MUTE_KEY} pressed={mute.isOn} onPress={mute.toggle}>
                Mute
              </KeyButton>
            )}
          </div>
        )}
      </div>
      <div className="viewer-about">
        <p className="viewer-facts" aria-live="polite">
          {item.kind}, {item.day ?? 'no date'}, {sizeText(item.cloud, item.cloudUnknown)}. {originalNote(item, still, failed)}
          {fullscreen.refused && ' Full screen did not open.'}
        </p>
        <KeyButton keyName={AUTOPLAY_KEY} shortcut={AUTOPLAY_KEY} pressed={autoplay.isOn} title="Play each video when you stop on it" onPress={autoplay.toggle}>
          Autoplay {autoplay.isOn ? 'on' : 'off'}
        </KeyButton>
      </div>
      <div className="viewer-keys">
        <KeyButton keyName="←" shortcut="ArrowLeft" disabled={index === 0} onPress={() => step(-1)}>
          Previous
        </KeyButton>
        <span>{position}</span>
        <KeyButton keyName="→" shortcut="ArrowRight" disabled={index === items.length - 1} onPress={() => step(1)}>
          Next
        </KeyButton>
      </div>
      <StageButtons action={action} onStage={stage} />
    </section>
  );
}
