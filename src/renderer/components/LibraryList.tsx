import type { LibraryItem } from '../../shared/libraryMap';
import { DEFAULT_ACTION, type Action, type Staged } from '../../shared/move';
import { sizeText } from '../formatSize';
import { actionLabel } from './ActionGroups';
import { RowList, type Column } from './RowList';

const COLUMNS: readonly Column[] = [
  { name: 'Stage', className: 'row-check' },
  { name: 'Item', className: 'row-name' },
  { name: 'Action', className: 'row-change' },
  { name: 'In iCloud', className: 'row-size' },
];

interface Props {
  items: LibraryItem[];
  index: number;
  staged: Staged;
  onShow: (index: number) => void;
  onStage: (ids: string[], action: Action | null) => void;
}

export function LibraryList({ items, index, staged, onShow, onStage }: Props) {
  return (
    <RowList label="Library" columns={COLUMNS} items={items} current={index}>
      {(item, position) => {
        const action = staged[item.id];
        return (
          <tr key={item.id} aria-selected={position === index} aria-rowindex={position + 2} onClick={() => onShow(position)}>
            <td className="row-check">
              <input
                type="checkbox"
                aria-label={`Stage ${item.name}`}
                checked={Boolean(action)}
                onClick={(event) => event.stopPropagation()}
                onChange={(event) => onStage([item.id], event.target.checked ? DEFAULT_ACTION : null)}
              />
            </td>
            <td className="row-name">
              <button type="button" className="browse-name" tabIndex={-1}>
                {item.name}
              </button>
              <small>
                {item.kind}, {item.day ?? 'no date'}
              </small>
            </td>
            <td className="row-change">{action && <span className={`action-tag ${action}`}>{actionLabel(action)}</span>}</td>
            <td className="row-size">{sizeText(item.cloud, item.cloudUnknown)}</td>
          </tr>
        );
      }}
    </RowList>
  );
}
