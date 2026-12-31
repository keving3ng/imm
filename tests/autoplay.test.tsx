import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ChooseStep } from '../src/renderer/components/ChooseStep';
import type { LibraryItem } from '../src/shared/libraryMap';

const SETTLED_MS = 250;
const playing = new Set<HTMLMediaElement>();
let mostAtOnce = 0;

beforeEach(() => {
  vi.useFakeTimers();
  playing.clear();
  mostAtOnce = 0;
  vi.spyOn(HTMLMediaElement.prototype, 'paused', 'get').mockImplementation(function (this: HTMLMediaElement) {
    return !playing.has(this);
  });
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(async function (this: HTMLMediaElement) {
    playing.add(this);
    mostAtOnce = Math.max(mostAtOnce, playing.size);
    fireEvent.play(this);
  });
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(function (this: HTMLMediaElement) {
    if (playing.delete(this)) fireEvent.pause(this);
  });
  vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(function (this: HTMLMediaElement) {
    if (!this.hasAttribute('src')) playing.delete(this);
  });
});

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

const item = (id: number, changes: Partial<LibraryItem> = {}): LibraryItem => ({
  id: String(id),
  name: `CLIP_${id}`,
  day: '2021-03-04',
  kind: 'Videos',
  place: 'library',
  cloud: 1000 - id,
  local: 1000 - id,
  cloudUnknown: false,
  localUnknown: false,
  ...changes,
});
const clips = (count: number) => Array.from({ length: count }, (_, id) => item(id));

const open = (items: LibraryItem[]) =>
  render(<ChooseStep items={items} staged={{}} selection={null} onClearSelection={vi.fn()} onStage={vi.fn()} onContinue={vi.fn()} />);
const settle = () => act(() => vi.advanceTimersByTime(SETTLED_MS));
const down = (key: string) => fireEvent.keyDown(document.body, { key });
const up = (key: string) => fireEvent.keyUp(document.body, { key });
const tap = (key: string) => {
  down(key);
  up(key);
};
const loaded = () => [...document.querySelectorAll('video')].map((video) => video.getAttribute('src')?.replace('preview://video/', ''));
const playingNow = () => [...playing].map((video) => video.getAttribute('aria-label'));
const autoplay = () => screen.getByRole('button', { name: /Autoplay/ });

it('starts nothing by itself until autoplay is turned on, then plays each video stopped on, one at a time', () => {
  open(clips(9));
  settle();
  expect(playingNow()).toEqual([]);
  tap('p');
  expect(playingNow()).toEqual(['CLIP_0']);
  tap('ArrowRight');
  expect(playingNow()).toEqual([]);
  settle();
  expect(playingNow()).toEqual(['CLIP_1']);
  expect(mostAtOnce).toBe(1);
  expect(screen.getByLabelText('CLIP_0')).not.toBeVisible();
  fireEvent.click(autoplay());
  tap('ArrowRight');
  settle();
  expect(playingNow()).toEqual([]);
});

it('remembers autoplay and mute the next time the library opens', () => {
  const { unmount } = open(clips(3));
  tap('p');
  settle();
  tap('m');
  unmount();
  open(clips(3));
  expect(autoplay()).toHaveAttribute('aria-pressed', 'true');
  settle();
  expect(playingNow()).toEqual(['CLIP_0']);
  expect(screen.getByRole('button', { name: 'Mute' })).toHaveAttribute('aria-pressed', 'true');
  expect((screen.getByLabelText('CLIP_0') as HTMLVideoElement).muted).toBe(true);
});

it('neither starts nor loads the videos passed while an arrow key is held', () => {
  open(clips(60));
  tap('p');
  settle();
  for (let step = 0; step < 30; step += 1) {
    down('ArrowRight');
    settle();
  }
  expect(playingNow()).toEqual([]);
  expect(loaded()).toEqual([]);
  up('ArrowRight');
  settle();
  expect(playingNow()).toEqual(['CLIP_30']);
  expect(vi.mocked(HTMLMediaElement.prototype.play)).toHaveBeenCalledTimes(2);
});

it.each([
  ['the window loses focus', () => fireEvent.blur(window)],
  ['the mouse is pressed', () => fireEvent.pointerDown(document.body)],
  ['Cmd hides the key being let go', () => fireEvent.keyDown(document.body, { key: 'ArrowRight', metaKey: true, repeat: true })],
])('plays the video stopped on when %s and no key release arrives', (_case, letGo) => {
  open(clips(9));
  tap('p');
  settle();
  down('ArrowRight');
  letGo();
  settle();
  expect(playingNow()).toEqual(['CLIP_1']);
});

