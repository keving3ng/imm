import { execFileSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';

const OUTPUT = 'dist-helper/photos-helper';

if (process.platform === 'darwin') {
  mkdirSync('dist-helper', { recursive: true });
  execFileSync(
    'swiftc',
    ['-O', '-target', 'arm64-apple-macosx12.0', 'native/photos-helper.swift', '-o', OUTPUT, '-Xlinker', '-sectcreate', '-Xlinker', '__TEXT', '-Xlinker', '__info_plist', '-Xlinker', 'native/Info.plist'],
    { stdio: 'inherit' },
  );
  execFileSync('codesign', ['--force', '--sign', '-', OUTPUT], { stdio: 'inherit' });
}
