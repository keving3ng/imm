import type { MediaMetadata } from './metadata';
import { wallClockTime, type MediaAsset } from './scanner';

export type OrganizationPreset =
  | 'by-month'
  | 'by-day'
  | 'nested'
  | 'by-location'
  | 'flat'
  | 'custom';

export type PathMetadata = Partial<Pick<MediaMetadata, 'cameraMake' | 'cameraModel' | 'location'>>;

export interface PathFormatOptions {
  preset: OrganizationPreset;
  customTemplate?: string;
}

export interface PathPreviewItem {
  uuid: string;
  sourcePath: string;
  destinationRelativePath: string;
  destinationPath: string;
}

const MONTH_NAMES = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
] as const;

const ILLEGAL_SEGMENT_CHARS = /[\\/:*?"<>|\u0000-\u001f]/g;

export function sanitizePathSegment(segment: string, fallback = 'Unknown'): string {
  const cleaned = segment
    .replace(ILLEGAL_SEGMENT_CHARS, '_')
    .replace(/[. ]+$/g, '')
    .trim();
  if (!cleaned || cleaned === '.' || cleaned === '..') {
    return fallback;
  }
  return cleaned;
}

function splitFilename(filename: string): { stem: string; ext: string } {
  const dot = filename.lastIndexOf('.');
  if (dot <= 0) {
    return { stem: filename, ext: '' };
  }
  return {
    stem: filename.slice(0, dot),
    ext: filename.slice(dot + 1),
  };
}

function pad2(value: number): string {
  return String(value).padStart(2, '0');
}

export function buildPathTokens(
  asset: Pick<MediaAsset, 'filename' | 'createdAt' | 'albums'>,
  metadata?: PathMetadata,
): Record<string, string> {
  const parsed = new Date(`${wallClockTime(asset.createdAt)}Z`);
  const date = Number.isFinite(parsed.getTime()) ? parsed : new Date(0);

  const year = String(date.getUTCFullYear());
  const monthIndex = date.getUTCMonth();
  const month = pad2(monthIndex + 1);
  const monthName = MONTH_NAMES[monthIndex] ?? 'Unknown';
  const day = pad2(date.getUTCDate());
  const hour = pad2(date.getUTCHours());
  const minute = pad2(date.getUTCMinutes());
  const second = pad2(date.getUTCSeconds());

  const loc = metadata?.location;
  const hasLocation = Boolean(loc && !loc.isUnknown);
  const country = hasLocation ? loc!.country : 'Unknown Location';
  const state = hasLocation ? loc!.region : 'Unknown';
  const city = hasLocation ? loc!.city : 'Unknown';

  const album = asset.albums.length > 0 ? asset.albums[0] : 'Unsorted';
  const cameraParts = [metadata?.cameraMake, metadata?.cameraModel].filter(Boolean);
  const camera = cameraParts.length > 0 ? cameraParts.join(' ') : 'Unknown Camera';

  const { stem, ext } = splitFilename(asset.filename);

  return {
    year,
    month,
    month_name: monthName,
    day,
    hour,
    minute,
    second,
    country,
    state,
    city,
    album,
    camera,
    original_name: stem,
    name: stem,
    ext,
  };
}

const PRESET_TEMPLATES: Record<Exclude<OrganizationPreset, 'custom'>, string> = {
  'by-month': '{year}/{month} - {month_name}/{original_name}.{ext}',
  'by-day': '{year}/{month}/{day}/{original_name}.{ext}',
  nested: '{year}/{year}-{month}/{album}/{original_name}.{ext}',
  'by-location': '{country}/{state}/{city}/{original_name}.{ext}',
  flat: '{year}-{month}-{day}_{hour}{minute}{second}_{original_name}.{ext}',
};

function resolveTemplate({ preset, customTemplate }: PathFormatOptions): string {
  return preset === 'custom'
    ? (customTemplate?.trim() || PRESET_TEMPLATES['by-month'])
    : PRESET_TEMPLATES[preset];
}

export function pathUsesMetadata(options: PathFormatOptions): boolean {
  return /\{(country|state|city|camera)\}/i.test(resolveTemplate(options));
}

export function formatDestinationRelativePath(
  asset: Pick<MediaAsset, 'filename' | 'createdAt' | 'albums'>,
  metadata: PathMetadata | undefined,
  options: PathFormatOptions,
): string {
  const tokens = buildPathTokens(asset, metadata);
  const rawPath = resolveTemplate(options).replace(/\{([a-z_]+)\}/gi, (_match, rawKey: string) => {
    const key = rawKey.toLowerCase();
    return key in tokens ? tokens[key] : '';
  });

  const segments = rawPath
    .split(/[/\\]+/)
    .map((seg) => seg.trim())
    .filter((seg) => seg.length > 0)
    .map((seg) => {
      const cleaned = sanitizePathSegment(seg, 'item');
      return cleaned.endsWith('.') ? cleaned.slice(0, -1) : cleaned;
    });

  if (segments.length === 0) {
    return sanitizePathSegment(asset.filename, 'media');
  }

  return segments.join('/');
}

export function generatePathPreviews(
  items: ReadonlyArray<{
    asset: MediaAsset;
    metadata?: PathMetadata;
  }>,
  destinationRoot: string,
  options: PathFormatOptions,
): PathPreviewItem[] {
  const normalizedRoot = destinationRoot.replace(/[/\\]+$/, '');
  return items.map(({ asset, metadata }) => {
    const relative = formatDestinationRelativePath(asset, metadata, options);
    return {
      uuid: asset.uuid,
      sourcePath: asset.localPath ?? asset.filename,
      destinationRelativePath: relative,
      destinationPath: normalizedRoot ? `${normalizedRoot}/${relative}` : relative,
    };
  });
}
