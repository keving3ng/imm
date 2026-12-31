import fs from 'node:fs';
import path from 'node:path';

for (const folder of ['dist', 'dist-electron', 'dist-helper', 'dist-self-check', 'release.noindex']) {
  fs.rmSync(path.resolve(import.meta.dirname, '..', folder), { recursive: true, force: true });
}
