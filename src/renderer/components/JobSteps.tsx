import { useState } from 'react';
import type { JobItem, JobView, MoveState } from '../../shared/move';
import { sizeText } from '../formatSize';
import { Confirm, itemsAndSize, Notes, StepBar } from './common';

const STATUS: Record<JobItem['status'], string> = {
  pending: 'Waiting',
  copied: 'Copied and checked',
  failed: 'Not copied',
  removed: 'Removed from Photos',
  gone: 'Already gone from Photos',
};
const ACTION_NAMES = { move: 'Move', moveDelete: 'Move & delete', delete: 'Delete' } as const;

interface Actions {
  onRun: () => void;
  onPause: () => void;
  onRemove: (ids: string[]) => void;
  onKeep: () => void;
  onStop: () => void;
}

interface Props extends Actions {
  state: MoveState;
  job: JobView;
}

function statusText(item: JobItem): string {
  return item.action === 'delete' && item.status === 'pending' && item.reason ? 'Kept' : STATUS[item.status];
}

function ItemTable({ items }: { items: JobItem[] }) {
  return (
    <table className="map-table job-table">
      <thead>
        <tr>
          <th>Name</th>
          <th>Action</th>
          <th>Status</th>
          <th>Size</th>
        </tr>
      </thead>
      <tbody>
        {items.map((item) => (
          <tr key={item.id}>
            <td>{item.name}</td>
            <td>{ACTION_NAMES[item.action ?? 'moveDelete']}</td>
            <td className={item.status === 'failed' || item.reason ? 'problem' : undefined}>
              {statusText(item)}
              {item.reason && <small>{item.reason}</small>}
            </td>
            <td>{sizeText(item.bytes, item.sizeUnknown)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function StopRun({ onStop }: { onStop: () => void }) {
  const [asking, setAsking] = useState(false);
  return (
    <>
      <button type="button" className="link-btn" onClick={() => setAsking(true)}>
        Stop this run…
      </button>
      {asking && (
        <Confirm title="Stop this run?" confirmLabel="Stop the run" onCancel={() => setAsking(false)} onConfirm={onStop}>
          <p>Files already copied stay on the drive. Nothing more is removed from Photos.</p>
        </Confirm>
      )}
    </>
  );
}

function batchState(job: JobView) {
  const open = job.items.filter((item) => !item.reason);
  return {
    copying: open.filter((item) => item.status === 'pending' && item.action !== 'delete'),
    awaiting: open.filter((item) => item.status === 'copied' && item.action !== 'move'),
    deleting: open.filter((item) => item.status === 'pending' && item.action === 'delete'),
    done: job.items.filter((item) => item.status !== 'pending' || item.reason).length,
  };
}

function ProgressButtons({ state, job, onRun, onPause, onRemove, onKeep, onStop }: Props) {
  if (state.running !== null) {
    return (
      <button type="button" className="primary-btn" disabled={state.running === 'pausing' || state.running === 'confirming'} onClick={onPause}>
        Pause
      </button>
    );
  }
  const { copying, awaiting, deleting, done } = batchState(job);
  const removeByHand = job.askBeforeRemoving && !copying.length && awaiting.length > 0;
  const canKeep = !copying.length && awaiting.length + deleting.length > 0;
  const started = done > 0 || state.stopReason !== null;
  return (
    <>
      <StopRun onStop={onStop} />
      {canKeep && (
        <button type="button" className="icon-btn" onClick={onKeep}>
          {deleting.length ? 'Do not delete these' : 'Keep them in Photos'}
        </button>
      )}
      {removeByHand ? (
        <button type="button" className="primary-btn" onClick={() => onRemove(awaiting.map((item) => item.id))}>
          Remove {awaiting.length.toLocaleString()} from Photos
        </button>
      ) : (
        <button type="button" className="primary-btn" onClick={onRun}>
          {started ? 'Resume' : 'Start'}
        </button>
      )}
    </>
  );
}

export function ProgressStep(props: Props) {
  const { state, job } = props;
  const { done } = batchState(job);
  return (
    <>
      <h1>Progress</h1>
      <p>
        Chunk {job.batch} of {job.batches}:{' '}
        {job.stage === 'delete'
          ? 'delete without a copy.'
          : `copy to “${job.volumeName}” and check. Each file is read back and compared before it counts as copied.`}
      </p>
      {state.stopReason && <p role="alert">{state.stopReason}</p>}
      {state.running === 'confirming' && (
        <p role="alert">Waiting for you: macOS is asking whether to remove these from Photos. Answer that box to carry on.</p>
      )}
      <progress aria-label="Chunk progress" max={job.items.length} value={done + (state.current?.progress ?? 0)} />
      <p role="status">
        {done} of {job.items.length} done
        {state.current && `. Now: ${state.current.name}`}
        {state.running === 'checking' && '. Checking earlier copies on the drive again…'}
        {state.running === 'removing' && '. Checking before removing from Photos…'}
        {state.running === 'pausing' && '. Pausing after this item…'}
      </p>
      <ItemTable items={job.items} />
      <StepBar summary={`Copied: ${itemsAndSize(job.copied)}. Removed from Photos: ${itemsAndSize(job.removed)}.`}>
        <ProgressButtons {...props} />
      </StepBar>
    </>
  );
}

interface DoneProps {
  job: JobView;
  onAgain: () => void;
  onReviewLeft: () => void;
  onReveal: () => void;
}

export function DoneStep({ job, onAgain, onReviewLeft, onReveal }: DoneProps) {
  const left = job.items.length + job.skipped.length;
  return (
    <>
      <h1>Done</h1>
      <dl className="facts">
        {job.folder && (
          <>
            <dt>Moved: copied to the drive and checked</dt>
            <dd>{itemsAndSize(job.copied)}</dd>
          </>
        )}
        <dt>Removed from Photos</dt>
        <dd>{itemsAndSize(job.removed)}</dd>
        <dt>Actually freed in iCloud</dt>
        <dd>
          {job.removed.count
            ? `Nothing yet. Up to ${itemsAndSize(job.removed)} once you empty Recently Deleted in Photos, or after about 30 days.`
            : 'Nothing'}
        </dd>
        {job.folder && (
          <>
            <dt>Where the copies are</dt>
            <dd>
              {job.folder}/iCloud Media Mover{' '}
              <button type="button" className="link-btn" onClick={onReveal}>
                Show in Finder
              </button>
            </dd>
          </>
        )}
      </dl>
      {job.items.length > 0 && (
        <>
          <h2>Failed or kept ({job.items.length.toLocaleString()})</h2>
          <ItemTable items={job.items} />
        </>
      )}
      <Notes title="Skipped" notes={job.skipped} />
      <StepBar summary="">
        {left > 0 && (
          <button type="button" className="icon-btn" onClick={onReviewLeft}>
            Try the rest again
          </button>
        )}
        <button type="button" className="primary-btn" onClick={onAgain}>
          Start again
        </button>
      </StepBar>
    </>
  );
}
