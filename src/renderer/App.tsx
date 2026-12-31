import { useCallback, useEffect, useState } from 'react';
import type { LibraryMap } from '../shared/libraryMap';
import type { Action, DriveCheck, JobView, Layout, MoveState, Review, Staged } from '../shared/move';
import type { DesktopApi, ThemeMode } from '../shared/shell';
import { ActionStep } from './components/ActionStep';
import { ChooseStep } from './components/ChooseStep';
import { DoneStep, ProgressStep } from './components/JobSteps';
import { MapView, type MapSelection } from './components/MapView';
import { History, LayoutChoice } from './components/MenuScreens';
import { ReviewStep } from './components/ReviewStep';
import { lacksDrive, plansOnly, stagedItems } from './stagedItems';

declare global {
  interface Window {
    desktopApi?: DesktopApi;
  }
}

const STEPS = ['Library', 'Action', 'Review', 'Progress', 'Done'] as const;
const MENU = [
  ['map', 'Map of your library'],
  ['history', 'History'],
  ['layout', 'Folder layout'],
] as const;

type Screen = 'flow' | (typeof MENU)[number][0];
type Page = 'library' | 'action' | 'review';
const PAGE_STEPS: Record<Page, number> = { library: 0, action: 1, review: 2 };

function errorText(error: unknown): string {
  return error instanceof Error ? error.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') : String(error);
}

function readSetting<T extends string>(key: string, fallback: T): T {
  return (localStorage.getItem(key) as T | null) ?? fallback;
}

function useLibrary() {
  const [map, setMap] = useState<LibraryMap | null>(null);
  const [error, setError] = useState<string | null>(null);
  const read = useCallback(() => {
    setError(null);
    window.desktopApi?.readLibraryMap().then(setMap, (failure: unknown) => setError(errorText(failure)));
  }, []);
  useEffect(read, [read]);
  return { map, error, read };
}

function useStaged(fail: (message: string) => void) {
  const [staged, setStaged] = useState<Staged | null>(null);
  useEffect(() => {
    window.desktopApi?.loadStaged().then(setStaged, (failure: unknown) => fail(`Your staged items could not be read: ${errorText(failure)}`));
  }, [fail]);
  const stage = useCallback(
    (ids: string[], action: Action | null) => {
      setStaged((current) => {
        if (!current) return current;
        const next = { ...current };
        for (const id of ids) {
          if (action) next[id] = action;
          else delete next[id];
        }
        window.desktopApi?.saveStaged(next).catch((failure: unknown) => fail(`Your staged items could not be saved: ${errorText(failure)}`));
        return next;
      });
    },
    [fail],
  );
  return { staged, stage };
}

function useMove(fail: (message: string) => void) {
  const [state, setState] = useState<MoveState | null>(null);
  useEffect(() => {
    window.desktopApi?.moveState().then(setState, (failure: unknown) => fail(errorText(failure)));
    return window.desktopApi?.onMoveUpdate(setState);
  }, [fail]);
  return state;
}

interface PlanInputs {
  map: LibraryMap;
  staged: Staged;
  layout: Layout;
  drive: DriveCheck | null;
}

function sameInputs(a: PlanInputs | null | undefined, b: PlanInputs | null): boolean {
  return Boolean(a && b && a.map === b.map && a.staged === b.staged && a.layout === b.layout && a.drive === b.drive);
}

const LIBRARY_CHANGED = 'Your photo library changed since imm read it.';

function canPlan({ map, staged, drive }: PlanInputs): boolean {
  const chosen = stagedItems(map.items, staged);
  return chosen.length > 0 && !lacksDrive(chosen, staged, drive);
}

function answerFor(inputs: PlanInputs, review: Review) {
  const matches = plansOnly(stagedItems(inputs.map.items, inputs.staged), inputs.staged, review);
  return matches ? { inputs, review, problem: null } : { inputs, review: null, problem: LIBRARY_CHANGED };
}

function useReview(inputs: PlanInputs | null) {
  const [answer, setAnswer] = useState<{ inputs: PlanInputs; review: Review | null; problem: string | null } | null>(null);
  const [asking, setAsking] = useState(false);
  const current = sameInputs(answer?.inputs, inputs) ? answer : null;
  useEffect(() => {
    if (!inputs || current || asking || !canPlan(inputs)) return;
    setAsking(true);
    window.desktopApi
      ?.reviewMove(inputs.staged, inputs.layout)
      .then(
        (review) => setAnswer(answerFor(inputs, review)),
        (failure: unknown) => setAnswer({ inputs, review: null, problem: errorText(failure) }),
      )
      .finally(() => setAsking(false));
  });
  const discard = useCallback(() => setAnswer(null), []);
  return { review: current?.review ?? null, problem: current?.problem ?? null, discard };
}

