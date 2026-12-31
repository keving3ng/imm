import { constants } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { openOwnFile, requireOwnFolder } from '../safeFiles';
import { pathExists } from './drive';
import type { Layout, MoveItem, Note } from '../../shared/move';

export interface CopiedFile {
  rel: string;
  bytes: number;
  sha256: string;
}

export type JobEvent =
  | {
      type: 'created';
      at: string;
      folder: string;
      volumeUuid: string;
      volumeName: string;
      layout: Layout;
      items: MoveItem[];
      batches: string[][];
      reviewed?: boolean;
      skipped?: Note[];
    }
  | { type: 'planned'; id: string; files: CopiedFile[] }
  | { type: 'copied'; id: string; modified: string; resources: string[]; files: CopiedFile[] }
  | { type: 'failed'; id: string; reason: string }
  | { type: 'copyLost'; id: string; reason: string }
  | { type: 'retry'; ids: string[] }
  | { type: 'held'; id: string; reason: string }
  | { type: 'kept'; ids: string[] }
  | { type: 'removalRequested'; ids: string[] }
  | { type: 'removed'; ids: string[] }
  | { type: 'gone'; ids: string[] }
  | { type: 'declined' }
  | { type: 'batchClosed'; batch: number }
  | { type: 'closed' }
  | { type: 'deletion'; at: string; items: MoveItem[] };

const EARLIER_SUFFIX = '.jsonl';
const REVIEWED_SUFFIX = '.run';
export const REVIEWED_MARK = '-r2';
const JOB_ID = /^[A-Za-z0-9-]+$/;

export class JobLog {
  constructor(private readonly folder: string) {}

  file(id: string): string {
    return path.join(this.folder, `${id}${id.endsWith(REVIEWED_MARK) ? REVIEWED_SUFFIX : EARLIER_SUFFIX}`);
  }

  async append(id: string, event: JobEvent): Promise<void> {
    await requireOwnFolder(this.folder);
    const handle = await openOwnFile(this.file(id), constants.O_WRONLY | constants.O_APPEND | constants.O_CREAT);
    const { size } = await handle.stat();
    try {
      await handle.appendFile(`${JSON.stringify(event)}\n`);
      await handle.sync();
    } catch (error) {
      await handle.truncate(size);
      throw error;
    } finally {
      await handle.close();
    }
  }

  async text(id: string): Promise<string> {
    await requireOwnFolder(this.folder);
    const handle = await openOwnFile(this.file(id), constants.O_RDWR);
    try {
      const text = await handle.readFile('utf8');
      const complete = text.slice(0, text.lastIndexOf('\n') + 1);
      if (complete.length !== text.length) await handle.truncate(Buffer.byteLength(complete));
      return complete;
    } finally {
      await handle.close();
    }
  }

  async read(id: string): Promise<JobEvent[]> {
    return (await this.text(id))
      .split('\n')
      .filter(Boolean)
      .map((line) => {
        try {
          return JSON.parse(line) as JobEvent;
        } catch (error) {
          throw new Error(`The move history in ${this.file(id)} is damaged`, { cause: error });
        }
      });
  }

  async ids(): Promise<string[]> {
    if (!(await pathExists(this.folder))) return [];
    await requireOwnFolder(this.folder);
    try {
      const names = await fs.readdir(this.folder);
      const suffixes = [EARLIER_SUFFIX, REVIEWED_SUFFIX];
      return names
        .flatMap((name) => suffixes.filter((suffix) => name.endsWith(suffix)).map((suffix) => name.slice(0, -suffix.length)))
        .filter((id) => JOB_ID.test(id))
        .sort();
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
      throw error;
    }
  }
}
