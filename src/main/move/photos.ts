import fs from 'node:fs/promises';
import path from 'node:path';
import { runHelper } from './drive';

export interface AssetInfo {
  id: string;
  modified: string;
  created: string;
  resources: string[];
  albums: string[];
  favorite: boolean;
  canDelete: boolean;
  burst: boolean;
  adjusted: boolean;
  live: boolean;
  latitude?: number;
  longitude?: number;
}

export interface ExportedFile {
  path: string;
  name: string;
  type: string;
}

export interface Removal {
  deleted: string[];
  declined: boolean;
}

export interface Photos {
  inspect: (ids: string[]) => Promise<AssetInfo[]>;
  export: (id: string, folder: string, onProgress: (progress: number) => void) => Promise<ExportedFile[]>;
  remove: (ids: string[]) => Promise<Removal>;
}

type Environment = Record<string, string | undefined>;

export function isTestEnvironment(env: Environment): boolean {
  return Boolean(env.VITEST || env.ICLOUD_MOVER_HIDDEN || env.ICLOUD_MOVER_NO_PHOTOS || env.ICLOUD_MOVER_FAKE_PHOTOS);
}

function photoKit(helperPath: string): Photos {
  return {
    inspect: async (ids) => (await runHelper(helperPath, ['inspect'], JSON.stringify(ids))) as AssetInfo[],
    export: async (id, folder, onProgress) =>
      (await runHelper(helperPath, ['export', id, folder], undefined, onProgress)) as ExportedFile[],
    remove: async (ids) => (await runHelper(helperPath, ['delete'], JSON.stringify(ids))) as Removal,
  };
}

interface FakeAsset {
  files?: { name: string; type: string; content: string }[];
  missing?: boolean;
  modified?: string;
  albums?: string[];
  canDelete?: boolean;
  burst?: boolean;
  adjusted?: boolean;
  live?: boolean;
  fail?: string;
}

export interface FakeLibrary {
  delayMs?: number;
  decline?: boolean;
  size?: number;
  items?: Record<string, FakeAsset>;
}

const FAKE_SIZE = 65536;

function fakePhotos(folder: string): Photos {
  const read = async <T>(name: string, fallback: T): Promise<T> => {
    try {
      return JSON.parse(await fs.readFile(path.join(folder, name), 'utf8')) as T;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return fallback;
      throw error;
    }
  };
  const lookup = async (id: string) => {
    const library = await read<FakeLibrary>('library.json', {});
    const asset = library.items?.[id] ?? {};
    const files = asset.files ?? [{ name: `IMG_${id}.JPG`, type: 'photo', content: id.padEnd(library.size ?? FAKE_SIZE, '.') }];
    return { library, asset, files };
  };
  return {
    inspect: async (ids) => {
      const removed = new Set(await read<string[]>('removed.json', []));
      const found = await Promise.all(
        ids.map(async (id) => ({ id, ...(await lookup(id)) })),
      );
      return found
        .filter(({ id, asset }) => !removed.has(id) && !asset.missing)
        .map(({ id, asset, files }) => ({
          id,
          modified: asset.modified ?? '2024-01-01T00:00:00Z',
          created: '2024-01-01T00:00:00Z',
          resources: files.map((file) => `${file.type}:${file.name}`).sort(),
          albums: asset.albums ?? [],
          favorite: false,
          canDelete: asset.canDelete ?? true,
          burst: asset.burst ?? false,
          adjusted: asset.adjusted ?? false,
          live: asset.live ?? false,
        }));
    },
    export: async (id, target, onProgress) => {
      const { library, asset, files } = await lookup(id);
      onProgress(0);
      await new Promise((resolve) => setTimeout(resolve, library.delayMs ?? 0));
      if (asset.fail) throw new Error(asset.fail);
      return Promise.all(
        files.map(async (file, index) => {
          const written = path.join(target, String(index));
          await fs.writeFile(written, file.content);
          return { path: written, name: file.name, type: file.type };
        }),
      );
    },
    remove: async (ids) => {
      const { decline } = await read<FakeLibrary>('library.json', {});
      if (decline) return { deleted: [], declined: true };
      const removed = await read<string[]>('removed.json', []);
      await fs.writeFile(path.join(folder, 'removed.json'), JSON.stringify([...removed, ...ids]));
      return { deleted: ids, declined: false };
    },
  };
}

function refusedPhotos(): Photos {
  const refuse = () => Promise.reject(new Error('Tests cannot reach the real Photos library'));
  return { inspect: refuse, export: refuse, remove: refuse };
}

export function createPhotos(env: Environment, helperPath: string): Photos {
  if (env.ICLOUD_MOVER_FAKE_PHOTOS) return fakePhotos(env.ICLOUD_MOVER_FAKE_PHOTOS);
  if (isTestEnvironment(env)) return refusedPhotos();
  return photoKit(helperPath);
}
