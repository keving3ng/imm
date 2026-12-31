import type { LibraryMap } from './libraryMap';
import type { DriveCheck, HistoryEntry, Layout, MoveState, Review, Staged } from './move';

export type ThemeMode = 'dark' | 'light';

export const IPC_CHANNELS = {
  LIBRARY_MAP: 'library:map',
  MARKS_LOAD: 'marks:load',
  MARKS_SAVE: 'marks:save',
  MOVE_STATE: 'move:state',
  MOVE_UPDATE: 'move:update',
  MOVE_CHOOSE_DRIVE: 'move:choose-drive',
  MOVE_REVIEW: 'move:review',
  MOVE_START: 'move:start',
  MOVE_RUN: 'move:run',
  MOVE_PAUSE: 'move:pause',
  MOVE_REMOVE: 'move:remove',
  MOVE_KEEP: 'move:keep',
  MOVE_FINISH: 'move:finish',
  MOVE_HISTORY: 'move:history',
  MOVE_REVEAL: 'move:reveal',
} as const;

export interface DesktopApi {
  readLibraryMap: () => Promise<LibraryMap>;
  loadStaged: () => Promise<Staged>;
  saveStaged: (staged: Staged) => Promise<void>;
  moveState: () => Promise<MoveState>;
  onMoveUpdate: (listener: (state: MoveState) => void) => () => void;
  chooseDrive: () => Promise<DriveCheck | null>;
  reviewMove: (staged: Staged, layout: Layout) => Promise<Review>;
  startMove: (reviewId: string, confirmedDeletion: boolean) => Promise<void>;
  runMove: () => Promise<void>;
  pauseMove: () => Promise<void>;
  removeFromPhotos: (ids: string[]) => Promise<string[]>;
  keepInPhotos: () => Promise<void>;
  finishMove: () => Promise<string[]>;
  moveHistory: () => Promise<HistoryEntry[]>;
  revealMove: (id: string) => Promise<void>;
}
