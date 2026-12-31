import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { expect, it, onTestFinished } from 'vitest';
import { MarkStore } from '../src/main/marks';
import { findPreviewFile, serveFile } from '../src/main/preview';
import { browseItems, endOfOldest, type DateRangeId } from '../src/shared/browse';
import type { LibraryItem } from '../src/shared/libraryMap';

function taken(day: string): LibraryItem {
  return { id: day, name: day, day, kind: 'Videos', place: 'library', cloud: 1, local: 0, cloudUnknown: false, localUnknown: false };
}

const DAYS = ['2026-12-30', '2026-12-10', '2026-10-15', '2026-08-01', '2026-03-01', '2025-06-01'];

it.each<[DateRangeId, string[]]>([
  ['week', ['2026-12-30']],
  ['month', ['2026-12-30', '2026-12-10']],
  ['quarter', ['2026-12-30', '2026-12-10', '2026-10-15']],
  ['half', ['2026-12-30', '2026-12-10', '2026-10-15', '2026-08-01']],
  ['halfToYear', ['2026-03-01']],
  ['old', ['2025-06-01']],
])('lists only what was taken in the "%s" range', (range, expected) => {
  const filter = { kinds: new Set<never>(), range, takenBefore: '' };
  expect(browseItems(DAYS.map(taken), filter, new Date(2026, 11, 31)).map((item) => item.day)).toEqual(expected);
});

async function temporaryFolder(): Promise<string> {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'icloud-mover-browse-')));
  onTestFinished(() => fs.rm(root, { recursive: true, force: true }));
  return root;
}

it('keeps the staged list across a restart and refuses to treat a damaged file as nothing staged', async () => {
  const folder = await temporaryFolder();
  await new MarkStore(folder).save({ a: 'move', b: 'delete' });
  expect(await new MarkStore(folder).load()).toEqual({ a: 'move', b: 'delete' });
  await fs.writeFile(path.join(folder, 'staged.json'), '{"a":"mov');
  await expect(new MarkStore(folder).load()).rejects.toThrow();
});


it('previews a video only from a local original, with a local thumbnail otherwise', async () => {
  const root = await temporaryFolder();
  const still = path.join(root, 'resources/derivatives/A/ID-1_1_105_c.jpeg');
  await fs.mkdir(path.dirname(still), { recursive: true });
  await fs.writeFile(still, 'jpeg');
  const query = async () => [{ directory: 'A', filename: 'ID-1.mov' }];

  expect(await findPreviewFile(root, 'ID-1', 'video', query)).toBeNull();
  expect(await findPreviewFile(root, 'ID-1', 'still', query)).toBe(still);
  expect(await findPreviewFile(root, "x' OR 1", 'still', query)).toBeNull();

  const original = path.join(root, 'originals/A/ID-1.mov');
  await fs.mkdir(path.dirname(original), { recursive: true });
  await fs.writeFile(original, '0123456789');
  expect(await findPreviewFile(root, 'ID-1', 'video', query)).toBe(original);
  const part = await serveFile(original, 'bytes=2-5');
  expect([part.status, await part.text()]).toEqual([206, '2345']);
});

it('ends the oldest period that long after the earliest item in the library', () => {
  expect(endOfOldest([...DAYS.map(taken), { ...taken('2001-01-01'), place: 'deleted' }], 12)).toBe('2026-06-01');
});
