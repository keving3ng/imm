import { useMemo, useState } from 'react';
import { browseItems, DATE_RANGES, type DateRangeId } from '../../shared/browse';
import type { LibraryItem, MediaKind } from '../../shared/libraryMap';
import { ACTIONS, type Action, type DriveCheck, type Layout, type Staged } from '../../shared/move';
import { lacksDrive, stagedItems } from '../stagedItems';
import { ActionGroups, useListedItems } from './ActionGroups';
import { KINDS } from './ChooseStep';
import { ActionTotals, StepBar } from './common';
import { DriveChoice } from './DriveChoice';

interface Props {
  items: LibraryItem[];
  staged: Staged;
  drive: DriveCheck | null;
  layout: Layout;
  onSet: (ids: string[], action: Action | null) => void;
  onChooseDrive: () => void;
  onChangeLayout: () => void;
  onBack: () => void;
  onReview: () => void;
}

function useGroup(items: LibraryItem[]) {
  const [kind, setKind] = useState<MediaKind | ''>('');
  const [range, setRange] = useState<DateRangeId>('all');
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const [today] = useState(() => new Date());
  const shown = useMemo(
    () => browseItems(items, { kinds: new Set(kind ? [kind] : []), range, takenBefore: '' }, today),
    [items, kind, range, today],
  );
  const shownIds = useMemo(() => new Set(shown.map((item) => item.id)), [shown]);
  const selected = useMemo(() => shown.filter((item) => picked.has(item.id)), [shown, picked]);
  const toggle = (id: string) => {
    const next = new Set(picked);
    if (!next.delete(id)) next.add(id);
    setPicked(next);
  };
  return { kind, setKind, range, setRange, shown, shownIds, selected, picked, toggle, clear: () => setPicked(new Set()) };
}

export function ActionStep(props: Props) {
  const { items, staged, drive, onSet, onBack, onReview } = props;
  const listed = useListedItems(items, staged);
  const listedItems = useMemo(() => listed.map(({ item }) => item), [listed]);
  const group = useGroup(listedItems);
  const stagedShown = group.shown.filter((item) => staged[item.id]);
  const target = group.selected.length ? group.selected : stagedShown;
  const targetName = group.selected.length ? `the ${target.length.toLocaleString()} selected` : `all ${target.length.toLocaleString()} staged here`;
  const apply = (action: Action | null) => {
    onSet(target.map((item) => item.id), action);
    group.clear();
  };
  const chosen = stagedItems(items, staged);
  const ready = chosen.length > 0 && !lacksDrive(chosen, staged, drive);

  return (
    <>
      <h1>Action</h1>
      <DriveChoice {...props} />
      <h2>Change many at once</h2>
      <div className="browse-dates">
        <label>
          Kind
          <select value={group.kind} onChange={(event) => group.setKind(event.target.value as MediaKind | '')}>
            <option value="">Every kind</option>
            {KINDS.map((kind) => (
              <option key={kind} value={kind}>
                {kind}
              </option>
            ))}
          </select>
        </label>
        <label>
          Taken
          <select value={group.range} onChange={(event) => group.setRange(event.target.value as DateRangeId)}>
            {DATE_RANGES.map(({ id, label }) => (
              <option key={id} value={id}>
                {label}
              </option>
            ))}
          </select>
        </label>
      </div>
      <div className="list-head" role="group" aria-label="Set a group">
        <span>Set {targetName} to:</span>
        {ACTIONS.map((action) => (
          <button key={action.id} type="button" className="icon-btn" disabled={!target.length} onClick={() => apply(action.id)}>
            {action.label}
          </button>
        ))}
        <button type="button" className="link-btn" disabled={!target.length} onClick={() => apply(null)}>
          Unstage
        </button>
      </div>
      <ActionGroups items={items} staged={staged} isShown={(item) => group.shownIds.has(item.id)} picked={group.picked} onPick={group.toggle} onSet={onSet} />
      <StepBar summary={<ActionTotals items={chosen} staged={staged} />}>
        <button type="button" className="icon-btn" onClick={onBack}>
          Back
        </button>
        <button type="button" className="primary-btn" disabled={!ready} onClick={onReview}>
          Review
        </button>
      </StepBar>
    </>
  );
}
