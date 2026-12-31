import path from 'node:path';
import { ACTIONS, DEFAULT_ACTION, type Action, type Staged } from '../shared/move';
import { readOwnFile, replaceFile, requireOwnFolder } from './safeFiles';

const STAGED_FILE = 'staged.json';
const EARLIER_FILE = 'marks.json';

export function isStaged(value: unknown): value is Staged {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  return Object.values(value).every((action) => ACTIONS.some((option) => option.id === action));
}

function fromEarlierMarks(marks: unknown, file: string): Staged {
  const unreadable = () => new Error(`The saved marks in ${file} are not readable`);
  if (typeof marks !== 'object' || marks === null || Array.isArray(marks)) throw unreadable();
  return Object.fromEntries(
    Object.entries(marks).map(([id, mark]): [string, Action] => {
      if (mark !== 'move' && mark !== 'delete') throw unreadable();
      return [id, mark === 'delete' ? 'delete' : DEFAULT_ACTION];
    }),
  );
}

async function readJson(file: string): Promise<unknown> {
  const text = await readOwnFile(file);
  return text === undefined ? undefined : JSON.parse(text);
}

export class MarkStore {
  private pending: Promise<void> = Promise.resolve();

  constructor(private readonly folder: string) {}

  async load(): Promise<Staged> {
    await this.pending;
    const file = path.join(this.folder, STAGED_FILE);
    const staged = await readJson(file);
    if (staged !== undefined) {
      if (!isStaged(staged)) throw new Error(`The staged list in ${file} is not readable`);
      return staged;
    }
    const earlier = path.join(this.folder, EARLIER_FILE);
    const marks = await readJson(earlier);
    return marks === undefined ? {} : fromEarlierMarks(marks, earlier);
  }

  async save(staged: unknown): Promise<void> {
    if (!isStaged(staged)) throw new Error('Refusing to save something that is not a staged list');
    const write = async () => {
      await requireOwnFolder(this.folder);
      await replaceFile(path.join(this.folder, STAGED_FILE), JSON.stringify(staged));
    };
    this.pending = this.pending.then(write, write);
    return this.pending;
  }
}
