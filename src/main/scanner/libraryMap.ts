import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { ItemPlace, LibraryItem, LibraryMap, MediaKind, RequiredPart } from '../../shared/libraryMap';
import { runReadonlySqlite, type SqliteQueryRunner, type SqliteRow } from './sqlite';

const MAX_ZONE_OFFSET_SECONDS = 14 * 3600;
const RAW_NAME = /\.(dng|cr2|cr3|nef|arw|orf|raf|rw2)$/i;
const SCREENSHOT_SUBTYPE = 10;
const SCREEN_RECORDING_SUBTYPE = 103;
const LIVE_SUBTYPE = 2;
const APPLE_EPOCH_SECONDS = 978307200;

const SCHEMA_SQL = `
  SELECT m.name AS tableName, c.name AS columnName
  FROM sqlite_master m JOIN pragma_table_info(m.name) c
  WHERE m.type = 'table' AND m.name IN ('ZASSET', 'ZADDITIONALASSETATTRIBUTES', 'ZINTERNALRESOURCE');
`;

const PARTS = {
  original: 'r.ZDATASTORESUBTYPE = 1 AND r.ZRESOURCETYPE NOT IN (3, 5)',
  raw: 'r.ZDATASTORESUBTYPE = 17',
  liveVideo: 'r.ZRESOURCETYPE = 3 AND r.ZDATASTORESUBTYPE NOT IN (2, 3, 4, 5, 6, 7, 8, 13, 14, 15, 16, 19, 22)',
  editPhoto: 'r.ZDATASTORESUBTYPE = 2',
  editMarkup: 'r.ZDATASTORESUBTYPE = 15',
  editVideo: 'r.ZDATASTORESUBTYPE = 16',
  editLive: 'r.ZDATASTORESUBTYPE = 19',
  editData: 'r.ZDATASTORESUBTYPE = 22',
} as const;

type Part = keyof typeof PARTS;

const PART_NAMES = Object.keys(PARTS) as Part[];
const RENDERED_EDITS: Part[] = ['editPhoto', 'editVideo', 'editLive'];

function assetSql(asset: ReadonlySet<string>): string {
  const column = (name: string, fallback: string) => (asset.has(name) ? `a.${name}` : fallback);
  const edits = ['ZADJUSTMENTSSTATE', 'ZHASADJUSTMENTS'].find((name) => asset.has(name));
  return `
    SELECT
      a.Z_PK AS key,
      ${column('ZUUID', 'CAST(a.Z_PK AS TEXT)')} AS id,
      a.ZFILENAME AS storedName,
      a.ZDATECREATED + ${APPLE_EPOCH_SECONDS} AS takenAt,
      a.ZKIND AS kind,
      ${column('ZKINDSUBTYPE', '0')} AS subtype,
      ${column('ZISDETECTEDSCREENSHOT', '0')} AS screenshot,
      ${column('ZAVALANCHEUUID', 'NULL')} IS NOT NULL AS burst,
      ${column('ZHIDDEN', '0')} AS hidden,
      a.ZTRASHEDSTATE AS trashed,
      ${column('ZBUNDLESCOPE', '0')} AS bundleScope,
      ${column('ZSAVEDASSETTYPE', '0')} AS savedType,
      COALESCE(${column('ZACTIVELIBRARYSCOPEPARTICIPATIONSTATE', '-1')}, -1) AS shared,
      ${edits ? `COALESCE(a.${edits}, 0) != 0` : '0'} AS edited
    FROM ZASSET a;
  `;
}

function attributesSql(attributes: ReadonlySet<string>): string {
  const offset = attributes.has('ZTIMEZONEOFFSET') ? 'ZTIMEZONEOFFSET' : 'NULL';
  return `
    SELECT ZASSET AS key, ZORIGINALFILENAME AS originalName, ZORIGINALFILESIZE AS recordedBytes, ${offset} AS zoneOffset
    FROM ZADDITIONALASSETATTRIBUTES;
  `;
}

