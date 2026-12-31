import path from 'node:path';
import type { Layout, MoveItem } from '../../shared/move';
import type { ExportedFile } from './photos';

export const ARCHIVE_FOLDER = 'iCloud Media Mover';

const ORIGINAL_TYPES = new Set(['photo', 'video', 'audio', 'alternatePhoto', 'pairedVideo']);
const MAX_STEM = 120;

export function itemFolder(item: MoveItem, layout: Layout): string {
  if (layout === 'flat') return ARCHIVE_FOLDER;
  if (!item.day) return path.join(ARCHIVE_FOLDER, 'No date');
  const year = item.day.slice(0, 4);
  return layout === 'year' ? path.join(ARCHIVE_FOLDER, year) : path.join(ARCHIVE_FOLDER, year, item.day.slice(5, 7));
}

function clean(name: string): string {
  return Array.from(name, (character) => (character < ' ' || '/\\:*?"<>|'.includes(character) ? '_' : character))
    .join('')
    .replace(/^\.+/, '_');
}

function suffix(type: string): string {
  if (ORIGINAL_TYPES.has(type)) return '';
  return `_${type.replace(/^edited.*/, 'edited')}`;
}

export function fileNames(files: ExportedFile[], tag: string): { names: string[]; sidecar: string } {
  const primary = files.find((file) => file.type === 'photo' || file.type === 'video') ?? files[0];
  const stem = `${clean(path.parse(primary.name).name).slice(0, MAX_STEM)}${tag}`;
  const used = new Set<string>();
  const names = files.map((file) => {
    const bare = path.extname(file.name).slice(1);
    const extension = bare ? `.${clean(bare)}` : '';
    let name = `${stem}${suffix(file.type)}${extension}`;
    for (let copy = 2; used.has(name.toLowerCase()); copy += 1) name = `${stem}${suffix(file.type)}_${copy}${extension}`;
    used.add(name.toLowerCase());
    return name;
  });
  return { names, sidecar: `${stem}.photos.json` };
}
