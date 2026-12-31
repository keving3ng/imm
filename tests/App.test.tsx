import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/renderer/App';
import { ChooseStep } from '../src/renderer/components/ChooseStep';
import type { LibraryItem } from '../src/shared/libraryMap';
import type { JobView, MoveState, Review } from '../src/shared/move';
import type { DesktopApi } from '../src/shared/shell';

const libraryItem = (id: string, cloud: number): LibraryItem => ({
  id,
  name: `IMG_${id}.JPG`,
  day: '2021-03-04',
  kind: 'Photos',
  place: 'library',
  cloud,
  local: 0,
  cloudUnknown: false,
  localUnknown: false,
});

const idle: MoveState = { job: null, running: null, current: null, stopReason: null, testMode: false };

const job = (changes: Partial<JobView>): JobView => ({
  id: 'job',
  folder: '/Volumes/Spare',
  volumeName: 'Spare',
  phase: 'run',
  stage: 'copy',
  batch: 1,
  batches: 1,
  items: [],
  askBeforeRemoving: false,
  skipped: [],
  total: { count: 2, bytes: 3000 },
  copied: { count: 0, bytes: 0 },
  removed: { count: 0, bytes: 0 },
  failed: 0,
  ...changes,
});

const review: Review = {
  id: 'r1',
  checked: ['A', 'B'],
  actions: { A: 'delete', B: 'moveDelete' },
  totals: { move: { count: 0, bytes: 0 }, moveDelete: { count: 1, bytes: 2000 }, delete: { count: 1, bytes: 1000 } },
  deletions: [{ id: 'A', name: 'IMG_A.JPG', day: '2021-03-04', bytes: 1000, sizeUnknown: false }],
  drive: { volumeName: 'Spare', folder: '/Volumes/Spare', freeBytes: 1e12, neededBytes: 1e9 },
  mac: { freeBytes: 1e12, neededBytes: 5e9 },
  download: { count: 0, bytes: 0 },
  chunks: [],
  kept: [],
  skipped: [],
  unknownSizes: 0,
  problem: null,
};

function install(changes: Partial<DesktopApi> = {}) {
  const api: DesktopApi = {
    readLibraryMap: async () => ({ items: [libraryItem('A', 1000), libraryItem('B', 2000)], previewBytesOnMac: 0, sharedExcluded: 0 }),
    loadStaged: async () => ({}),
    saveStaged: vi.fn(async () => undefined),
    moveState: async () => idle,
    onMoveUpdate: () => () => undefined,
    chooseDrive: async () => ({ folder: '/Volumes/Spare', volumeName: 'Spare', freeBytes: 1e12, problem: null }),
    reviewMove: vi.fn(async (actions) => ({ ...review, checked: Object.keys(actions), actions })),
    startMove: vi.fn(async () => undefined),
    runMove: vi.fn(async () => undefined),
    pauseMove: async () => undefined,
    removeFromPhotos: async () => [],
    keepInPhotos: async () => undefined,
    finishMove: async () => [],
    moveHistory: async () => [],
    revealMove: async () => undefined,
    ...changes,
  };
  window.desktopApi = api;
  render(<App />);
  return api;
}

const button = (name: string | RegExp) => screen.getByRole('button', { name });
const currentStep = () => within(screen.getByRole('list', { name: 'Steps' })).getByRole('listitem', { current: 'step' }).textContent;

afterEach(() => {
  cleanup();
  localStorage.clear();
});

async function stageBothAndReview() {
  const api = install();
  fireEvent.click(await screen.findByRole('button', { name: 'Stage all 2' }));
  fireEvent.click(button('Continue'));
  expect(button('Review')).toBeDisabled();
  fireEvent.change(screen.getByRole('combobox', { name: 'Action for IMG_A.JPG' }), { target: { value: 'delete' } });
  fireEvent.click(button(/Choose a folder/));
  await waitFor(() => expect(button('Review')).toBeEnabled());
  fireEvent.click(button('Review'));
  await screen.findByRole('checkbox', { name: /with no copy/ });
  return api;
}

