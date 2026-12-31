import { useMemo, useState, type ChangeEvent, type MouseEvent, type ReactNode } from 'react';
import { browseItems, DATE_RANGES, endOfOldest, tally, type DateRangeId } from '../../shared/browse';
import type { LibraryItem, MediaKind } from '../../shared/libraryMap';
import { DEFAULT_ACTION, type Action, type Staged } from '../../shared/move';
import { stagedItems } from '../stagedItems';
import { ActionTotals, itemsAndSize, StepBar } from './common';
import { ItemViewer } from './ItemViewer';
import { LibraryList } from './LibraryList';
import type { MapSelection } from './MapView';

const OLDEST = [
  [6, 'first 6 months'],
  [12, 'first year'],
  [24, 'first 2 years'],
  [36, 'first 3 years'],
] as const;
export const KINDS: MediaKind[] = ['Videos', 'Screen recordings', 'Live Photos', 'Photos', 'Screenshots', 'RAW', 'Bursts'];

interface Props {
  items: LibraryItem[];
  staged: Staged;
  selection: MapSelection | null;
  onClearSelection: () => void;
  onStage: (ids: string[], action: Action | null) => void;
  onContinue: () => void;
}

function useFilters({ items, selection, onClearSelection }: Pick<Props, 'items' | 'selection' | 'onClearSelection'>, onChange: () => void) {
  const [kinds, setKinds] = useState<ReadonlySet<MediaKind>>(() => new Set(selection?.kind ? [selection.kind] : []));
  const [range, setRange] = useState<DateRangeId>('all');
  const [takenBefore, setTakenBefore] = useState('');
  const [today] = useState(() => new Date());
  const matching = useMemo(
    () => browseItems(items, { kinds, range, takenBefore, period: selection?.period }, today),
    [items, kinds, range, takenBefore, selection, today],
  );
  const toggleKind = (kind: MediaKind) => {
    const next = new Set(kinds);
    if (!next.delete(kind)) next.add(kind);
    setKinds(next);
    onChange();
  };
  const chooseRange = (event: ChangeEvent<HTMLSelectElement>) => {
    setRange(event.target.value as DateRangeId);
    event.target.blur();
    onChange();
  };
  const chooseOldest = (event: ChangeEvent<HTMLSelectElement>) => {
    setTakenBefore(endOfOldest(items, Number(event.target.value)));
    setRange('all');
    event.target.blur();
    onChange();
  };
  const chooseBefore = (event: ChangeEvent<HTMLInputElement>) => {
    setTakenBefore(event.target.value);
    onChange();
  };
  const clear = () => {
    setKinds(new Set());
    setRange('all');
    setTakenBefore('');
    onClearSelection();
    onChange();
  };
  const narrowed = kinds.size > 0 || range !== 'all' || takenBefore !== '' || selection !== null;
  return { matching, kinds, range, takenBefore, narrowed, toggleKind, chooseRange, chooseOldest, chooseBefore, clear };
}

function Filters({ filters, period }: { filters: ReturnType<typeof useFilters>; period: string | undefined }) {
  return (
    <>
      <div className="map-choice browse-kinds" role="group" aria-label="Kind">
        {KINDS.map((kind) => (
          <button key={kind} type="button" aria-pressed={filters.kinds.has(kind)} onClick={() => filters.toggleKind(kind)}>
            {kind}
          </button>
        ))}
      </div>
      <div className="browse-dates">
        <label>
          Taken
          <select value={filters.range} onChange={filters.chooseRange}>
            {DATE_RANGES.map(({ id, label }) => (
              <option key={id} value={id}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <label>
          Oldest
          <select value="" onChange={filters.chooseOldest}>
            <option value="">Choose a period</option>
            {OLDEST.map(([months, label]) => (
              <option key={months} value={months}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <label>
          Before
          <input type="date" value={filters.takenBefore} onChange={filters.chooseBefore} />
        </label>
        {period && <span>From the map: {period}</span>}
        {filters.narrowed && (
          <button type="button" className="link-btn" onClick={filters.clear}>
            Show everything
          </button>
        )}
      </div>
    </>
  );
}

function leaveKeysToTheViewer(event: MouseEvent) {
  if (!(event.target instanceof Element) || !event.target.closest('button, tr')) return;
  event.preventDefault();
  if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
}

function BulkStaging({ matching, staged, onStage }: { matching: LibraryItem[]; staged: Staged; onStage: Props['onStage'] }): ReactNode {
  const unstaged = useMemo(() => matching.filter((item) => !staged[item.id]), [matching, staged]);
  const stagedHere = useMemo(() => matching.filter((item) => staged[item.id]), [matching, staged]);
  const total = useMemo(() => tally(matching), [matching]);
  return (
    <div className="list-head">
      <strong>{itemsAndSize(total, total.unknown)}</strong>
      <button type="button" className="icon-btn" disabled={!unstaged.length} onClick={() => onStage(unstaged.map((item) => item.id), DEFAULT_ACTION)}>
        Stage all {matching.length.toLocaleString()}
      </button>
      <button type="button" className="icon-btn" disabled={!stagedHere.length} onClick={() => onStage(stagedHere.map((item) => item.id), null)}>
        Unstage these
      </button>
    </div>
  );
}

export function ChooseStep({ items, staged, selection, onClearSelection, onStage, onContinue }: Props) {
  const [shown, setShown] = useState<{ id: string | null; place: number }>({ id: null, place: 0 });
  const [large, setLarge] = useState(false);
  const filters = useFilters({ items, selection, onClearSelection }, () => setShown((current) => ({ ...current, place: 0 })));
  const { matching } = filters;
  const index = useMemo(() => {
    const found = matching.findIndex((item) => item.id === shown.id);
    return found >= 0 ? found : Math.min(shown.place, matching.length - 1);
  }, [matching, shown]);
  const show = (place: number) => setShown({ id: matching[place].id, place });
  const chosen = useMemo(() => stagedItems(items, staged), [items, staged]);
  const viewing = matching.length > 0;

  return (
    <div className={large && viewing ? 'library large' : 'library'} onMouseDown={leaveKeysToTheViewer}>
      <div className="library-body">
        <section className="library-side" aria-label="List">
          <h1>Library</h1>
          <Filters filters={filters} period={selection?.period} />
          <BulkStaging matching={matching} staged={staged} onStage={onStage} />
          {viewing ? (
            <LibraryList items={matching} index={index} staged={staged} onShow={show} onStage={onStage} />
          ) : (
            <p role="status">{items.length ? 'Nothing matches these filters.' : 'This library has no photos or videos.'}</p>
          )}
        </section>
        {viewing && <ItemViewer items={matching} index={index} staged={staged} large={large} onShow={show} onStage={onStage} onLarge={setLarge} />}
      </div>
      <StepBar summary={<ActionTotals items={chosen} staged={staged} />}>
        <button type="button" className="primary-btn" disabled={!chosen.length} onClick={onContinue}>
          Continue
        </button>
      </StepBar>
    </div>
  );
}
