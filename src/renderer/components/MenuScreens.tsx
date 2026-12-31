import { useEffect, useState } from 'react';
import { LAYOUTS, type HistoryEntry, type Layout } from '../../shared/move';
import { itemsAndSize } from './common';

export function History() {
  const [entries, setEntries] = useState<HistoryEntry[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    window.desktopApi?.moveHistory().then(setEntries, (failure: unknown) => setError(String(failure)));
  }, []);
  return (
    <>
      <h1>History</h1>
      {error && <p role="alert">{error}</p>}
      {entries?.length === 0 && <p>Nothing has been moved or deleted yet.</p>}
      {entries?.map((entry) => (
        <section key={entry.id} className="history-entry">
          <h2>
            {entry.kind === 'move' ? 'Move' : 'Deleted without a copy'}, {new Date(entry.at).toLocaleString()}
          </h2>
          {entry.kind === 'move' && <p>Copied and checked: {itemsAndSize(entry.copied)}</p>}
          <p>Removed from Photos: {itemsAndSize(entry.removed)}</p>
          {entry.folder && (
            <p>
              {entry.folder}/iCloud Media Mover{' '}
              <button type="button" className="link-btn" onClick={() => void window.desktopApi?.revealMove(entry.id)}>
                Show in Finder
              </button>
            </p>
          )}
        </section>
      ))}
    </>
  );
}

export function LayoutChoice({ layout, onChange }: { layout: Layout; onChange: (layout: Layout) => void }) {
  return (
    <>
      <h1>Folder layout</h1>
      <fieldset className="layouts">
        <legend>How copies are arranged inside “iCloud Media Mover” on the drive</legend>
        {LAYOUTS.map(({ id, label }) => (
          <label key={id}>
            <input type="radio" name="layout" checked={layout === id} onChange={() => onChange(id)} />
            {label}
          </label>
        ))}
      </fieldset>
      <p>Applies to the next move you start.</p>
    </>
  );
}
