import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { runHelper } from '../src/main/move/drive';
import { runReadonlySqlite } from '../src/main/scanner/sqlite';

let root: string;
const saved = { ...process.env };

const write = async (file: string, text: string, mode = 0o644) => {
  await fs.mkdir(path.dirname(path.join(root, file)), { recursive: true });
  await fs.writeFile(path.join(root, file), text, { mode });
};

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'process-'));
});

afterEach(async () => {
  process.env = { ...saved };
  await fs.rm(root, { recursive: true, force: true });
});

describe('programs the app starts (ICLOUDMOVE-32)', () => {
  it('runs the system sqlite3 and ignores another one on PATH or an sqliterc', async () => {
    await write('bin/sqlite3', '#!/bin/sh\necho \'[{"a":"planted"}]\'\n', 0o755);
    await write('config/sqlite3/sqliterc', '.print planted\n');
    process.env.PATH = `${path.join(root, 'bin')}:${process.env.PATH}`;
    process.env.XDG_CONFIG_HOME = path.join(root, 'config');
    await expect(runReadonlySqlite(':memory:', 'select 1 as a')).resolves.toEqual([{ a: 1 }]);
  });

  it('starts the helper with a small environment', async () => {
    await write('helper', '#!/bin/sh\necho "{\\"result\\":\\"${PLANTED:-none}\\"}"\n', 0o755);
    process.env.PLANTED = 'inherited';
    await expect(runHelper(path.join(root, 'helper'), [])).resolves.toBe('none');
  });

  it('rejects a helper whose output cannot be read (ICLOUDMOVE-37)', async () => {
    await write('helper', '#!/bin/sh\necho hello\n', 0o755);
    await expect(runHelper(path.join(root, 'helper'), [])).rejects.toThrow('sent something imm cannot read');
  });
});
