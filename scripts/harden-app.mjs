import { execFileSync } from 'node:child_process';
import path from 'node:path';

const UNUSED_PERMISSION_TEXTS = [
  'NSAudioCaptureUsageDescription',
  'NSBluetoothAlwaysUsageDescription',
  'NSBluetoothPeripheralUsageDescription',
  'NSCameraUsageDescription',
  'NSMicrophoneUsageDescription',
];

function replaceLauncher(contents, name) {
  execFileSync('/usr/bin/clang', [
    '-Wall', '-Werror', '-Os', '-arch', 'arm64', '-mmacosx-version-min=13.0',
    path.resolve(import.meta.dirname, '../native/launcher.c'),
    '-Wl,-rpath,@executable_path/../Frameworks',
    '-o', path.join(contents, 'MacOS', name),
  ], { stdio: 'inherit' });
}

export default async function hardenApp({ appOutDir, packager }) {
  const name = packager.appInfo.productFilename;
  const contents = path.join(appOutDir, `${name}.app`, 'Contents');
  const infoPlist = path.join(contents, 'Info.plist');
  const present = JSON.parse(execFileSync('plutil', ['-convert', 'json', '-o', '-', infoPlist], { encoding: 'utf8' }));
  for (const key of UNUSED_PERMISSION_TEXTS.filter((name) => name in present)) {
    execFileSync('plutil', ['-remove', key, infoPlist]);
  }
  replaceLauncher(contents, name);
}
