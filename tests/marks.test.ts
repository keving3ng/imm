import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { expect, it, onTestFinished } from 'vitest';
import { MarkStore } from '../src/main/marks';
import { openSettingsFolder } from '../src/main/safeFiles';

async function temporaryFolder(): Promise<string> {
  const folder = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'marks-')));
  onTestFinished(() => fs.rm(folder, { recursive: true, force: true }));
  return folder;
}

it('carries marks saved by the earlier version over as staged items, without rewriting them', async () => {
  const folder = await temporaryFolder();
  const earlier = JSON.stringify({ A: 'move', B: 'delete' });
  await fs.writeFile(path.join(folder, 'marks.json'), earlier);
  const store = new MarkStore(folder);
  await expect(store.load()).resolves.toEqual({ A: 'moveDelete', B: 'delete' });
  await store.save({ A: 'move' });
  await expect(store.load()).resolves.toEqual({ A: 'move' });
  await expect(fs.readFile(path.join(folder, 'marks.json'), 'utf8')).resolves.toBe(earlier);
});

it('saves without writing through a link planted where a temporary or saved file goes (ICLOUDMOVE-37)', async () => {
  const folder = await temporaryFolder();
  const precious = path.join(folder, 'precious');
  await fs.writeFile(precious, 'precious');
  await fs.symlink(precious, path.join(folder, 'staged.json.tmp'));
  await fs.symlink(precious, path.join(folder, 'staged.json'));
  await new MarkStore(folder).save({ A: 'move' });
  await expect(fs.readFile(precious, 'utf8')).resolves.toBe('precious');
  await expect(new MarkStore(folder).load()).resolves.toEqual({ A: 'move' });
});

it('refuses a settings folder that is a link or is not where it belongs (ICLOUDMOVE-37)', async () => {
  const root = await temporaryFolder();
  const real = path.join(root, 'imm');
  await fs.symlink(await temporaryFolder(), path.join(root, 'linked'));
  expect(openSettingsFolder(real, real)).toBe(real);
  expect(() => openSettingsFolder(path.join(root, 'linked'), null)).toThrow(/will not use/);
  expect(() => openSettingsFolder(real, path.join(root, 'elsewhere'))).toThrow(/will not use/);
});

it('leaves no temporary file behind when a save fails (ICLOUDMOVE-37)', async () => {
  const folder = await temporaryFolder();
  await fs.mkdir(path.join(folder, 'staged.json'));
  await expect(new MarkStore(folder).save({ A: 'move' })).rejects.toThrow();
  await expect(fs.readdir(folder)).resolves.toEqual(['staged.json']);
});