it('says when a nearby video cannot play, and does not ask for it again in passing', () => {
  open(clips(9));
  tap('p');
  settle();
  fireEvent.error(screen.getByLabelText('CLIP_2'));
  expect(loaded()).toEqual(['0', '1', '3']);
  tap('ArrowRight');
  expect(loaded()).toEqual(['0', '1', '3']);
  tap('ArrowRight');
  settle();
  expect(screen.getByText(/This video cannot play here/)).toBeVisible();
  expect(playingNow()).toEqual([]);
});

it('tries a failed video again when the library is read again, but leaves it paused if it was', () => {
  const { rerender } = open(clips(3));
  tap('p');
  settle();
  tap(' ');
  fireEvent.error(screen.getByLabelText('CLIP_0'));
  expect(loaded()).toEqual(['1', '2']);
  rerender(<ChooseStep items={clips(3)} staged={{}} selection={null} onClearSelection={vi.fn()} onStage={vi.fn()} onContinue={vi.fn()} />);
  settle();
  expect(loaded()).toEqual(['0', '1', '2']);
  expect(playingNow()).toEqual([]);
  tap(' ');
  expect(playingNow()).toEqual(['CLIP_0']);
});

it('stops a video out of view that something else starts, such as a media key', () => {
  open(clips(3));
  settle();
  act(() => void (screen.getByLabelText('CLIP_1') as HTMLVideoElement).play());
  expect(playingNow()).toEqual([]);
});

it.each([
  ['AbortError', false],
  ['NotSupportedError', true],
])('after %s on starting, says the video cannot play: %s', async (name, says) => {
  open(clips(3));
  settle();
  vi.mocked(HTMLMediaElement.prototype.play).mockRejectedValueOnce(new DOMException('made up', name));
  await act(async () => tap(' '));
  expect(screen.queryByText(/This video cannot play here/) !== null).toBe(says);
});

it('makes nothing ready that is more than 40 items away', () => {
  const photos = Array.from({ length: 41 }, (_, id) => item(id, { kind: 'Photos' }));
  open([...photos, item(41)]);
  settle();
  expect(loaded()).toEqual([]);
  tap('ArrowRight');
  settle();
  expect(loaded()).toEqual(['41']);
});

it('keeps a paused video paused, even when autoplay is turned off and on or the library is read again', () => {
  const { rerender } = open(clips(3));
  tap('p');
  settle();
  tap(' ');
  expect(playingNow()).toEqual([]);
  tap('p');
  tap('p');
  rerender(<ChooseStep items={clips(3)} staged={{}} selection={null} onClearSelection={vi.fn()} onStage={vi.fn()} onContinue={vi.fn()} />);
  settle();
  expect(playingNow()).toEqual([]);
  tap(' ');
  expect(playingNow()).toEqual(['CLIP_0']);
});

it('makes ready the next three videos and the last one in the direction of travel, skipping photos', () => {
  open(Array.from({ length: 40 }, (_, id) => item(id, id % 2 ? { kind: 'Photos' } : {})));
  for (let step = 0; step < 20; step += 1) tap('ArrowRight');
  settle();
  expect(loaded().sort()).toEqual(['18', '20', '22', '24', '26']);
  tap('ArrowLeft');
  settle();
  expect(loaded().sort()).toEqual(['14', '16', '18', '20']);
});

it('stops and lets go of every video when the filter leaves them out or the library closes', () => {
  const { unmount } = open([...clips(5), item(9, { kind: 'Photos' })]);
  tap('p');
  settle();
  const first = [...document.querySelectorAll('video')];
  fireEvent.click(screen.getByRole('button', { name: 'Photos' }));
  expect([playingNow(), loaded()]).toEqual([[], []]);
  expect(first.map((video) => video.hasAttribute('src'))).toEqual([false, false, false, false]);
  fireEvent.click(screen.getByRole('button', { name: 'Photos' }));
  settle();
  const second = [...document.querySelectorAll('video')];
  expect(second.length).toBeGreaterThan(0);
  unmount();
  expect(second.some((video) => video.hasAttribute('src'))).toBe(false);
  expect(playingNow()).toEqual([]);
});

it('never asks for a video whose original is only in iCloud, near it or on it with autoplay on', () => {
  open([item(0), item(1, { originalOnlyInCloud: true }), item(2)]);
  tap('p');
  settle();
  expect(loaded()).toEqual(['0', '2']);
  tap('ArrowRight');
  settle();
  tap(' ');
  expect(screen.getByText(/The original is only in iCloud/)).toBeVisible();
  expect(playingNow()).toEqual([]);
  expect(loaded()).toEqual(['0', '2']);
});
