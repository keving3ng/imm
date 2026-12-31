import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { expect, it, onTestFinished, vi } from 'vitest';
import { readLibraryMap } from '../src/main/scanner/libraryMap';
import { buildTree, CHILD_LIMIT, visibleChildren, type LibraryItem } from '../src/shared/libraryMap';

const { DatabaseSync } = process.getBuiltinModule('node:sqlite');

async function makeLibrary(sql: string): Promise<string> {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'icloud-mover-map-'));
  onTestFinished(() => fs.rm(root, { recursive: true, force: true }));
  await fs.mkdir(path.join(root, 'database'));
  const db = new DatabaseSync(path.join(root, 'database/Photos.sqlite'));
  db.exec(`PRAGMA synchronous = OFF; BEGIN;
    CREATE TABLE ZASSET (Z_PK INTEGER PRIMARY KEY, ZFILENAME, ZDATECREATED, ZKIND, ZKINDSUBTYPE DEFAULT 0, ZAVALANCHEUUID, ZHIDDEN DEFAULT 0, ZTRASHEDSTATE DEFAULT 0, ZBUNDLESCOPE DEFAULT 0, ZADJUSTMENTSSTATE DEFAULT 0);
    CREATE TABLE ZADDITIONALASSETATTRIBUTES (ZASSET, ZORIGINALFILENAME, ZORIGINALFILESIZE, ZTIMEZONEOFFSET);
    CREATE TABLE ZINTERNALRESOURCE (ZASSET, ZRESOURCETYPE, ZDATASTORESUBTYPE, ZLOCALAVAILABILITY, ZDATALENGTH);
    ${sql}; COMMIT;`);
  db.close();
  return root;
}

it('adds up originals, Live Photo videos, RAW files and edits, and leaves out previews and shared items', async () => {
  const library = await makeLibrary(`
    INSERT INTO ZASSET (Z_PK, ZFILENAME, ZKIND, ZKINDSUBTYPE, ZADJUSTMENTSSTATE, ZBUNDLESCOPE) VALUES
      (1, 'live.heic', 0, 2, 2, 0), (2, 'raw.jpg', 0, 0, 0, 0), (3, 'shared.jpg', 0, 0, 0, 2), (4, 'gone.mov', 1, 0, 0, 0);
    INSERT INTO ZINTERNALRESOURCE VALUES
      (1, 0, 1, 1, 100), (1, 3, 18, -1, 200), (1, 0, 2, 1, 40), (1, 0, 3, 1, 7),
      (2, 0, 1, -1, 1000), (2, 0, 17, 1, 5000), (3, 0, 1, 1, 999999)`);

  const map = await readLibraryMap(library);

  expect(map.items).toMatchObject([
    { name: 'live.heic', kind: 'Live Photos', cloud: 340, local: 140, cloudUnknown: false, localUnknown: false },
    { name: 'raw.jpg', kind: 'RAW', cloud: 6000, local: 5000, cloudUnknown: false },
    { name: 'gone.mov', kind: 'Videos', cloud: 0, local: 0, cloudUnknown: true, localUnknown: true },
  ]);
  expect(map).toMatchObject({ previewBytesOnMac: 7, sharedExcluded: 1 });
});

it('reads the library without changing it or asking Photos to download anything', async () => {
  const library = await makeLibrary(`
    INSERT INTO ZASSET (Z_PK, ZFILENAME, ZKIND) VALUES (1, 'away.mov', 1);
    INSERT INTO ZINTERNALRESOURCE VALUES (1, 1, 1, -1, 500)`);
  const bin = path.join(library, 'bin');
  await fs.mkdir(bin);
  await fs.writeFile(path.join(bin, 'osascript'), `#!/bin/sh\ntouch "${library}/asked-photos"\n`, { mode: 0o755 });
  vi.stubEnv('PATH', `${bin}${path.delimiter}${process.env.PATH ?? ''}`);
  onTestFinished(() => {
    vi.unstubAllEnvs();
  });
  const database = path.join(library, 'database/Photos.sqlite');
  const before = await fs.readFile(database);

  await readLibraryMap(library);

  expect(await fs.readFile(database)).toEqual(before);
  expect((await fs.readdir(library)).sort()).toEqual(['bin', 'database']);
});

it.each([
  ['an edit with only its adjustment data', 1, 0, "(1, 0, 1, 1, 1000), (1, 5, 22, 1, 3)", { cloud: 1003, cloudUnknown: true }],
  ['a smaller copy of a Live Photo video', 0, 2, "(1, 0, 1, 1, 100), (1, 3, 18, -1, 5000), (1, 3, 4, 1, 9)", { cloud: 5100, local: 100, cloudUnknown: false }],
  ['an original whose size is only recorded on the item', 0, 0, "(1, 0, 1, 1, NULL)", { cloud: 500, cloudUnknown: false, localUnknown: true, originalOnlyInCloud: undefined }],
  ['an edit on this Mac of an original that is not', 1, 0, "(1, 0, 1, -1, 1000), (1, 0, 2, 1, 40)", { local: 40, originalOnlyInCloud: true }],
])('counts %s without passing it off as something else', async (_case, edited, subtype, resources, expected) => {
  const library = await makeLibrary(`
    INSERT INTO ZASSET (Z_PK, ZFILENAME, ZKIND, ZKINDSUBTYPE, ZADJUSTMENTSSTATE) VALUES (1, 'a.heic', 0, ${subtype}, ${edited});
    INSERT INTO ZADDITIONALASSETATTRIBUTES VALUES (1, 'a.heic', 500, NULL);
    INSERT INTO ZINTERNALRESOURCE VALUES ${resources}`);
  const [item] = (await readLibraryMap(library)).items;
  expect({ originalOnlyInCloud: undefined, ...item }).toMatchObject(expected);
});

function item(name: string, place: LibraryItem['place'], cloud: number): LibraryItem {
  return { id: name, name, place, cloud, local: 0, cloudUnknown: false, localUnknown: false, day: '2024-03-05', kind: 'Videos' };
}

it('keeps Recently Deleted apart, shows Hidden only as a total, and merges small items without losing bytes', () => {
  const many = Array.from({ length: CHILD_LIMIT + 10 }, (_, index) => item(`v${index}`, 'library', index + 1));
  const tree = buildTree([...many, item('bin', 'deleted', 5), item('secret', 'hidden', 9)], 'date');

  expect(tree.children?.map((child) => [child.name, Boolean(child.children)])).toEqual([
    ['2024', true],
    ['Recently Deleted', true],
    ['Hidden', false],
  ]);
  const month = tree.children?.[0].children?.[0];
  const shown = month ? visibleChildren(month, 'cloud') : [];
  expect(shown).toHaveLength(CHILD_LIMIT + 1);
  expect(shown.reduce((sum, child) => sum + child.cloud, 0)).toBe(month?.cloud);
});
