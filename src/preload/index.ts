import { contextBridge, ipcRenderer } from 'electron';
import type { MoveState } from '../shared/move';
import { IPC_CHANNELS, type DesktopApi } from '../shared/shell';

const desktopApi: DesktopApi = {
  readLibraryMap: () => ipcRenderer.invoke(IPC_CHANNELS.LIBRARY_MAP),
  loadStaged: () => ipcRenderer.invoke(IPC_CHANNELS.MARKS_LOAD),
  saveStaged: (staged) => ipcRenderer.invoke(IPC_CHANNELS.MARKS_SAVE, staged),
  moveState: () => ipcRenderer.invoke(IPC_CHANNELS.MOVE_STATE),
  onMoveUpdate: (listener) => {
    const wrapped = (_event: unknown, state: MoveState) => listener(state);
    ipcRenderer.on(IPC_CHANNELS.MOVE_UPDATE, wrapped);
    return () => {
      ipcRenderer.removeListener(IPC_CHANNELS.MOVE_UPDATE, wrapped);
    };
  },
  chooseDrive: () => ipcRenderer.invoke(IPC_CHANNELS.MOVE_CHOOSE_DRIVE),
  reviewMove: (staged, layout) => ipcRenderer.invoke(IPC_CHANNELS.MOVE_REVIEW, staged, layout),
  startMove: (reviewId, confirmedDeletion) => ipcRenderer.invoke(IPC_CHANNELS.MOVE_START, reviewId, confirmedDeletion),
  runMove: () => ipcRenderer.invoke(IPC_CHANNELS.MOVE_RUN),
  pauseMove: () => ipcRenderer.invoke(IPC_CHANNELS.MOVE_PAUSE),
  removeFromPhotos: (ids) => ipcRenderer.invoke(IPC_CHANNELS.MOVE_REMOVE, ids),
  keepInPhotos: () => ipcRenderer.invoke(IPC_CHANNELS.MOVE_KEEP),
  finishMove: () => ipcRenderer.invoke(IPC_CHANNELS.MOVE_FINISH),
  moveHistory: () => ipcRenderer.invoke(IPC_CHANNELS.MOVE_HISTORY),
  revealMove: (id) => ipcRenderer.invoke(IPC_CHANNELS.MOVE_REVEAL, id),
};

contextBridge.exposeInMainWorld('desktopApi', desktopApi);
