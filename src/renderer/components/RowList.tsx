import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import type { LibraryItem } from '../../shared/libraryMap';

export const ROW_HEIGHT = 46;
const EXTRA_ROWS = 10;
const FEWEST_ROWS = 30;
const ROWS_KEPT_IN_VIEW = 2;

export interface Column {
  name: string;
  className: string;
}

interface Props {
  label: string;
  columns: readonly Column[];
  items: readonly LibraryItem[];
  current?: number;
  visibleRows?: number;
  children: (item: LibraryItem, index: number) => ReactNode;
}

function follow(scroller: HTMLElement, current: number): void {
  const above = (current - ROWS_KEPT_IN_VIEW) * ROW_HEIGHT;
  const below = (current + 1 + ROWS_KEPT_IN_VIEW) * ROW_HEIGHT - scroller.clientHeight;
  if (scroller.scrollTop > above) scroller.scrollTop = Math.max(0, above);
  else if (scroller.scrollTop < below) scroller.scrollTop = below;
}

export function RowList({ label, columns, items, current, visibleRows, children }: Props) {
  const scroller = useRef<HTMLDivElement>(null);
  const [top, setTop] = useState(0);
  const readTop = () => setTop(Math.floor((scroller.current?.scrollTop ?? 0) / ROW_HEIGHT));
  useLayoutEffect(() => {
    if (!scroller.current || current === undefined) return;
    follow(scroller.current, current);
    readTop();
  }, [current, items]);

  const drawn = Math.max(FEWEST_ROWS, Math.ceil(window.screen.height / ROW_HEIGHT)) + EXTRA_ROWS;
  const first = Math.max(0, Math.min(top, items.length - drawn + EXTRA_ROWS) - EXTRA_ROWS);
  const last = Math.min(items.length, first + drawn + EXTRA_ROWS);
  const height = visibleRows && Math.min(visibleRows, items.length) * ROW_HEIGHT;
  return (
    <div ref={scroller} className="row-list" style={{ height }} onScroll={readTop}>
      <table aria-label={label} aria-rowcount={items.length + 1}>
        <colgroup>
          {columns.map(({ name, className }) => (
            <col key={name} className={className} />
          ))}
        </colgroup>
        <thead className="only-read">
          <tr>
            {columns.map(({ name }) => (
              <th key={name}>{name}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {first > 0 && <tr aria-hidden="true" style={{ height: first * ROW_HEIGHT }} />}
          {items.slice(first, last).map((item, offset) => children(item, first + offset))}
          {last < items.length && <tr aria-hidden="true" style={{ height: (items.length - last) * ROW_HEIGHT }} />}
        </tbody>
      </table>
    </div>
  );
}