export function App() {
  const [theme, setTheme] = useState<ThemeMode>(() => readSetting<ThemeMode>('theme', 'dark'));
  const [layout, setLayout] = useState<Layout>(() => readSetting<Layout>('layout', 'month'));
  const [screen, setScreen] = useState<Screen>('flow');
  const [menuOpen, setMenuOpen] = useState(false);
  const [page, setPage] = useState<Page>('library');
  const [starting, setStarting] = useState(false);
  const [drive, setDrive] = useState<DriveCheck | null>(null);
  const [selection, setSelection] = useState<MapSelection | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const library = useLibrary();
  const { staged, stage } = useStaged(setProblem);
  const move = useMove(setProblem);
  const job = move?.job ?? null;
  const step = job ? { run: 3, done: 4 }[job.phase] : PAGE_STEPS[page];
  const planning = page === 'review' && move !== null && !job && !starting && library.map && staged;
  const plan = useReview(planning ? { map: library.map as LibraryMap, staged, layout, drive } : null);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    localStorage.setItem('theme', theme);
  }, [theme]);
  useEffect(() => localStorage.setItem('layout', layout), [layout]);
  useEffect(() => {
    document.querySelector('.main-panel')?.scrollTo?.(0, 0);
  }, [step, screen]);

  const run = (action: () => Promise<unknown> | undefined) => {
    setProblem(null);
    action()?.catch((failure: unknown) => setProblem(errorText(failure)));
  };
  const open = (next: Screen) => {
    setScreen(next);
    setMenuOpen(false);
    setProblem(null);
  };

  const finish = (next: Page) =>
    run(() =>
      window.desktopApi?.finishMove().then((ids) => {
        stage(ids, null);
        setPage(next);
        setDrive(null);
        library.read();
      }),
    );
  const actions = {
    onRun: () => run(() => window.desktopApi?.runMove().then(library.read)),
    onPause: () => run(() => window.desktopApi?.pauseMove()),
    onRemove: (shown: string[]) => run(() => window.desktopApi?.removeFromPhotos(shown).then(library.read)),
    onKeep: () => run(() => window.desktopApi?.keepInPhotos()),
    onStop: () => finish('library'),
  };
  const start = (reviewId: string, confirmedDeletion: boolean) => {
    setStarting(true);
    run(async () => {
      try {
        await window.desktopApi?.startMove(reviewId, confirmedDeletion);
        setPage('action');
      } finally {
        plan.discard();
        setStarting(false);
      }
      await window.desktopApi?.runMove();
      library.read();
    });
  };

  const jobScreen = (current: JobView, state: MoveState) => {
    if (current.phase === 'run') return <ProgressStep state={state} job={current} {...actions} />;
    return (
      <DoneStep
        job={current}
        onAgain={() => finish('library')}
        onReviewLeft={() => finish('action')}
        onReveal={() => run(() => window.desktopApi?.revealMove(current.id))}
      />
    );
  };

  const needsLibrary = screen === 'map' || (screen === 'flow' && !job);
  const libraryGate = () => {
    if (library.error) {
      return (
        <div role="alert" className="map-error">
          <h2>Could not read your photo library</h2>
          <p>{library.error}</p>
          <button type="button" className="icon-btn" onClick={library.read}>
            Try again
          </button>
        </div>
      );
    }
    return <p role="status">Reading your photo library…</p>;
  };

  const content = () => {
    if (screen === 'history') return <History />;
    if (screen === 'layout') return <LayoutChoice layout={layout} onChange={setLayout} />;
    if (!move) return <p role="status">Starting…</p>;
    if (!needsLibrary) return job && jobScreen(job, move);
    const { map } = library;
    if (!map || !staged) return libraryGate();
    if (screen === 'map') {
      return (
        <MapView
          map={map}
          onChoose={(next) => {
            setSelection(next);
            setPage('library');
            open('flow');
          }}
        />
      );
    }
    const driveChoice = {
      drive,
      layout,
      onChooseDrive: () => run(() => window.desktopApi?.chooseDrive().then((found) => found && setDrive(found))),
      onChangeLayout: () => open('layout'),
    };
    if (page === 'review') {
      return (
        <ReviewStep
          items={map.items}
          staged={staged}
          review={plan.review}
          problem={plan.problem}
          starting={starting}
          {...driveChoice}
          onSet={stage}
          onCheckAgain={() => {
            plan.discard();
            library.read();
          }}
          onBack={() => setPage('action')}
          onStart={start}
        />
      );
    }
    if (page === 'action') {
      return (
        <ActionStep
          items={map.items}
          staged={staged}
          {...driveChoice}
          onSet={stage}
          onBack={() => setPage('library')}
          onReview={() => setPage('review')}
        />
      );
    }
    return (
      <ChooseStep
        key={JSON.stringify(selection)}
        items={map.items}
        staged={staged}
        selection={selection}
        onClearSelection={() => setSelection(null)}
        onStage={stage}
        onContinue={() => setPage('action')}
      />
    );
  };

  return (
    <div className="app-shell">
      <header className="titlebar">
        <span className="titlebar-title" title="iCloud Media Mover">
          imm <small>{__APP_VERSION__}</small>
        </span>
        <ol className="steps" aria-label="Steps">
          {STEPS.map((name, index) => (
            <li key={name} aria-current={index === step ? 'step' : undefined} className={index < step ? 'past' : undefined}>
              {name}
            </li>
          ))}
        </ol>
        <div className="titlebar-actions">
          <button type="button" className="icon-btn" onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}>
            {theme === 'dark' ? 'Light' : 'Dark'}
          </button>
          <button type="button" className="icon-btn" aria-expanded={menuOpen} onClick={() => setMenuOpen(!menuOpen)}>
            More
          </button>
          {menuOpen && (
            <nav className="menu" aria-label="More" onKeyDown={(event) => event.key === 'Escape' && setMenuOpen(false)}>
              {MENU.map(([id, label]) => (
                <button key={id} type="button" onClick={() => open(id)}>
                  {label}
                </button>
              ))}
            </nav>
          )}
        </div>
      </header>
      {move?.testMode && <p className="test-banner">Test mode: made-up Photos library. Nothing real is changed.</p>}
      <main className="main-panel">
        {screen !== 'flow' && (
          <button type="button" className="link-btn" onClick={() => open('flow')}>
            ‹ Back
          </button>
        )}
        {problem && <p role="alert">{problem}</p>}
        {content()}
      </main>
    </div>
  );
}