describe('the guided run', () => {
  it('stages with Move & delete, and starts only after deletions are confirmed', async () => {
    const api = await stageBothAndReview();
    expect(api.reviewMove).toHaveBeenCalledWith({ A: 'delete', B: 'moveDelete' }, 'month');
    expect(currentStep()).toBe('Review');
    expect(button('Start')).toBeDisabled();
    fireEvent.click(screen.getByRole('checkbox', { name: /with no copy/ }));
    fireEvent.click(button('Start'));
    await waitFor(() => expect(api.runMove).toHaveBeenCalled());
    expect(api.startMove).toHaveBeenCalledWith('r1', true);
  });

  it('cannot start from the old plan after a change on the review screen, and asks for the deletion tick again', async () => {
    const api = await stageBothAndReview();
    fireEvent.click(await screen.findByRole('checkbox', { name: /with no copy/ }));
    expect(button('Start')).toBeEnabled();
    let answer: (made: Review) => void = () => undefined;
    vi.mocked(api.reviewMove).mockImplementation(() => new Promise((resolve) => (answer = resolve)));
    fireEvent.change(screen.getByRole('combobox', { name: 'Action for IMG_B.JPG' }), { target: { value: 'delete' } });
    expect(button('Start')).toBeDisabled();
    expect(api.reviewMove).toHaveBeenLastCalledWith({ A: 'delete', B: 'delete' }, 'month');
    fireEvent.change(screen.getByRole('combobox', { name: 'Action for IMG_B.JPG' }), { target: { value: 'move' } });
    await act(async () => answer({ ...review, id: 'between' }));
    expect(button('Start')).toBeDisabled();
    expect(api.reviewMove).toHaveBeenLastCalledWith({ A: 'delete', B: 'move' }, 'month');
    await act(async () => answer({ ...review, actions: { A: 'delete', B: 'move' }, id: 'r3' }));
    expect(button('Start')).toBeDisabled();
    fireEvent.click(screen.getByRole('checkbox', { name: /with no copy/ }));
    fireEvent.click(button('Start'));
    expect(api.startMove).toHaveBeenCalledWith('r3', true);
  });

  it('keeps a changed item where it is listed, with its new action and totals, until the screen is opened again', async () => {
    await stageBothAndReview();
    const listed = (group: string) => within(screen.getByRole('region', { name: group })).queryAllByRole('combobox').map((box) => box.getAttribute('aria-label'));
    const heading = (group: string) => within(screen.getByRole('region', { name: group })).getByRole('heading').textContent;
    expect([listed('Move'), listed('Move & delete'), listed('Delete')]).toEqual([[], ['Action for IMG_B.JPG'], ['Action for IMG_A.JPG']]);
    fireEvent.change(screen.getByRole('combobox', { name: 'Action for IMG_A.JPG' }), { target: { value: 'move' } });
    expect([listed('Move'), listed('Move & delete'), listed('Delete')]).toEqual([[], ['Action for IMG_B.JPG'], ['Action for IMG_A.JPG']]);
    expect(screen.getByText('Now: Move')).toBeVisible();
    expect([heading('Move'), heading('Delete')]).toEqual(['Move 1 item, 1.0 KB', 'Delete 0 items, 0 bytes']);
    fireEvent.click(button('Back'));
    fireEvent.click(button('Review'));
    expect([listed('Move'), listed('Delete')]).toEqual([['Action for IMG_A.JPG'], []]);
    await screen.findByRole('button', { name: 'Start' });
  });

  it('makes a new plan when the folder layout changes', async () => {
    const api = await stageBothAndReview();
    fireEvent.click(button('More'));
    fireEvent.click(button('Folder layout'));
    const other = screen.getAllByRole('radio').find((choice) => !(choice as HTMLInputElement).checked);
    fireEvent.click(other as HTMLElement);
    fireEvent.click(button('‹ Back'));
    await screen.findByRole('checkbox', { name: /with no copy/ });
    expect(api.reviewMove).toHaveBeenLastCalledWith({ A: 'delete', B: 'moveDelete' }, localStorage.getItem('layout'));
    expect(localStorage.getItem('layout')).not.toBe('month');
  });

  it('sets a group without staging again what was taken off, unless it is ticked', async () => {
    const api = install();
    fireEvent.click(await screen.findByRole('button', { name: 'Stage all 2' }));
    fireEvent.click(button('Continue'));
    fireEvent.change(screen.getByRole('combobox', { name: 'Action for IMG_A.JPG' }), { target: { value: '' } });
    const group = within(screen.getByRole('group', { name: 'Set a group' }));
    expect(group.getByText('Set all 1 staged here to:')).toBeVisible();
    fireEvent.click(group.getByRole('button', { name: 'Delete' }));
    expect(api.saveStaged).toHaveBeenLastCalledWith({ B: 'delete' });
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select IMG_A.JPG' }));
    fireEvent.click(group.getByRole('button', { name: 'Move' }));
    expect(api.saveStaged).toHaveBeenLastCalledWith({ A: 'move', B: 'delete' });
  });

  it('can start when a listed item is skipped, and names it', async () => {
    const api = await stageBothAndReview();
    const skipped = [{ name: 'IMG_B.JPG', reason: 'It is shared.' }];
    vi.mocked(api.reviewMove).mockResolvedValueOnce({ ...review, id: 'r2', actions: { A: 'delete' }, skipped });
    fireEvent.change(screen.getByRole('combobox', { name: 'Action for IMG_B.JPG' }), { target: { value: 'move' } });
    expect(await screen.findByText(/It is shared/)).toBeVisible();
    fireEvent.click(screen.getByRole('checkbox', { name: /with no copy/ }));
    expect(button('Start')).toBeEnabled();
  });

  it('says why a plan could not be made and tries again when asked', async () => {
    const api = await stageBothAndReview();
    vi.mocked(api.reviewMove).mockRejectedValueOnce(new Error('Spare is not connected.'));
    fireEvent.change(screen.getByRole('combobox', { name: 'Action for IMG_B.JPG' }), { target: { value: 'move' } });
    expect(await screen.findByText(/Spare is not connected/)).toBeVisible();
    expect(button('Start')).toBeDisabled();
    fireEvent.click(button('Check again'));
    expect(await screen.findByRole('checkbox', { name: /with no copy/ })).not.toBeChecked();
  });

  it('says the run is waiting on the macOS question, with nothing to press in imm (ICLOUDMOVE-38)', async () => {
    install({ moveState: async () => ({ ...idle, running: 'confirming', job: job({}) }) });
    expect(await screen.findByRole('alert')).toHaveTextContent('Waiting for you');
    expect(button('Pause')).toBeDisabled();
  });

  it('says it is reading earlier copies again, and lets the person pause (ICLOUDMOVE-29)', async () => {
    install({ moveState: async () => ({ ...idle, running: 'checking', current: { name: 'IMG_A.JPG', progress: 0 }, job: job({}) }) });
    expect(await screen.findByText(/Now: IMG_A\.JPG\. Checking earlier copies on the drive again/)).toBeInTheDocument();
    expect(button('Pause')).toBeEnabled();
  });

  it('reopens an interrupted run at its progress and shows why it stopped', async () => {
    const items = [{ ...libraryItem('A', 1000), bytes: 1000, sizeUnknown: false, sharing: 'none' as const, status: 'failed' as const, reason: 'network lost' }];
    install({ moveState: async () => ({ ...idle, stopReason: 'The drive is not connected.', job: job({ items }) }) });
    expect(await screen.findByRole('alert')).toHaveTextContent('not connected');
    expect(currentStep()).toBe('Progress');
    expect(screen.getByRole('cell', { name: /Not copied/ })).toHaveTextContent('network lost');
    expect(screen.queryByRole('combobox')).toBeNull();
    expect(button('Resume')).toBeEnabled();
  });
});

