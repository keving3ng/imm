import fs from 'node:fs/promises';
import exifr from 'exifr';
import type { GpsCoordinates, MediaMetadata, TimestampSource } from '../../shared/metadata';
import { OfflineReverseGeocoder, UNKNOWN_LOCATION } from './reverseGeocoder';

const sharedGeocoder = new OfflineReverseGeocoder();

function parseValidTimestamp(value: unknown): string | null {
  if (!value) return null;
  let date: Date;
  if (value instanceof Date) {
    date = value;
  } else if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed || trimmed.startsWith('0000:00:00')) return null;
    const normalized = /^\d{4}:\d{2}:\d{2}/.test(trimmed)
      ? trimmed.replace(/^(\d{4}):(\d{2}):(\d{2})/, '$1-$2-$3')
      : trimmed;
    date = new Date(normalized);
  } else {
    return null;
  }

  const ms = date.getTime();
  if (!Number.isFinite(ms)) return null;
  const year = date.getUTCFullYear();
  if (year < 1970 || year > 2100) return null;
  return date.toISOString();
}

export async function extractMediaMetadata(
  filePath: string,
  geocoder: OfflineReverseGeocoder = sharedGeocoder,
): Promise<MediaMetadata> {
  const stats = await fs.stat(filePath);
  const fallbackDate =
    stats.birthtimeMs > 0 && Number.isFinite(stats.birthtimeMs)
      ? new Date(stats.birthtimeMs).toISOString()
      : new Date(stats.mtimeMs).toISOString();

  let parsed: Record<string, unknown> | undefined;
  try {
    parsed = (await exifr.parse(filePath, {
      tiff: true,
      exif: true,
      gps: true,
      pick: [
        'DateTimeOriginal',
        'CreateDate',
        'MediaCreateDate',
        'ModifyDate',
        'Make',
        'Model',
        'ISO',
        'LensModel',
        'latitude',
        'longitude',
      ],
    })) as Record<string, unknown> | undefined;
  } catch {
    parsed = undefined;
  }

  const exifDate = parseValidTimestamp(parsed?.DateTimeOriginal);
  const quickTimeDate =
    parseValidTimestamp(parsed?.MediaCreateDate) ?? parseValidTimestamp(parsed?.CreateDate);

  let createdAt = fallbackDate;
  let timestampSource: TimestampSource = 'filesystem';
  if (exifDate) {
    createdAt = exifDate;
    timestampSource = 'exif';
  } else if (quickTimeDate) {
    createdAt = quickTimeDate;
    timestampSource = 'quicktime';
  }

  const lat = typeof parsed?.latitude === 'number' && Number.isFinite(parsed.latitude) ? parsed.latitude : null;
  const lon = typeof parsed?.longitude === 'number' && Number.isFinite(parsed.longitude) ? parsed.longitude : null;
  const gps: GpsCoordinates | null =
    lat !== null && lon !== null ? { latitude: lat, longitude: lon } : null;

  const location = gps ? geocoder.lookup(gps.latitude, gps.longitude) : { ...UNKNOWN_LOCATION };

  return {
    filePath,
    createdAt,
    timestampSource,
    cameraMake: typeof parsed?.Make === 'string' && parsed.Make.trim() ? parsed.Make.trim() : null,
    cameraModel: typeof parsed?.Model === 'string' && parsed.Model.trim() ? parsed.Model.trim() : null,
    iso: typeof parsed?.ISO === 'number' && Number.isFinite(parsed.ISO) ? parsed.ISO : null,
    lens: typeof parsed?.LensModel === 'string' && parsed.LensModel.trim() ? parsed.LensModel.trim() : null,
    gps,
    location,
  };
}

export async function extractMetadataBatch(
  filePaths: readonly string[],
  geocoder: OfflineReverseGeocoder = sharedGeocoder,
): Promise<MediaMetadata[]> {
  return Promise.all(filePaths.map((filePath) => extractMediaMetadata(filePath, geocoder)));
}
