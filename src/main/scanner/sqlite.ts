import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
const SQLITE = '/usr/bin/sqlite3';
const MAX_OUTPUT_BYTES = 512 * 1024 * 1024;

export type SqliteRow = Record<string, unknown>;

export type SqliteQueryRunner = (databasePath: string, sql: string) => Promise<SqliteRow[]>;

export async function runReadonlySqlite(databasePath: string, sql: string): Promise<SqliteRow[]> {
  const { stdout } = await execFileAsync(SQLITE, ['-init', '/dev/null', '-readonly', '-json', databasePath, sql], {
    env: { PATH: '/usr/bin:/bin' },
    maxBuffer: MAX_OUTPUT_BYTES,
  });
  return JSON.parse(stdout.trim() || '[]') as SqliteRow[];
}
