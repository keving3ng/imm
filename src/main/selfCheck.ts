import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { BrowserWindow } from 'electron';

const MADE_UP_PHOTOS = 'IMG_0001.JPG,IMG_0002.JPG,IMG_0003.MP4';
const KEY_WAIT_MS = 500;
const NAVIGATION_WAIT_MS = 500;
const SCREEN_WAIT_MS = 10_000;
const SCREEN_POLL_MS = 50;

export function selfCheckLibrary(): string {
  return path.join(process.resourcesPath, 'self-check-library');
}

export function createSelfCheckSettingsFolder(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'imm-self-check-'));
}

export function selfCheckEnvironment(folder: string): Record<string, string> {
  return { ICLOUD_MOVER_HIDDEN: '1', ICLOUD_MOVER_NO_PHOTOS: '1', ICLOUD_MOVER_PICK_FOLDER: folder };
}

function lookOneAtATime(): string {
  return `(async () => {
    const deadline = Date.now() + ${SCREEN_WAIT_MS};
    const comesTrue = async (condition) => {
      while (!(await condition())) {
        if (Date.now() > deadline) return false;
        await new Promise((resolve) => setTimeout(resolve, ${SCREEN_POLL_MS}));
      }
      return true;
    };
    const press = (key) => ['keydown', 'keyup'].forEach((type) => document.activeElement.dispatchEvent(new KeyboardEvent(type, { key, bubbles: true, cancelable: true })));
    const status = () => document.querySelector('.viewer [role=status]')?.textContent ?? '';
    const staged = async (wanted) => JSON.stringify(await window.desktopApi.loadStaged()) === wanted;
    const libraryListed = await comesTrue(() => status().startsWith('IMG_0001.JPG, 1 of 3'));
    if (!libraryListed) return { libraryListed };
    press('ArrowRight');
    const keysMoveOneAtATime = await comesTrue(() => status().startsWith('IMG_0002.JPG, 2 of 3'));
    const localPictureShown = await comesTrue(() => document.querySelector('.viewer-stage img:not([hidden])')?.naturalWidth > 0);
    press('d');
    const deleteKeyStages = await comesTrue(() => staged('{"BBB":"delete"}'));
    press('s');
    const anotherKeySwitches = await comesTrue(() => staged('{"BBB":"moveDelete"}'));
    press('Enter');
    press('f');
    const fullScreenOpens = await comesTrue(() => document.fullscreenElement?.matches('.viewer'));
    press('ArrowLeft');
    const keysMoveInFullScreen = await comesTrue(() => status().startsWith('IMG_0001.JPG, 1 of 3'));
    press('Escape');
    const escapeLeavesOnlyFullScreen = await comesTrue(() => !document.fullscreenElement && document.querySelector('.library.large'));
    const video = () => document.querySelector('video[aria-label="IMG_0003.MP4"]');
    const videoReadyBeforeReached = await comesTrue(() => video()?.hidden && video().paused && video().readyState === HTMLMediaElement.HAVE_ENOUGH_DATA);
    press('p');
    press('ArrowRight');
    await comesTrue(() => status().startsWith('IMG_0002.JPG, 2 of 3'));
    press('ArrowRight');
    const autoplayStarts = await comesTrue(() => status().startsWith('IMG_0003.MP4, 3 of 3') && !video().hidden && video().currentTime > 0);
    return {
      libraryListed,
      keysMoveOneAtATime,
      localPictureShown,
      deleteKeyStages,
      anotherKeySwitches,
      fullScreenOpens,
      keysMoveInFullScreen,
      escapeLeavesOnlyFullScreen: Boolean(escapeLeavesOnlyFullScreen),
      videoReadyBeforeReached,
      autoplayStarts,
    };
  })()`;
}

async function realKeyMoves(win: BrowserWindow): Promise<boolean> {
  win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Left' });
  win.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Left' });
  await new Promise((resolve) => setTimeout(resolve, KEY_WAIT_MS));
  const status: unknown = await win.webContents.executeJavaScript("document.querySelector('.viewer [role=status]').textContent");
  return String(status).startsWith('IMG_0002.JPG, 2 of 3');
}

function describePage(): string {
  return `(async () => {
    const { items } = await window.desktopApi.readLibraryMap();
    const drive = await window.desktopApi.chooseDrive();
    let madeUpCodeRan = false;
    try { madeUpCodeRan = new Function('return true')(); } catch { madeUpCodeRan = false; }
    const popupRefused = window.open('about:blank') === null;
    const location = await navigator.permissions.query({ name: 'geolocation' });
    window.location.href = 'https://made-up.invalid/';
    await new Promise((resolve) => setTimeout(resolve, ${NAVIGATION_WAIT_MS}));
    return {
      drawn: getComputedStyle(document.querySelector('.app-shell')).display !== 'block',
      madeUpLibraryScanned: items.map(({ name }) => name).sort().join() === '${MADE_UP_PHOTOS}',
      helperRefusedThisMacAsDrive: Boolean(drive.problem) && drive.freeBytes > 0,
      nodeUnreachable: typeof window.require === 'undefined',
      madeUpCodeRefused: !madeUpCodeRan,
      popupRefused,
      permissionRefused: location.state === 'denied',
      stayedOnPage: window.location.protocol === 'file:',
    };
  })()`;
}

export async function runSelfCheck(win: BrowserWindow, normalSettingsFolderAccepted: boolean): Promise<string> {
  await new Promise<void>((resolve) => {
    if (win.webContents.isLoading()) win.webContents.once('did-finish-load', () => resolve());
    else resolve();
  });
  const viewer: unknown = await win.webContents.executeJavaScript(lookOneAtATime(), true);
  const realKeyMovesOne = await realKeyMoves(win);
  const seen: unknown = await win.webContents.executeJavaScript(describePage());
  return JSON.stringify({ ...(viewer as Record<string, boolean>), realKeyMovesOne, ...(seen as Record<string, boolean>), normalSettingsFolderAccepted, environmentNames: Object.keys(process.env).sort() });
}
