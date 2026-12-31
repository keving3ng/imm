import { useState } from 'react';
import type { LibraryItem } from '../../shared/libraryMap';
import { BATCH_ITEMS, type Action, type DriveCheck, type Layout, type Note, type Review, type Staged } from '../../shared/move';
import { formatSize, sizeText } from '../formatSize';
import { lacksDrive, stagedItems } from '../stagedItems';
import { ActionGroups } from './ActionGroups';
import { ActionTotals, itemsAndSize, Notes, StepBar } from './common';
import { DriveChoice } from './DriveChoice';

const CHUNKS_SHOWN = 12;

interface Props {
  items: LibraryItem[];
  staged: Staged;
  review: Review | null;
  problem: string | null;
  starting: boolean;
  drive: DriveCheck | null;
  layout: Layout;
  onSet: (ids: string[], action: Action | null) => void;
  onChooseDrive: () => void;
  onChangeLayout: () => void;
  onCheckAgain: () => void;
  onBack: () => void;
  onStart: (reviewId: string, confirmedDeletion: boolean) => void;
}

function Deletions({ review, confirmed, onConfirm }: { review: Review; confirmed: boolean; onConfirm: (value: boolean) => void }) {
  return (
    <section className="deletions" aria-label="Deleted with no copy">
      <h2>{itemsAndSize(review.totals.delete)} will be deleted with no copy</h2>
      <p>Once Recently Deleted is emptied, these exist nowhere.</p>
      <div className="deletion-list">
        <table className="map-table job-table">
          <tbody>
            {review.deletions.map((item) => (
              <tr key={item.id}>
                <td>{item.name}</td>
                <td>{item.day ?? 'No date'}</td>
                <td>{sizeText(item.bytes, item.sizeUnknown)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <label className="confirm-delete">
        <input type="checkbox" checked={confirmed} onChange={(event) => onConfirm(event.target.checked)} />
        Delete these {review.deletions.length.toLocaleString()} with no copy
      </label>
    </section>
  );
}

function Chunks({ review }: { review: Review }) {
  const rest = review.chunks.length - CHUNKS_SHOWN;
  return (
    <>
      <h2>Order of work</h2>
      <ol>
        {review.chunks.slice(0, CHUNKS_SHOWN).map((chunk, index) => (
          <li key={index}>
            {chunk.kind === 'copy' ? 'Copy and check' : 'Delete without a copy'}: {itemsAndSize(chunk)}
          </li>
        ))}
      </ol>
      {rest > 0 && <p>and {rest.toLocaleString()} more chunks.</p>}
    </>
  );
}

function Facts({ review }: { review: Review }) {
  const { drive, mac, download } = review;
  return (
    <dl className="facts">
      {drive && (
        <>
          <dt>Drive</dt>
          <dd>
            {drive.volumeName}: needs {formatSize(drive.neededBytes)} of {formatSize(drive.freeBytes)} free
          </dd>
          <dt>Folder</dt>
          <dd>{drive.folder}</dd>
        </>
      )}
      {mac && (
        <>
          <dt>Space needed on this Mac</dt>
          <dd>
            {formatSize(mac.neededBytes)} while working, {formatSize(mac.freeBytes)} free
          </dd>
        </>
      )}
      <dt>To download from iCloud</dt>
      <dd>{download.count ? itemsAndSize(download) : 'Nothing'}</dd>
    </dl>
  );
}

function Lists({ kept, skipped }: { kept: Note[]; skipped: Note[] }) {
  return (
    <>
      <Notes title="Copied, but staying in Photos" notes={kept} />
      <Notes title="Skipped: nothing happens to these" notes={skipped} />
    </>
  );
}

function Plan({ review, confirmed, onConfirm }: { review: Review; confirmed: boolean; onConfirm: (value: boolean) => void }) {
  const deleting = review.deletions.length > 0;
  return (
    <>
      {review.problem && <p role="alert">{review.problem}</p>}
      {deleting && <Deletions review={review} confirmed={confirmed} onConfirm={onConfirm} />}
      <Facts review={review} />
      {(deleting || review.totals.moveDelete.count > 0) && (
        <ul className="warnings">
          <li>Removing takes items off every device signed in to this iCloud account.</li>
          <li>They stay in Recently Deleted. iCloud space is only freed once that is emptied.</li>
          <li>For anything moved and removed, the drive holds the only copy. Make a second backup if it matters.</li>
          <li>macOS asks you to confirm before anything is removed, once for each chunk of up to {BATCH_ITEMS} items that removes something. The run waits until you answer.</li>
        </ul>
      )}
      <Lists kept={review.kept} skipped={review.skipped} />
      {review.unknownSizes > 0 && <p className="map-note">{review.unknownSizes} items have no known size, so totals are at least this much.</p>}
      <Chunks review={review} />
    </>
  );
}

export function ReviewStep(props: Props) {
  const { items, staged, review, problem, starting, drive, onSet, onCheckAgain, onBack, onStart } = props;
  const [confirmedReview, setConfirmedReview] = useState<string | null>(null);
  const chosen = stagedItems(items, staged);
  const confirmed = review !== null && confirmedReview === review.id;
  const needsDrive = lacksDrive(chosen, staged, drive);
  const ready = review !== null && !review.problem && (!review.deletions.length || confirmed) && !starting;
  return (
    <>
      <h1>Review</h1>
      <p>Nothing has changed yet. Start does exactly what is listed here and nothing more.</p>
      <ActionGroups items={items} staged={staged} disabled={starting} onSet={onSet} />
      {needsDrive && <DriveChoice {...props} />}
      {problem && !needsDrive && (
        <p role="alert">
          {problem}{' '}
          <button type="button" className="link-btn" onClick={onCheckAgain}>
            Check again
          </button>
        </p>
      )}
      {!chosen.length && <p role="status">Nothing is staged.</p>}
      {chosen.length > 0 && !review && !problem && !needsDrive && <p role="status">Checking…</p>}
      {review && <Plan review={review} confirmed={confirmed} onConfirm={(value) => setConfirmedReview(value ? review.id : null)} />}
      <StepBar
        summary={
          <>
            <ActionTotals items={chosen} staged={staged} />
            {review && review.deletions.length > 0 && !confirmed && <p className="map-note">To start, tick the box under the items deleted with no copy.</p>}
          </>
        }
      >
        <button type="button" className="icon-btn" disabled={starting} onClick={onBack}>
          Back
        </button>
        <button type="button" className="primary-btn" disabled={!ready} onClick={() => review && onStart(review.id, confirmed)}>
          Start
        </button>
      </StepBar>
    </>
  );
}
