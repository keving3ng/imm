import { createReadStream } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import { runReadonlySqlite, type SqliteQueryRunner } from './scanner/sqlite';

const ITEM_ID = /^[0-9A-Za-z-]+$/;
const TYPES: Record<string, string> = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.gif': 'image/gif',
  '.mov': 'video/quicktime',
  '.mp4': 'video/mp4',
  '.m4v': 'video/mp4',
};

export type PreviewPart = 'still' | 'video';

async function sizeOfFile(filePath: string): Promise<number | null> {
  try {
    const stats = await fs.stat(filePath);
    return stats.isFile() && stats.size > 0 ? stats.size : null;
  } catch {
    return null;
  }
}

async function largestThumbnail(folders: string[], id: string): Promise<string | null> {
  let best: { filePath: string; size: number } | null = null;
  for (const folder of folders) {
    const names = await fs.readdir(folder).catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') return [];
      throw error;
    });
    for (const name of names) {
      if (!name.startsWith(`${id}_`) || !/\.jpe?g$/i.test(name)) continue;
      const filePath = path.join(folder, name);
      const size = await sizeOfFile(filePath);
      if (size !== null && size > (best?.size ?? 0)) best = { filePath, size };
    }
  }
  return best?.filePath ?? null;
}

export async function findPreviewFile(
  libraryPath: string,
  id: string,
  part: PreviewPart,
  runQuery: SqliteQueryRunner = runReadonlySqlite,
): Promise<string | null> {
  if (!ITEM_ID.test(id)) return null;
  const databasePath = path.join(libraryPath, 'database', 'Photos.sqlite');
  const [asset] = await runQuery(
    databasePath,
    `SELECT ZDIRECTORY AS directory, ZFILENAME AS filename FROM ZASSET WHERE ZUUID = '${id}';`,
  );
  if (!asset) return null;
  const directory = String(asset.directory ?? '');
  if (part === 'still') {
    const derivatives = path.join(libraryPath, 'resources', 'derivatives');
    return largestThumbnail([path.join(derivatives, directory), path.join(derivatives, 'masters', directory)], id);
  }
  const original = path.join(libraryPath, 'originals', directory, String(asset.filename ?? ''));
  const playable = TYPES[path.extname(original).toLowerCase()]?.startsWith('video/');
  return playable && (await sizeOfFile(original)) !== null ? original : null;
}

export async function serveFile(filePath: string, range: string | null): Promise<Response> {
  const { size } = await fs.stat(filePath);
  const type = TYPES[path.extname(filePath).toLowerCase()] ?? 'application/octet-stream';
  const headers: Record<string, string> = { 'Content-Type': type, 'Accept-Ranges': 'bytes' };
  const wanted = /^bytes=(\d*)-(\d*)$/.exec(range ?? '');
  let start = 0;
  let end = size - 1;
  if (wanted && (wanted[1] || wanted[2])) {
    start = wanted[1] ? Number(wanted[1]) : Math.max(0, size - Number(wanted[2]));
    if (wanted[1] && wanted[2]) end = Math.min(end, Number(wanted[2]));
    if (start > end) return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${size}` } });
    headers['Content-Range'] = `bytes ${start}-${end}/${size}`;
  }
  headers['Content-Length'] = String(end - start + 1);
  const body = Readable.toWeb(createReadStream(filePath, { start, end })) as ReadableStream<Uint8Array>;
  return new Response(body, { status: headers['Content-Range'] ? 206 : 200, headers });
}
