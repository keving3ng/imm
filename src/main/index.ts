import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { app, BrowserWindow, dialog, ipcMain, powerSaveBlocker, protocol, shell } from 'electron';
import type { MoveState } from '../shared/move';
import { IPC_CHANNELS } from '../shared/shell';
import { assertTestedMacos, readPhotosLibrary } from './libraryAccess';
import { MarkStore } from './marks';
import { createMoveHandlers } from './move/handlers';
import { isTestEnvironment } from './move/photos';
import { findPreviewFile, serveFile } from './preview';
import { openSettingsFolder, settingsFolderAccepted } from './safeFiles';
import { readLibraryMap } from './scanner/libraryMap';
import { createSelfCheckSettingsFolder, runSelfCheck, selfCheckEnvironment, selfCheckLibrary } from './selfCheck';
import { keepWindowOnAppPage } from './windowSecurity';

const TITLEBAR_HEIGHT = 44;
const PREVIEW_SCHEME = 'preview';
const isPackaged = app.isPackaged || __dirname.split(path.sep).includes('app.asar');
const isSelfCheck = process.argv.includes('--self-check');
const defaultSettingsFolder = path.join(app.getPath('appData'), app.getName());
if (isSelfCheck) {
  process.env.ICLOUD_MOVER_NO_PHOTOS = '1';
  app.setPath('userData', createSelfCheckSettingsFolder());
  app.setActivationPolicy('accessory');
}
const environment = chooseEnvironment();
const LIBRARY_PATH = isSelfCheck ? selfCheckLibrary() : path.join(os.homedir(), 'Pictures/Photos Library.photoslibrary');
const isHidden = isSelfCheck || environment.ICLOUD_MOVER_HIDDEN === '1';
let mainWindow: BrowserWindow | null = null;
let wakeLock: number | null = null;
let attention: number | null = null;

function chooseEnvironment(): Record<string, string | undefined> {
  if (isSelfCheck) return selfCheckEnvironment(app.getPath('userData'));
  return isPackaged ? {} : process.env;
}

function createMainWindow(): BrowserWindow {
  const win = new BrowserWindow({
    width: 1120,
    height: 740,
    minWidth: 760,
    minHeight: 520,
    title: 'imm',
    show: !isHidden,
    titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'hidden',
    titleBarOverlay: process.platform === 'darwin' ? { height: TITLEBAR_HEIGHT } : false,
    webPreferences: {
      preload: path.join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      disableHtmlFullscreenWindowResize: isHidden,
    },
  });
  keepWindowOnAppPage(win);

  const devUrl = isPackaged ? null : process.env.VITE_DEV_SERVER_URL;
  if (devUrl) {
    void win.loadURL(devUrl);
  } else {
    void win.loadFile(path.join(__dirname, '../../dist/index.html'));
  }

  win.on('closed', () => {
    mainWindow = null;
  });

  return win;
}

function keepAwake(state: MoveState): void {
  if (state.running && wakeLock === null) {
    wakeLock = powerSaveBlocker.start('prevent-app-suspension');
  } else if (!state.running && wakeLock !== null) {
    powerSaveBlocker.stop(wakeLock);
    wakeLock = null;
  }
}

function askForAttention(state: MoveState): void {
  if (state.running === 'confirming' && !isHidden) {
    attention ??= app.dock?.bounce('critical') ?? null;
  } else if (attention !== null) {
    app.dock?.cancelBounce(attention);
    attention = null;
  }
}

function helperPath(): string {
  return isPackaged ? path.join(process.resourcesPath, 'photos-helper') : path.join(__dirname, '../../dist-helper/photos-helper');
}

async function pickFolder(): Promise<string | null> {
  if (isTestEnvironment(environment)) return environment.ICLOUD_MOVER_PICK_FOLDER ?? null;
  const result = await dialog.showOpenDialog({ properties: ['openDirectory', 'createDirectory'] });
  return result.canceled ? null : (result.filePaths[0] ?? null);
}

function installedSettingsPath(): string {
  return path.join(fs.realpathSync(os.homedir()), 'Library/Application Support/imm');
}

function requiredSettingsPath(): string | null {
  return isPackaged && !isSelfCheck ? installedSettingsPath() : null;
}

