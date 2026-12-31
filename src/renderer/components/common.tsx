import { useEffect, useRef, type ReactNode } from 'react';
import { tally } from '../../shared/browse';
import type { LibraryItem } from '../../shared/libraryMap';
import { ACTIONS, type Note, type Staged, type Totals } from '../../shared/move';
import { formatSize } from '../formatSize';

export function itemsAndSize({ count, bytes }: Totals, unknown = 0): string {
  const size = unknown ? `at least ${formatSize(bytes)}` : formatSize(bytes);
  return `${count.toLocaleString()} ${count === 1 ? 'item' : 'items'}, ${size}`;
}

export function ActionTotals({ items, staged }: { items: readonly LibraryItem[]; staged: Staged }) {
  if (!items.length) return <span aria-label="Staged">Nothing staged</span>;
  return (
    <span aria-label="Staged" className="action-totals">
      {ACTIONS.map(({ id, label }) => {
        const total = tally(items.filter((item) => staged[item.id] === id));
        return total.count > 0 && <span key={id} className={`action-tag ${id}`}>{`${label}: ${itemsAndSize(total, total.unknown)}`}</span>;
      })}
    </span>
  );
}

export function StepBar({ summary, children }: { summary: ReactNode; children: ReactNode }) {
  return (
    <div className="step-bar">
      <div className="step-summary">{summary}</div>
      <div className="step-actions">{children}</div>
    </div>
  );
}

export function Confirm({
  title,
  confirmLabel,
  onConfirm,
  onCancel,
  children,
}: {
  title: string;
  confirmLabel: string;
  onConfirm: () => void;
  onCancel: () => void;
  children: ReactNode;
}) {
  const cancel = useRef<HTMLButtonElement>(null);
  useEffect(() => cancel.current?.focus(), []);
  return (
    <div className="confirm-veil" onKeyDown={(event) => event.key === 'Escape' && onCancel()}>
      <div className="confirm" role="alertdialog" aria-modal="true" aria-label={title}>
        <h2>{title}</h2>
        {children}
        <div className="step-actions">
          <button ref={cancel} type="button" className="icon-btn" onClick={onCancel}>
            Cancel
          </button>
          <button type="button" className="primary-btn" onClick={onConfirm}>
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}

const NOTES_SHOWN = 100;

export function Notes({ title, notes }: { title: string; notes: Note[] }) {
  if (!notes.length) return null;
  return (
    <section aria-label={title}>
      <h2>
        {title} ({notes.length.toLocaleString()})
      </h2>
      <ul className="notes">
        {notes.slice(0, NOTES_SHOWN).map((note, index) => (
          <li key={index}>
            {note.name}: {note.reason}
          </li>
        ))}
      </ul>
      {notes.length > NOTES_SHOWN && <p>and {(notes.length - NOTES_SHOWN).toLocaleString()} more.</p>}
    </section>
  );
}
