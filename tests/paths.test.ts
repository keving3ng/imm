import { describe, expect, it } from 'vitest';
import {
  formatDestinationRelativePath,
  generatePathPreviews,
  sanitizePathSegment,
} from '../src/shared/paths';
import type { MediaAsset } from '../src/shared/scanner';

const SAMPLE_ASSET: MediaAsset = {
  uuid: 'u-1',
  filename: 'IMG_1234.HEIC',
  mediaType: 'photo',
  cloudStatus: 'local',
  localPath: '/Users/test/Pictures/IMG_1234.HEIC',
  pairedVideoPath: null,
  sidecarFiles: [],
  editedFiles: [],
  byteSize: 2_000_000,
  createdAt: '2026-10-28T15:04:05.000Z',
  isFavorite: false,
  isBurst: false,
  burstUuid: null,
  isRaw: false,
  hasEdits: false,
  albums: ['Tokyo Trip: Day 1?'],
};

const SAMPLE_META = {
  createdAt: '2001-01-01T00:00:00.000Z',
  cameraMake: 'Apple',
  cameraModel: 'iPhone 16 Pro',
  location: {
    country: 'JP',
    region: '13',
    city: 'Tokyo',
    distanceKm: 1.2,
    isUnknown: false,
  },
};

describe('path formatting engine', () => {
  it('formats all built-in presets accurately', () => {
    expect(formatDestinationRelativePath(SAMPLE_ASSET, SAMPLE_META, { preset: 'by-month' })).toBe(
      '2026/10 - October/IMG_1234.HEIC',
    );
    expect(formatDestinationRelativePath(SAMPLE_ASSET, SAMPLE_META, { preset: 'by-day' })).toBe(
      '2026/10/28/IMG_1234.HEIC',
    );
    expect(formatDestinationRelativePath(SAMPLE_ASSET, SAMPLE_META, { preset: 'nested' })).toBe(
      '2026/2026-10/Tokyo Trip_ Day 1_/IMG_1234.HEIC',
    );
    expect(formatDestinationRelativePath(SAMPLE_ASSET, SAMPLE_META, { preset: 'by-location' })).toBe(
      'JP/13/Tokyo/IMG_1234.HEIC',
    );
    expect(formatDestinationRelativePath(SAMPLE_ASSET, SAMPLE_META, { preset: 'flat' })).toBe(
      '2026-10-28_150405_IMG_1234.HEIC',
    );
  });

  it('supports custom token templates and location/album fallbacks', () => {
    const custom = formatDestinationRelativePath(SAMPLE_ASSET, SAMPLE_META, {
      preset: 'custom',
      customTemplate: '{year}/{camera}/{city}/{original_name}.{ext}',
    });
    expect(custom).toBe('2026/Apple iPhone 16 Pro/Tokyo/IMG_1234.HEIC');

    const unlocated: MediaAsset = { ...SAMPLE_ASSET, albums: [] };
    expect(
      formatDestinationRelativePath(unlocated, undefined, { preset: 'by-location' }),
    ).toBe('Unknown Location/Unknown/Unknown/IMG_1234.HEIC');
    expect(formatDestinationRelativePath(unlocated, undefined, { preset: 'nested' })).toBe(
      '2026/2026-10/Unsorted/IMG_1234.HEIC',
    );
  });

  it('sanitizes illegal cross-platform filesystem characters', () => {
    expect(sanitizePathSegment('a/b\\c:d*e?f"g<h>i|j. ')).toBe('a_b_c_d_e_f_g_h_i_j');
    expect(sanitizePathSegment('..', 'Fallback')).toBe('Fallback');
  });

  it('generates dry-run destination path previews', () => {
    const previews = generatePathPreviews(
      [{ asset: SAMPLE_ASSET, metadata: SAMPLE_META }],
      '/Volumes/ExternalSSD/Photos/',
      { preset: 'by-month' },
    );

    expect(previews).toEqual([
      {
        uuid: 'u-1',
        sourcePath: '/Users/test/Pictures/IMG_1234.HEIC',
        destinationRelativePath: '2026/10 - October/IMG_1234.HEIC',
        destinationPath: '/Volumes/ExternalSSD/Photos/2026/10 - October/IMG_1234.HEIC',
      },
    ]);
  });
});
