import { randomUUID } from 'node:crypto';
import { constants, lstatSync, mkdirSync, realpathSync } from 'node:fs';
import fs, { type FileHandle } from 'node:fs/promises';
import path from 'node:path';

const DARWIN_NOFOLLOW_ANY = 0x20000000;
const NOFOLLOW = process.platform === 'darwin' ? DARWIN_NOFOLLOW_ANY : constants.O_NOFOLLOW;
const PRIVATE_MODE = 0o600;
const SETTINGS_SUBFOLDERS = ['jobs', 'staging'];

function refuse(target: string, cause?: unknown): Error {
  return new Error(`imm will not use ${target}: it is a link, or not the kind of file imm makes. Move it out of the way and open imm again.`, {
    cause,
  });
}

function errorCode(error: unknown): string | undefined {
  return (error as NodeJS.ErrnoException).code;
}

function isOwnDirectory(folder: string): boolean {
  try {
    return lstatSync(folder).isDirectory() && realpathSync(folder) === folder;
  } catch (error) {
    if (errorCode(error) === 'ENOENT') return false;
    throw error;
  }
}

function exists(target: string): boolean {
  try {
    lstatSync(target);
    return true;
  } catch (error) {
    if (errorCode(error) === 'ENOENT') return false;
    throw error;
  }
}

export function openSettingsFolder(folder: string, requiredPath: string | null): string {
  mkdirSync(folder, { recursive: true });
  if (!lstatSync(folder).isDirectory()) throw refuse(folder);
  const real = realpathSync(folder);
  if (requiredPath !== null && real !== requiredPath) throw refuse(folder);
  for (const name of SETTINGS_SUBFOLDERS) {
    const inside = path.join(real, name);
    if (exists(inside) && !isOwnDirectory(inside)) throw refuse(inside);
  }
  return real;
}

export function settingsFolderAccepted(folder: string, requiredPath: string): boolean {
  let existing = folder;
  const missing: string[] = [];
  while (!exists(existing)) {
    missing.unshift(path.basename(existing));
    existing = path.dirname(existing);
  }
  if (missing.length === 0 && !lstatSync(folder).isDirectory()) return false;
  return path.join(realpathSync(existing), ...missing) === requiredPath;
}

export async function requireOwnFolder(folder: string): Promise<void> {
  await fs.mkdir(folder, { recursive: true });
  if (!isOwnDirectory(folder)) throw refuse(folder);
}

export async function openOwnFile(file: string, flags: number): Promise<FileHandle> {
  const handle = await fs.open(file, flags | NOFOLLOW | constants.O_NONBLOCK, PRIVATE_MODE).catch((error: unknown) => {
    if (errorCode(error) === 'ELOOP') throw refuse(file, error);
    throw error;
  });
  const stats = await handle.stat();
  if (stats.isFile() && stats.nlink === 1) return handle;
  await handle.close();
  throw refuse(file);
}

export async function readOwnFile(file: string): Promise<string | undefined> {
  let handle: FileHandle;
  try {
    handle = await openOwnFile(file, constants.O_RDONLY);
  } catch (error) {
    if (errorCode(error) === 'ENOENT') return undefined;
    throw error;
  }
  try {
    return await handle.readFile('utf8');
  } finally {
    await handle.close();
  }
}

export async function replaceFile(file: string, contents: string): Promise<void> {
  const temporary = `${file}.${randomUUID()}.tmp`;
  const handle = await fs.open(temporary, 'wx', PRIVATE_MODE);
  try {
    try {
      await handle.writeFile(contents);
      await handle.sync();
    } finally {
      await handle.close();
    }
    await fs.rename(temporary, file);
  } catch (error) {
    await fs.rm(temporary, { force: true });
    throw error;
  }
}