function resourceSql(resource: ReadonlySet<string>): string {
  const sizes = PART_NAMES.map(
    (part) => `
      MAX(CASE WHEN ${PARTS[part]} THEN r.ZDATALENGTH END) AS ${part},
      MAX(CASE WHEN ${PARTS[part]} AND r.ZLOCALAVAILABILITY = 1 THEN r.ZDATALENGTH END) AS ${part}Local,
      MAX(CASE WHEN ${PARTS[part]} THEN 1 END) AS ${part}Rows`,
  ).join(',');
  const known = PART_NAMES.map((part) => `(${PARTS[part]})`).join(' OR ');
  const liveRows = resource.has('ZTRASHEDSTATE')
    ? 'WHERE COALESCE(r.ZTRASHEDSTATE, 0) = 0 OR owner.ZTRASHEDSTATE != 0'
    : '';
  const owner = liveRows ? 'JOIN ZASSET owner ON owner.Z_PK = r.ZASSET' : '';
  return `
    SELECT r.ZASSET AS key, ${sizes},
      MAX(CASE WHEN ${PARTS.original} AND r.ZLOCALAVAILABILITY = 1 THEN 1 END) AS originalOnMac,
      SUM(CASE WHEN NOT COALESCE(${known}, 0) AND r.ZLOCALAVAILABILITY = 1 THEN r.ZDATALENGTH ELSE 0 END) AS previewBytes,
      MAX(NOT COALESCE(${known}, 0) AND r.ZLOCALAVAILABILITY = 1 AND r.ZDATALENGTH IS NULL) AS previewUnknown
    FROM ZINTERNALRESOURCE r ${owner}
    ${liveRows}
    GROUP BY r.ZASSET;
  `;
}

const MILLISECONDS = 1000;

function dayTaken(takenAt: unknown, zoneOffset: unknown): string | null {
  if (typeof takenAt !== 'number') return null;
  const instant = new Date(takenAt * MILLISECONDS);
  const stored = typeof zoneOffset === 'number' && Math.abs(zoneOffset) <= MAX_ZONE_OFFSET_SECONDS;
  const offsetSeconds = stored ? zoneOffset : -instant.getTimezoneOffset() * 60;
  const wallClock = new Date(instant.getTime() + offsetSeconds * MILLISECONDS);
  return Number.isNaN(wallClock.getTime()) ? null : wallClock.toISOString().slice(0, 10);
}

function positive(value: unknown): number {
  return typeof value === 'number' && value > 0 ? value : 0;
}

function kindOf(row: SqliteRow, name: string): MediaKind {
  if (row.kind === 1) return row.subtype === SCREEN_RECORDING_SUBTYPE ? 'Screen recordings' : 'Videos';
  if (row.subtype === SCREENSHOT_SUBTYPE || row.screenshot === 1) return 'Screenshots';
  if (row.rawRows || RAW_NAME.test(name)) return 'RAW';
  if (row.burst) return 'Bursts';
  return row.subtype === LIVE_SUBTYPE ? 'Live Photos' : 'Photos';
}

function placeOf(row: SqliteRow): ItemPlace {
  if (row.trashed) return 'deleted';
  return row.hidden ? 'hidden' : 'library';
}