describe('looking through the library', () => {
  const key = (name: string, target: Element = document.activeElement ?? document.body) => fireEvent.keyDown(target, { key: name });
  const viewer = () => screen.getByRole('region', { name: 'Viewer' });
  const shownItem = () => within(viewer()).getByRole('status').textContent;
  const loading = () => [...document.querySelectorAll('img')].map((image) => image.getAttribute('src'));
  const video = (id: string, cloud: number): LibraryItem => ({ ...libraryItem(id, cloud), kind: 'Videos' });
  const selectedRow = () => screen.getByRole('row', { selected: true }).textContent;

  async function openLibrary(items: LibraryItem[]) {
    const api = install({ readLibraryMap: async () => ({ items, previewBytesOnMac: 0, sharedExcluded: 0 }) });
    await screen.findByRole('region', { name: 'Viewer' });
    return api;
  }

  it('shows the picked item, follows the filtered list in its order, and stops at both ends', async () => {
    await openLibrary([video('A', 1000), libraryItem('B', 9000), video('C', 3000), video('D', 2000)]);
    expect(shownItem()).toBe('IMG_B.JPG, 1 of 4, Not staged');
    fireEvent.click(button('Videos'));
    fireEvent.click(button('IMG_D.JPG'));
    expect(shownItem()).toContain('IMG_D.JPG, 2 of 3');
    key('ArrowRight');
    key('ArrowDown');
    expect(shownItem()).toContain('IMG_A.JPG, 3 of 3');
    key('ArrowUp');
    fireEvent.click(button('Previous'));
    key('ArrowLeft');
    expect(shownItem()).toContain('IMG_C.JPG, 1 of 3');
    expect(selectedRow()).toContain('IMG_C.JPG');
  });

  it('keeps the list on the item in view far down a long library, without drawing every row', async () => {
    await openLibrary(Array.from({ length: 5000 }, (_, index) => libraryItem(String(index), 9000 - index)));
    for (let step = 0; step < 205; step += 1) key('ArrowRight');
    expect(shownItem()).toContain('IMG_205.JPG, 206 of 5,000');
    expect(selectedRow()).toContain('IMG_205.JPG');
    expect(screen.getAllByRole('row').length).toBeLessThan(200);
  });

  it.each([
    ['a', 'move', 'Move'],
    ['s', 'moveDelete', 'Move & delete'],
    ['d', 'delete', 'Delete'],
  ])('stages with "%s" as %s, switching from another action, and "x" takes it off', async (name, action, label) => {
    const api = await openLibrary([libraryItem('A', 1000), libraryItem('B', 2000)]);
    key(name === 'd' ? 'a' : 'd');
    key(name);
    expect(api.saveStaged).toHaveBeenLastCalledWith({ B: action });
    expect(shownItem()).toContain(`, ${label}`);
    expect(selectedRow()).toContain(label);
    expect(within(viewer()).getByRole('button', { name: label })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByLabelText('Staged')).toHaveTextContent(`${label}: 1 item, 2.0 KB`);
    key('x');
    expect(api.saveStaged).toHaveBeenLastCalledWith({});
    expect(shownItem()).toContain('Not staged');
  });

  it('asks only for small local previews while moving, a few at a time, and drops the ones passed by', async () => {
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue();
    vi.spyOn(HTMLMediaElement.prototype, 'pause').mockReturnValue();
    vi.spyOn(HTMLMediaElement.prototype, 'load').mockReturnValue();
    await openLibrary(Array.from({ length: 40 }, (_, index) => video(String(index), 1000 - index)));
    for (let step = 0; step < 30; step += 1) key('ArrowRight');
    expect(loading()).toEqual(['preview://still/0', 'preview://still/1']);
    for (let round = 0; round < 10; round += 1) document.querySelectorAll('img').forEach((image) => fireEvent.load(image));
    expect(loading().sort()).toEqual([29, 30, 31, 32, 33].map((id) => `preview://still/${id}`));
    expect(screen.getByRole('img', { name: 'IMG_30.JPG' })).toBeVisible();
    expect(document.querySelector('video')).toBeNull();
    key(' ');
    expect(document.querySelector('video')).toHaveAttribute('src', 'preview://video/30');
    key('ArrowRight');
    key('ArrowLeft');
    expect(document.querySelector('video')).toBeNull();
  });

  it('says when a video is only in iCloud and does not try to play it', async () => {
    await openLibrary([{ ...video('A', 1000), local: 40, originalOnlyInCloud: true }]);
    expect(screen.getByText(/The original is only in iCloud, so it cannot play here/)).toBeVisible();
    key(' ');
    expect(document.querySelector('video')).toBeNull();
  });

  it('keeps loading past items that have no preview on this Mac, and says so', async () => {
    await openLibrary(Array.from({ length: 9 }, (_, index) => libraryItem(String(index), 1000 - index)));
    for (let round = 0; round < 4; round += 1) document.querySelectorAll('img').forEach((image) => fireEvent.error(image));
    expect(screen.getByText(/No preview could be shown from this Mac/)).toBeVisible();
    for (let step = 0; step < 5; step += 1) key('ArrowRight');
    expect(loading()).toContain('preview://still/5');
  });

  it('leaves full screen on the first Escape and the enlarged viewer on the second, and acts once on a held key', async () => {
    let full: Element | null = null;
    const change = (next: Element | null) => async () => {
      full = next;
      document.dispatchEvent(new Event('fullscreenchange'));
    };
    Object.defineProperty(document, 'fullscreenElement', { configurable: true, get: () => full });
    document.exitFullscreen = change(null);
    await openLibrary([libraryItem('A', 1000), libraryItem('B', 2000)]);
    viewer().requestFullscreen = change(viewer());
    key('Enter');
    key('f');
    fireEvent.keyDown(document.body, { key: 'f', repeat: true });
    expect(button('Leave full screen')).toBeVisible();
    key('ArrowRight');
    key('d');
    key('Escape');
    expect(button('Full screen')).toBeVisible();
    expect(button('Back to list')).toBeVisible();
    fireEvent.keyDown(document.body, { key: 'Escape', repeat: true });
    expect(button('Back to list')).toBeVisible();
    key('Escape');
    expect(button('Enlarge')).toBeVisible();
    expect(shownItem()).toBe('IMG_A.JPG, 2 of 2, Delete');
  });

  it('shows the item now in that place when a fresh read of the library drops the one in view', () => {
    const items = [libraryItem('A', 3000), libraryItem('B', 2000), libraryItem('C', 1000)];
    const step = (current: LibraryItem[]) => (
      <ChooseStep items={current} staged={{}} selection={null} onClearSelection={vi.fn()} onStage={vi.fn()} onContinue={vi.fn()} />
    );
    const { rerender } = render(step(items));
    fireEvent.click(button('IMG_B.JPG'));
    rerender(step([items[0], items[2]]));
    expect(shownItem()).toContain('IMG_C.JPG, 2 of 2');
    rerender(step([]));
    expect(screen.getByText('This library has no photos or videos.')).toBeVisible();
  });

  it('leaves the keys alone while typing, on a focused button or while a menu is open', async () => {
    const api = await openLibrary([libraryItem('A', 1000), video('B', 2000)]);
    const date = screen.getByLabelText('Before');
    for (const name of ['ArrowRight', 'd', ' ']) key(name, date);
    key(' ', button('Next'));
    fireEvent.keyDown(document.body, { key: 'd', metaKey: true });
    fireEvent.click(button('More'));
    for (const name of ['ArrowRight', 'd', ' ']) key(name, button('More'));
    expect(shownItem()).toBe('IMG_B.JPG, 1 of 2, Not staged');
    expect(document.querySelector('video')).toBeNull();
    expect(api.saveStaged).not.toHaveBeenCalled();
  });
});
