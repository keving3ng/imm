import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';

export interface Volume {
  uuid: string;
  mount: string;
  name: string;
  internal: boolean;
  virtual: boolean;
  readOnly: boolean;
  free: number;
}

export interface Drive {
  volume: (path: string) => Promise<Volume>;
  copy: (source: string, target: string) => Promise<void>;
  hash: (path: string) => Promise<string>;
}

const DRIVE_GONE_CODES = new Set([5, 6, 19, 28, 30, 69]);

export class HelperError extends Error {
  constructor(
    message: string,
    readonly code: number,
  ) {
    super(message);
  }

  get stopsRun(): boolean {
    return DRIVE_GONE_CODES.has(this.code);
  }
}

interface HelperLine {
  result?: unknown;
  error?: string;
  code?: number;
  progress?: number;
}

function parseLine(line: string): HelperLine | null {
  try {
    const parsed: unknown = JSON.parse(line);
    return typeof parsed === 'object' && parsed !== null ? (parsed as HelperLine) : null;
  } catch (error) {
    if (error instanceof SyntaxError) return null;
    throw error;
  }
}

export function helperEnvironment(env: Record<string, string | undefined>): NodeJS.ProcessEnv {
  const kept = ['HOME', 'TMPDIR', 'ICLOUD_MOVER_NO_PHOTOS'].flatMap((name) => (env[name] ? [[name, env[name]]] : []));
  return { PATH: '/usr/bin:/bin', ...Object.fromEntries(kept) };
}

export function runHelper(
  helperPath: string,
  args: string[],
  input?: string,
  onProgress?: (progress: number) => void,
): Promise<unknown> {
  return new Promise((resolve, reject) => {
    if (!path.isAbsolute(helperPath)) throw new Error('The Photos helper must be started by its full path');
    const child = spawn(helperPath, args, { stdio: ['pipe', 'pipe', 'ignore'], env: helperEnvironment(process.env) });
    let buffer = '';
    let last: HelperLine = {};
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      buffer += chunk;
      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';
      for (const line of lines) {
        const message = parseLine(line);
        if (!message) {
          reject(new HelperError('The Photos helper sent something imm cannot read', 0));
          child.kill();
          return;
        }
        if (message.progress === undefined) last = message;
        else onProgress?.(message.progress);
      }
    });
    child.on('error', reject);
    child.stdin.on('error', () => child.stdin.destroy());
    child.on('close', (status) => {
      if (last.error !== undefined) reject(new HelperError(last.error, last.code ?? 0));
      else if (status !== 0 || last.result === undefined) reject(new HelperError('The Photos helper stopped unexpectedly', 0));
      else resolve(last.result);
    });
    child.stdin.end(input);
  });
}

export function helperDrive(helperPath: string): Drive {
  return {
    volume: async (target) => (await runHelper(helperPath, ['volume', target])) as Volume,
    copy: async (source, target) => {
      await runHelper(helperPath, ['copy', source, target]);
    },
    hash: async (target) => (await runHelper(helperPath, ['hash', target])) as string,
  };
}

const UNSUPPORTED_SYNC = new Set(['EINVAL', 'ENOTSUP', 'EISDIR']);

export async function syncFolder(folder: string): Promise<void> {
  const handle = await fs.open(folder, 'r');
  try {
    await handle.sync();
  } catch (error) {
    if (!UNSUPPORTED_SYNC.has((error as NodeJS.ErrnoException).code ?? '')) throw error;
  } finally {
    await handle.close();
  }
}

export async function requireUnmoved(folder: string): Promise<void> {
  if ((await fs.realpath(folder)) !== folder) throw new Error('The chosen folder on the drive is now a shortcut to somewhere else.');
}

export async function ensureFolder(root: string, relative: string): Promise<string> {
  await requireUnmoved(root);
  let folder = root;
  for (const part of relative.split(path.sep).filter(Boolean)) {
    const parent = folder;
    folder = path.join(parent, part);
    if (!(await pathExists(folder))) {
      await fs.mkdir(folder);
      await syncFolder(parent);
    }
    await requireRealFolder(folder);
  }
  return folder;
}

export async function requireRealFolder(folder: string): Promise<void> {
  if (!(await fs.lstat(folder)).isDirectory()) throw new Error('A folder on the drive is a shortcut to somewhere else.');
}

export async function isRealFile(root: string, relative: string): Promise<boolean> {
  if (!(await pathExists(root))) return false;
  await requireUnmoved(root);
  let target = root;
  const parts = relative.split(path.sep);
  for (const [index, part] of parts.entries()) {
    target = path.join(target, part);
    if (!(await pathExists(target))) return false;
    if (index < parts.length - 1) await requireRealFolder(target);
  }
  return (await fs.lstat(target)).isFile();
}

export async function pathExists(target: string): Promise<boolean> {
  try {
    await fs.lstat(target);
    return true;
  } catch (error) {
    const { code } = error as NodeJS.ErrnoException;
    if (code === 'ENOENT' || code === 'ENOTDIR') return false;
    throw error;
  }
}

function refusal(folder: string, volume: Volume, ownVolumes: string[], allowDiskImage: boolean): string | null {
  const parts = folder.toLowerCase().split(path.sep);
  if (folder === '/') return 'Choose a folder on another drive.';
  if (parts.some((part) => part.endsWith('.photoslibrary'))) return 'That folder is inside a Photos library.';
  if (parts.includes('mobile documents') || parts.includes('cloudstorage')) return 'That folder is in iCloud Drive or another cloud folder.';
  if (volume.internal || ownVolumes.includes(volume.uuid)) return 'That folder is on this Mac’s own disk. Choose another drive.';
  if (volume.virtual && !allowDiskImage) return 'That is a disk image, not a separate drive.';
  if (volume.readOnly) return 'That drive is read-only.';
  return null;
}

export async function inspectFolder(drive: Drive, chosen: string, ownPaths: string[], allowDiskImage = false) {
  const folder = await fs.realpath(chosen);
  const volume = await drive.volume(folder);
  const own = await Promise.all(ownPaths.map(async (target) => drive.volume(await fs.realpath(target)).then((found) => found.uuid)));
  return { folder, volume, problem: refusal(folder, volume, own, allowDiskImage) };
}