function sizeOf(row: SqliteRow): Pick<LibraryItem, 'cloud' | 'local' | 'cloudUnknown' | 'localUnknown'> {
  const expected: Part[] = ['original'];
  if (row.kind === 0 && row.subtype === LIVE_SUBTYPE) expected.push('liveVideo');
  const present = PART_NAMES.filter((part) => row[`${part}Rows`]);
  let cloud = 0;
  let local = 0;
  for (const part of present) {
    cloud += positive(row[part]);
    local += positive(row[`${part}Local`]);
  }
  if (!positive(row.original)) cloud += positive(row.recordedBytes);
  const recorded = (part: Part) => part === 'original' && positive(row.recordedBytes) > 0;
  const sizeMissing = present.some((part) => !positive(row[part]) && !recorded(part));
  const missingExpected = expected.some((part) => !positive(row[part]) && !recorded(part));
  const missingEdit = Boolean(row.edited) && !RENDERED_EDITS.some((part) => positive(row[part]));
  const localSizeMissing = present.some((part) => !positive(row[part]));
  return {
    cloud,
    local,
    cloudUnknown: sizeMissing || missingExpected || missingEdit,
    localUnknown: localSizeMissing || missingEdit || expected.some((part) => !row[`${part}Rows`]),
  };
}

function requiredParts(row: SqliteRow): Pick<LibraryItem, 'parts'> {
  const parts: RequiredPart[] = [];
  if (row.kind === 0 && row.subtype === LIVE_SUBTYPE) parts.push('pairedVideo');
  if (row.rawRows) parts.push('alternatePhoto');
  if (row.editLiveRows) parts.push('editedPairedVideo');
  return parts.length ? { parts } : {};
}

function isSharedWithYou(row: SqliteRow): boolean {
  const sharedStreamType = 4;
  return Boolean(row.bundleScope) || row.savedType === sharedStreamType;
}

export function libraryMapFromRows(rows: readonly SqliteRow[]): LibraryMap {
  const items: LibraryItem[] = [];
  let previewBytesOnMac = 0;
  let sharedExcluded = 0;
  let previewsIncomplete = false;
  for (const row of rows) {
    if (isSharedWithYou(row)) {
      sharedExcluded += 1;
      continue;
    }
    const name = String(row.originalName ?? row.storedName ?? 'Unnamed');
    previewBytesOnMac += positive(row.previewBytes);
    previewsIncomplete ||= row.previewUnknown === 1;
    items.push({
      id: String(row.id),
      name,
      day: dayTaken(row.takenAt, row.zoneOffset),
      kind: kindOf(row, name),
      place: placeOf(row),
      ...sizeOf(row),
      ...(row.originalRows && !row.originalOnMac ? { originalOnlyInCloud: true } : {}),
      ...requiredParts(row),
      ...(row.shared === 0 ? {} : { sharing: typeof row.shared === 'number' && row.shared > 0 ? ('shared' as const) : ('unknown' as const) }),
    });
  }
  return { items, previewBytesOnMac, previewsIncomplete, sharedExcluded };
}

function byKey(rows: readonly SqliteRow[]): Map<unknown, SqliteRow> {
  return new Map(rows.map((row) => [row.key, row]));
}

export function resolveLibraryPath(libraryPath: string): string {
  return libraryPath.replace(/^~(?=\/|$)/, () => os.homedir());
}

export async function readLibraryMap(libraryPath: string, runQuery: SqliteQueryRunner = runReadonlySqlite): Promise<LibraryMap> {
  const resolved = resolveLibraryPath(libraryPath);
  const databasePath = path.join(resolved, 'database', 'Photos.sqlite');
  await fs.access(databasePath);
  const columns = new Map<string, Set<string>>();
  for (const { tableName, columnName } of await runQuery(databasePath, SCHEMA_SQL)) {
    const table = String(tableName);
    columns.set(table, (columns.get(table) ?? new Set()).add(String(columnName)));
  }
  const of = (table: string) => columns.get(table) ?? new Set<string>();
  const assets = await runQuery(databasePath, assetSql(of('ZASSET')));
  const attributes = byKey(await runQuery(databasePath, attributesSql(of('ZADDITIONALASSETATTRIBUTES'))));
  const resources = byKey(await runQuery(databasePath, resourceSql(of('ZINTERNALRESOURCE'))));
  return libraryMapFromRows(assets.map((asset) => ({ ...attributes.get(asset.key), ...resources.get(asset.key), ...asset })));
}
