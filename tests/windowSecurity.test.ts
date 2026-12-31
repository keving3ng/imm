import type { BrowserWindow } from 'electron';
import { expect, it, vi } from 'vitest';
import { keepWindowOnAppPage } from '../src/main/windowSecurity';

const PAGE = 'file:///Applications/imm.app/dist/index.html';

function openWindow() {
  let answer: (asking: unknown, permission: string, decide: (allowed: boolean) => void, details: object) => void = () => undefined;
  const session = { setPermissionRequestHandler: (handler: typeof answer) => (answer = handler), setPermissionCheckHandler: vi.fn() };
  const webContents = { on: vi.fn(), setWindowOpenHandler: vi.fn(), session, getURL: () => PAGE };
  keepWindowOnAppPage({ webContents } as unknown as BrowserWindow);
  return (permission: string, changes: { asking?: unknown; requestingUrl?: string; isMainFrame?: boolean } = {}) => {
    const { asking = webContents, ...details } = changes;
    let allowed: boolean | null = null;
    answer(asking, permission, (decision) => (allowed = decision), { requestingUrl: PAGE, isMainFrame: true, ...details });
    return allowed;
  };
}

it('lets the app page fill the screen and refuses every other request (ICLOUDMOVE-39: full screen did nothing)', () => {
  const ask = openWindow();
  expect(ask('fullscreen')).toBe(true);
  expect(ask('fullscreen', { requestingUrl: 'https://made-up.invalid/' })).toBe(false);
  expect(ask('fullscreen', { isMainFrame: false })).toBe(false);
  expect(ask('fullscreen', { asking: {} })).toBe(false);
  for (const other of ['media', 'geolocation', 'notifications', 'pointerLock', 'openExternal']) expect(ask(other)).toBe(false);
});
