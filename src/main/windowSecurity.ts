import type { BrowserWindow } from 'electron';

export function keepWindowOnAppPage(win: BrowserWindow): void {
  const { webContents } = win;
  webContents.on('will-navigate', (event) => event.preventDefault());
  webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  webContents.session.setPermissionRequestHandler((asking, permission, decide, details) => {
    const fromAppPage = asking === webContents && details.isMainFrame && details.requestingUrl === webContents.getURL();
    decide(permission === 'fullscreen' && fromAppPage);
  });
  webContents.session.setPermissionCheckHandler(() => false);
}
