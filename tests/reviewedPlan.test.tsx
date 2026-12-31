import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, onTestFinished } from 'vitest';
import { MarkStore } from '../src/main/marks';
import { createMoveHandlers } from '../src/main/move/handlers';
import { App } from '../src/renderer/App';
import type { LibraryItem } from '../src/shared/libraryMap';
import type { Action, Layout, MoveItem, MoveState, Staged } from '../src/shared/move';

afterEach(() => {
  cleanup();
  localStorage.clear();
});

const entry = (id: string, cloud: number): LibraryItem => ({
  id,
  name: `IMG_${id}.JPG`,
  day: '2021-03-04',
  kind: 'Photos',
  place: 'library',
  cloud,
  local: cloud,
  cloudUnknown: false,
  localUnknown: false,
  sharing: 'none',
});

const LIBRARY = [entry('A', 4000), entry('B', 3000), entry('C', 2000), entry('D', 1000)];

function openApp({ saved = {}, reads = [LIBRARY] }: { saved?: Staged; reads?: LibraryItem[][] } = {}) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'reviewed-plan-')));
  onTestFinished(() => fs.rmSync(root, { recursive: true, force: true }));
  const at = (name: string) => path.join(root, name);
  for (const name of ['drive', 'photos', 'home', 'settings']) fs.mkdirSync(at(name));
  fs.writeFileSync(at('settings/staged.json'), JSON.stringify(saved));
  const remaining = [...reads];
  const marks = new MarkStore(at('settings'));
  let listener: (state: MoveState) => void = () => undefined;
  const move = createMoveHandlers({
    dataFolder: at('settings'),
    helperPath: at('no-helper'),
    homeFolder: at('home'),
    libraryPath: at('photos'),
    readLibrary: async () => ({ items: (remaining.length > 1 ? remaining.shift() : remaining[0]) ?? [], previewBytesOnMac: 0, sharedExcluded: 0 }),
    assertTestedMacos: () => undefined,
    env: { ICLOUD_MOVER_FAKE_PHOTOS: at('photos') },
    pickFolder: async () => at('drive'),
    reveal: () => undefined,
    staged: () => marks.load(),
    drive: {
      volume: async (asked) => {
        const spare = asked === at('drive');
        return { uuid: spare ? 'SPARE' : 'MAC', mount: asked, name: 'Spare', internal: !spare, virtual: false, readOnly: false, free: 1e12 };
      },
      copy: async () => undefined,
      hash: async () => '',
    },
    onChange: (state) => listener(state),
  });
  window.desktopApi = {
    readLibraryMap: () => move.readLibrary(),
    loadStaged: () => marks.load(),
    saveStaged: (staged: Staged) => marks.save(staged),
    moveState: () => move.state(),
    onMoveUpdate: (next) => {
      listener = next;
      return () => undefined;
    },
    chooseDrive: () => move.chooseDrive(),
    reviewMove: (staged: Staged, layout: Layout) => move.review(staged, layout),
    startMove: (id, confirmed) => move.start(id, confirmed),
    runMove: async () => undefined,
    pauseMove: async () => undefined,
    removeFromPhotos: async () => [],
    keepInPhotos: async () => undefined,
    finishMove: async () => [],
    moveHistory: async () => [],
    revealMove: async () => undefined,
  };
  render(<App />);
  return { move, jobs: at('settings/jobs') };
}

function startedActions(jobs: string): Record<string, Action> {
  const [log] = fs.readdirSync(jobs);
  const { items } = JSON.parse(fs.readFileSync(path.join(jobs, log), 'utf8').split('\n')[0]) as { items: MoveItem[] };
  return Object.fromEntries(items.flatMap(({ id, action }) => (action ? [[id, action]] : [])));
}

const button = (name: string | RegExp) => screen.getByRole('button', { name });
const press = (key: string) => fireEvent.keyDown(document.body, { key });
const choice = (id: string) => screen.getByRole('combobox', { name: `Action for IMG_${id}.JPG` });
const shownActions = () => Object.fromEntries(['A', 'B', 'C', 'D'].map((id) => [id, (choice(id) as HTMLSelectElement).value]));

it('starts exactly the actions shown on Review, after keys in Library and a change on Review itself', async () => {
  const { move, jobs } = openApp();
  await screen.findByRole('region', { name: 'Viewer' });
  for (const key of ['a', 'ArrowRight', 's', 'ArrowRight', 'd', 'ArrowRight', 'd']) press(key);
  fireEvent.click(button('Continue'));
  fireEvent.click(button(/Choose a folder/));
  await waitFor(() => expect(button('Review')).toBeEnabled());
  fireEvent.click(button('Review'));
  await screen.findByRole('checkbox', { name: 'Delete these 2 with no copy' });

  const change = (id: string, action: Action | '') => fireEvent.change(choice(id), { target: { value: action } });
  change('A', 'delete');
  change('B', 'move');
  change('C', 'moveDelete');
  change('D', '');
  const tick = await screen.findByRole('checkbox', { name: 'Delete these 1 with no copy' });
  const shown = shownActions();
  expect(shown).toEqual({ A: 'delete', B: 'move', C: 'moveDelete', D: '' });
  expect(button('Start')).toBeDisabled();
  fireEvent.click(tick);
  fireEvent.click(button('Start'));

  await waitFor(async () => expect((await move.state()).job).not.toBeNull());
  expect(startedActions(jobs)).toEqual({ A: 'delete', B: 'move', C: 'moveDelete' });
});

it.each([
  ['came back', [entry('A', 4000), { ...entry('B', 3000), place: 'deleted' as const }], [entry('A', 4000), entry('B', 3000)], { A: 'move', B: 'moveDelete' }],
  ['left', [entry('A', 4000), entry('B', 3000)], [entry('A', 4000)], { A: 'move' }],
  ['took the place of another', [entry('A', 4000), { ...entry('B', 3000), place: 'deleted' as const }], [{ ...entry('A', 4000), place: 'deleted' as const }, entry('B', 3000)], { B: 'moveDelete' }],
])('refuses to start when a staged item %s since the library was read, until it is shown', async (_case, before, after, expected) => {
  const { move, jobs } = openApp({ saved: { A: 'move', B: 'moveDelete' }, reads: [before, after] });
  await screen.findByRole('region', { name: 'Viewer' });
  fireEvent.click(button('Continue'));
  fireEvent.click(button(/Choose a folder/));
  await waitFor(() => expect(button('Review')).toBeEnabled());
  fireEvent.click(button('Review'));
  expect(await screen.findByText(/Your photo library changed/)).toBeVisible();
  expect(button('Start')).toBeDisabled();
  fireEvent.click(button('Check again'));
  await waitFor(() => expect(button('Start')).toBeEnabled());
  expect(screen.getAllByRole('combobox')).toHaveLength(Object.keys(expected).length);
  fireEvent.click(button('Start'));
  await waitFor(async () => expect((await move.state()).job).not.toBeNull());
  expect(startedActions(jobs)).toEqual(expected);
});

it('reviews deletions without a drive when an item staged to move has left the library', async () => {
  openApp({ saved: { A: 'delete', GONE: 'moveDelete' } });
  await screen.findByRole('region', { name: 'Viewer' });
  fireEvent.click(button('Continue'));
  fireEvent.click(button('Review'));
  expect(await screen.findByRole('checkbox', { name: 'Delete these 1 with no copy' })).toBeVisible();
});
