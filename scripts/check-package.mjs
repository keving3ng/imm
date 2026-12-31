import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { FuseState, FuseV1Options, getCurrentFuseWire } from '@electron/fuses';
import config from '../electron-builder.config.mjs';

const LAUNCH_TIMEOUT_MS = 30_000;
const SELF_CHECK_ENVIRONMENT = ['HOME', 'ICLOUD_MOVER_NO_PHOTOS', 'LOGNAME', 'PATH', 'TMPDIR', 'USER', '__CF_USER_TEXT_ENCODING'];
const FUSE_NAMES = {
  runAsNode: FuseV1Options.RunAsNode,
  enableCookieEncryption: FuseV1Options.EnableCookieEncryption,
  enableNodeOptionsEnvironmentVariable: FuseV1Options.EnableNodeOptionsEnvironmentVariable,
  enableNodeCliInspectArguments: FuseV1Options.EnableNodeCliInspectArguments,
  enableEmbeddedAsarIntegrityValidation: FuseV1Options.EnableEmbeddedAsarIntegrityValidation,
  onlyLoadAppFromAsar: FuseV1Options.OnlyLoadAppFromAsar,
};
const root = path.resolve(import.meta.dirname, '..');
const run = (command, args) => execFileSync(command, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
const releaseDir = path.join(root, 'release.noindex');
const dmgName = fs.readdirSync(releaseDir).find((name) => name.endsWith('.dmg'));
if (!dmgName) throw new Error('No .dmg in release.noindex/. Run npm run package first.');

const work = fs.mkdtempSync(path.join(os.tmpdir(), 'icloud-mover-package-'));
const mount = path.join(work, 'dmg');
const downloaded = path.join(work, 'Downloaded');
const approved = path.join(work, 'Approved');
fs.mkdirSync(downloaded);
fs.mkdirSync(approved);

function check(label, passed, detail = '') {
  console.log(`${passed ? 'PASS' : 'FAIL'}  ${label}${detail ? `: ${detail}` : ''}`);
  if (!passed) process.exitCode = 1;
}

function copyAppOut(folder) {
  run('hdiutil', ['attach', '-readonly', '-nobrowse', '-mountpoint', mount, path.join(releaseDir, dmgName)]);
  try {
    const appName = fs.readdirSync(mount).find((name) => name.endsWith('.app'));
    run('ditto', [path.join(mount, appName), path.join(folder, appName)]);
    return path.join(folder, appName);
  } finally {
    run('hdiutil', ['detach', mount]);
  }
}

function launch(appPath, args, variables = {}) {
  const binary = path.join(appPath, 'Contents/MacOS', path.basename(appPath, '.app'));
  return spawnSync(binary, args, {
    encoding: 'utf8',
    timeout: LAUNCH_TIMEOUT_MS,
    env: { ...process.env, ...variables },
  });
}

function selfCheck(appPath, variables) {
  const { status, stdout, stderr } = launch(appPath, ['--self-check'], variables);
  const report = stdout.split('\n').find((line) => line.startsWith('{'));
  return { status, stderr, report: report ? JSON.parse(report) : null };
}

function launchAndCheck(appPath) {
  const { status, stderr, report } = selfCheck(appPath, { MADE_UP_VARIABLE: 'x' });
  if (status !== 0 || !report) throw new Error(`Self-check failed (exit ${status}): ${stderr}`);
  const { environmentNames, ...results } = report;
  if (Object.keys(results).length === 0) throw new Error('Self-check reported nothing');
  for (const [name, passed] of Object.entries(results)) check(name, passed === true);
  check('a normal start would accept its settings folder', results.normalSettingsFolderAccepted === true);
  const names = environmentNames.join();
  check('starts with only its own environment variables', names === SELF_CHECK_ENVIRONMENT.join(), names);
}

function checkSigning(appPath) {
  const frameworks = path.join(appPath, 'Contents/Frameworks');
  const nested = fs.readdirSync(frameworks).map((name) => path.join(frameworks, name));
  const helpers = path.join(frameworks, 'Electron Framework.framework/Helpers');
  const executables = fs.readdirSync(helpers).map((name) => path.join(helpers, name));
  for (const code of [appPath, path.join(appPath, 'Contents/Resources/photos-helper'), ...nested, ...executables]) {
    const signature = spawnSync('codesign', ['-dv', code], { encoding: 'utf8' }).stderr;
    check(`hardened runtime on: ${path.basename(code)}`, /flags=.*runtime/.test(signature));
    const entitlements = run('codesign', ['-d', '--entitlements', '-', '--xml', code]);
    check(`no debugger entitlement: ${path.basename(code)}`, !entitlements.includes('get-task-allow'));
  }
}

async function checkFuses(appPath) {
  const wire = await getCurrentFuseWire(appPath);
  for (const [name, wanted] of Object.entries(config.electronFuses)) {
    const state = wire[FUSE_NAMES[name]];
    check(`fuse ${name} is ${wanted ? 'on' : 'off'}`, state === (wanted ? FuseState.ENABLE : FuseState.DISABLE));
  }
}

function opensWithoutWarning(appPath) {
  return spawnSync('spctl', ['--assess', '--type', 'execute', appPath]).status === 0;
}

function findOwnPaths(appPath) {
  const asar = path.join(appPath, 'Contents/Resources/app.asar');
  const contents = fs.readFileSync(asar, 'latin1');
  return [os.homedir()].filter((needle) => contents.includes(needle));
}

try {
  const appPath = copyAppOut(downloaded);
  run('xattr', ['-w', 'com.apple.quarantine', '0083;00000000;Safari;', appPath]);
  check('quarantine mark set', run('xattr', ['-p', 'com.apple.quarantine', appPath]).startsWith('0083'));
  run('codesign', ['--verify', '--deep', '--strict', appPath]);
  check('signature intact', true);
  const programs = [
    path.join('MacOS', path.basename(appPath, '.app')),
    'Resources/photos-helper',
    'Frameworks/Electron Framework.framework/Electron Framework',
  ];
  for (const program of programs) {
    const archs = run('lipo', ['-archs', path.join(appPath, 'Contents', program)]).trim();
    check(`Apple silicon only: ${path.basename(program)}`, archs === 'arm64', archs);
  }
  const ownPaths = findOwnPaths(appPath);
  check('no builder folder inside', ownPaths.length === 0, ownPaths.join());
  checkSigning(appPath);
  await checkFuses(appPath);
  const libraries = run('otool', ['-L', path.join(appPath, 'Contents/MacOS', path.basename(appPath, '.app'))]).trim().split('\n').slice(1);
  check('launcher loads only the system library before cleaning up', libraries.length === 1 && libraries[0].includes('libSystem'));
  const notarized = opensWithoutWarning(appPath);
  console.log(
    notarized
      ? 'INFO  macOS accepts the app as downloaded; launching that copy'
      : 'INFO  macOS blocks the app as downloaded until a person clicks Open Anyway; launching a copy without the download mark',
  );
  const launchable = notarized ? appPath : copyAppOut(approved);
  for (const argument of ['--remote-debugging-port=0', ' --remote-debugging-port=0']) {
    const { status } = launch(launchable, [argument]);
    check(`refuses to start with "${argument}"`, status === 1, `exit ${status}`);
  }
  const precious = path.join(work, 'precious');
  fs.writeFileSync(precious, 'precious');
  const logged = selfCheck(launchable, { ELECTRON_ENABLE_LOGGING: 'file', ELECTRON_LOG_FILE: precious });
  check('starts despite log settings in the environment', logged.status === 0 && logged.report !== null, `exit ${logged.status}`);
  const refused = launch(launchable, ['--enable-logging=file', `--log-file=${precious}`]);
  check('refuses log-file arguments', refused.status === 1, `exit ${refused.status}`);
  check('cannot be told to overwrite a file with its log', fs.readFileSync(precious, 'utf8') === 'precious');
  launchAndCheck(launchable);
} finally {
  fs.rmSync(work, { recursive: true, force: true });
}
