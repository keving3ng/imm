import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { expect, it, onTestFinished } from 'vitest';

const run = promisify(execFile);
const root = path.resolve(__dirname, '..');
const headlessLinux = process.platform === 'linux' ? ['--no-sandbox', '--ozone-platform=headless'] : [];

it('exposes window.desktopApi in a sandboxed window that opens no other page (ICLOUDMOVE-27, ICLOUDMOVE-33)', async () => {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'icloud-mover-launch-'));
  onTestFinished(() => fs.rm(tempDir, { recursive: true, force: true }));
  await run('npm', ['run', 'build:main'], { cwd: root });
  const launcher = path.join(tempDir, 'launch.cjs');
  await fs.writeFile(launcher, `const { app } = require('electron');
app.setPath('userData', ${JSON.stringify(path.join(tempDir, 'profile'))});
app.dock?.hide();
app.on('browser-window-created', (_event, win) => {
  win.hide();
  win.webContents.on('preload-error', (_e, _file, error) => console.log('PRELOAD_ERROR ' + error.message));
  win.webContents.once('did-finish-load', async () => {
    const api = await win.webContents.executeJavaScript('typeof window.desktopApi');
    const popup = await win.webContents.executeJavaScript('window.open("about:blank") === null');
    console.log('DESKTOP_API ' + api + ' SANDBOX ' + win.webContents.getLastWebPreferences().sandbox + ' POPUP_REFUSED ' + popup);
    app.exit(0);
  });
});
require(${JSON.stringify(path.join(root, 'dist-electron/main/index.js'))});`);
  const env = { ...process.env, ICLOUD_MOVER_HIDDEN: '1', VITE_DEV_SERVER_URL: 'data:text/html,<p>app</p>' };
  const { stdout } = await run(createRequire(__filename)('electron'), [...headlessLinux, launcher], { cwd: root, timeout: 90_000, env });
  expect(stdout).toContain('DESKTOP_API object SANDBOX true POPUP_REFUSED true');
}, 180_000);
