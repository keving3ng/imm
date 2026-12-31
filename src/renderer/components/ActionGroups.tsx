import { useMemo, useState } from 'react';
import { tally } from '../../shared/browse';
import type { LibraryItem } from '../../shared/libraryMap';
import { ACTIONS, type Action, type Staged } from '../../shared/move';
import { sizeText } from '../formatSize';
import { itemsAndSize } from './common';
import { RowList, type Column } from './RowList';

const ROWS_SHOWN = 7;
const COLUMNS: readonly Column[] = [
  { name: 'Item', className: 'row-name' },
  { name: 'Size', className: 'row-size' },
  { name: 'Change', className: 'row-change' },
  { name: 'Action', className: 'row-action' },
];
const PICK_COLUMN: Column = { name: 'Select', className: 'row-check' };
const NOT_STAGED = 'Not staged';

interface Props {
  items: readonly LibraryItem[];
  staged: Staged;
  disabled?: boolean;
  isShown?: (item: LibraryItem) => boolean;
  picked?: ReadonlySet<string>;
  onPick?: (id: string) => void;
  onSet: (ids: string[], action: Action | null) => void;
}

export function actionLabel(action: Action | undefined): string {
  return ACTIONS.find(({ id }) => id === action)?.label ?? NOT_STAGED;
}

export function useListedItems(items: readonly LibraryItem[], staged: Staged) {
  const [listedUnder] = useState(staged);
  return useMemo(
    () =>
      items
        .filter((item) => item.place === 'library' && (listedUnder[item.id] || staged[item.id]))
        .sort((a, b) => b.cloud - a.cloud)
        .map((item) => ({ item, group: listedUnder[item.id] ?? staged[item.id] })),
    [items, listedUnder, staged],
  );
}

function emptyText(listed: number, count: number): string {
  if (listed) return 'None match these filters.';
  return count ? 'Changed on this screen, so still listed where they were.' : 'None.';
}

export function ActionGroups({ items, staged, disabled, isShown = () => true, picked, onPick, onSet }: Props) {
  const listed = useListedItems(items, staged);
  const row = (item: LibraryItem, group: Action) => {
    const action = staged[item.id];
    return (
      <tr key={item.id}>
        {onPick && (
          <td className="row-check">
            <input type="checkbox" aria-label={`Select ${item.name}`} checked={picked?.has(item.id)} onChange={() => onPick(item.id)} />
          </td>
        )}
        <td className="row-name">
          {item.name}
          <small>
            {item.kind}, {item.day ?? 'no date'}
          </small>
        </td>
        <td className="row-size">{sizeText(item.cloud, item.cloudUnknown)}</td>
        <td className="row-change">
          {action !== group && <span className={`action-tag ${action ?? 'none'}`}>Now: {actionLabel(action)}</span>}
        </td>
        <td className="row-action">
          <select
            aria-label={`Action for ${item.name}`}
            value={action ?? ''}
            disabled={disabled}
            onChange={(event) => onSet([item.id], (event.target.value || null) as Action | null)}
          >
            {ACTIONS.map(({ id, label }) => (
              <option key={id} value={id}>
                {label}
              </option>
            ))}
            <option value="">{NOT_STAGED}</option>
          </select>
        </td>
      </tr>
    );
  };

  return (
    <>
      {ACTIONS.map(({ id, label, explain }) => {
        const members = listed.filter(({ group }) => group === id).map(({ item }) => item);
        const total = tally(listed.filter(({ item }) => staged[item.id] === id).map(({ item }) => item));
        const shown = members.filter(isShown);
        return (
          <section key={id} className={`action-group ${id}`} aria-label={label}>
            <h2>
              {label} <span>{itemsAndSize(total, total.unknown)}</span>
            </h2>
            <p className="map-note">{explain}</p>
            {shown.length > 0 && (
              <RowList label={`Listed under ${label}`} columns={onPick ? [PICK_COLUMN, ...COLUMNS] : COLUMNS} items={shown} visibleRows={ROWS_SHOWN}>
                {(item) => row(item, id)}
              </RowList>
            )}
            {!shown.length && <p className="map-note">{emptyText(members.length, total.count)}</p>}
          </section>
        );
      })}
    </>
  );
}