function settingsFolderOrExit(): string | null {
  try {
    return openSettingsFolder(app.getPath('userData'), requiredSettingsPath());
  } catch (error) {
    if (isHidden) process.stderr.write(`${String(error)}\n`);
    else dialog.showErrorBox('imm cannot open its settings', String(error));
    app.exit(1);
    return null;
  }
}

function registerIpcHandlers(dataFolder: string): void {
  const marks = new MarkStore(dataFolder);
  const move = createMoveHandlers({
    dataFolder,
    helperPath: helperPath(),
    homeFolder: os.homedir(),
    libraryPath: LIBRARY_PATH,
    readLibrary: () => readPhotosLibrary(process.getSystemVersion(), () => readLibraryMap(LIBRARY_PATH)),
    assertTestedMacos: () => assertTestedMacos(process.getSystemVersion()),
    env: environment,
    pickFolder,
    reveal: (folder) => shell.showItemInFolder(folder),
    staged: () => marks.load(),
    onChange: (state) => {
      keepAwake(state);
      askForAttention(state);
      mainWindow?.webContents.send(IPC_CHANNELS.MOVE_UPDATE, state);
    },
  });

  ipcMain.handle(IPC_CHANNELS.MARKS_LOAD, () => marks.load());
  ipcMain.handle(IPC_CHANNELS.MARKS_SAVE, (_event, next: unknown) => marks.save(next));
  ipcMain.handle(IPC_CHANNELS.LIBRARY_MAP, () => move.readLibrary());
  ipcMain.handle(IPC_CHANNELS.MOVE_STATE, () => move.state());
  ipcMain.handle(IPC_CHANNELS.MOVE_CHOOSE_DRIVE, () => move.chooseDrive());
  ipcMain.handle(IPC_CHANNELS.MOVE_REVIEW, (_event, staged: unknown, layout: unknown) => move.review(staged, layout));
  ipcMain.handle(IPC_CHANNELS.MOVE_START, (_event, reviewId: unknown, confirmed: unknown) => move.start(reviewId, confirmed));
  ipcMain.handle(IPC_CHANNELS.MOVE_RUN, () => move.run());
  ipcMain.handle(IPC_CHANNELS.MOVE_PAUSE, () => move.pause());
  ipcMain.handle(IPC_CHANNELS.MOVE_REMOVE, (_event, ids: unknown) => move.remove(ids));
  ipcMain.handle(IPC_CHANNELS.MOVE_KEEP, () => move.keep());
  ipcMain.handle(IPC_CHANNELS.MOVE_FINISH, () => move.finish());
  ipcMain.handle(IPC_CHANNELS.MOVE_HISTORY, () => move.history());
  ipcMain.handle(IPC_CHANNELS.MOVE_REVEAL, (_event, id: unknown) => move.reveal(id));

  protocol.handle(PREVIEW_SCHEME, async (request) => {
    const { hostname, pathname } = new URL(request.url);
    const part = hostname === 'video' ? 'video' : 'still';
    const file = await findPreviewFile(LIBRARY_PATH, pathname.slice(1), part);
    return file ? serveFile(file, request.headers.get('range')) : new Response(null, { status: 404 });
  });
}

protocol.registerSchemesAsPrivileged([
  { scheme: PREVIEW_SCHEME, privileges: { standard: true, secure: true, stream: true, supportFetchAPI: true } },
]);

const dataFolder = settingsFolderOrExit();
if (dataFolder !== null && app.requestSingleInstanceLock()) {
  app.on('second-instance', () => {
    if (!mainWindow) mainWindow = createMainWindow();
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  });
  void app.whenReady().then(() => {
    app.setAboutPanelOptions({ applicationName: 'imm', credits: 'iCloud Media Mover' });
    if (isHidden) app.dock?.hide();
    registerIpcHandlers(dataFolder);
    mainWindow = createMainWindow();
    if (isSelfCheck) {
      runSelfCheck(mainWindow, settingsFolderAccepted(defaultSettingsFolder, installedSettingsPath())).then(
        (seen) => process.stdout.write(`${seen}\n`, () => app.exit(0)),
        (error: unknown) => process.stderr.write(`${String(error)}\n`, () => app.exit(1)),
      );
      return;
    }

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) mainWindow = createMainWindow();
    });
  });
} else {
  app.quit();
}

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
