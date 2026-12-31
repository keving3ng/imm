import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { extractMediaMetadata, extractMetadataBatch } from '../src/main/metadata/exifParser';
import { OfflineReverseGeocoder, UNKNOWN_LOCATION } from '../src/main/metadata/reverseGeocoder';

const tempDirs: string[] = [];

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => fs.rm(dir, { recursive: true, force: true })));
});

function buildSyntheticExifJpeg(options: {
  dateTimeOriginal?: string;
  make?: string;
  model?: string;
  iso?: number;
  lat?: number;
  lon?: number;
}): Buffer {
  const chunks: Buffer[] = [];
  let offset = 8;

  const strBytes = (val: string) => Buffer.from(`${val}\0`, 'ascii');
  const writeRational = (num: number, den: number) => {
    const b = Buffer.alloc(8);
    b.writeUInt32LE(num, 0);
    b.writeUInt32LE(den, 4);
    return b;
  };

  const ifd0Entries: Array<{ tag: number; type: number; count: number; valueOrOffset: number }> = [];
  const dataBlocks: Buffer[] = [];
  const exifEntries: Array<{ tag: number; type: number; count: number; valueOrOffset: number }> = [];
  const gpsEntries: Array<{ tag: number; type: number; count: number; valueOrOffset: number }> = [];

  const ifd0Count = (options.make ? 1 : 0) + (options.model ? 1 : 0) + 1 + (options.lat !== undefined ? 1 : 0);
  const ifd0Size = 2 + ifd0Count * 12 + 4;
  offset += ifd0Size;

  const exifCount = (options.dateTimeOriginal ? 1 : 0) + (options.iso !== undefined ? 1 : 0);
  const exifOffset = offset;
  const exifSize = 2 + exifCount * 12 + 4;
  offset += exifSize;

  const gpsCount = options.lat !== undefined && options.lon !== undefined ? 4 : 0;
  const gpsOffset = offset;
  const gpsSize = gpsCount > 0 ? 2 + gpsCount * 12 + 4 : 0;
  offset += gpsSize;

  const allocData = (buf: Buffer): number => {
    const ptr = offset;
    dataBlocks.push(buf);
    offset += buf.length;
    return ptr;
  };

  if (options.make) {
    const buf = strBytes(options.make);
    ifd0Entries.push({ tag: 0x010f, type: 2, count: buf.length, valueOrOffset: allocData(buf) });
  }
  if (options.model) {
    const buf = strBytes(options.model);
    ifd0Entries.push({ tag: 0x0110, type: 2, count: buf.length, valueOrOffset: allocData(buf) });
  }
  ifd0Entries.push({ tag: 0x8769, type: 4, count: 1, valueOrOffset: exifOffset });
  if (gpsCount > 0) {
    ifd0Entries.push({ tag: 0x8825, type: 4, count: 1, valueOrOffset: gpsOffset });
  }

  if (options.dateTimeOriginal) {
    const buf = strBytes(options.dateTimeOriginal);
    exifEntries.push({ tag: 0x9003, type: 2, count: buf.length, valueOrOffset: allocData(buf) });
  }
  if (options.iso !== undefined) {
    exifEntries.push({ tag: 0x8827, type: 3, count: 1, valueOrOffset: options.iso });
  }

  if (gpsCount > 0 && options.lat !== undefined && options.lon !== undefined) {
    const toDms = (deg: number) => {
      const abs = Math.abs(deg);
      const d = Math.floor(abs);
      const mFloat = (abs - d) * 60;
      const m = Math.floor(mFloat);
      const s = Math.round((mFloat - m) * 60 * 100);
      return Buffer.concat([writeRational(d, 1), writeRational(m, 1), writeRational(s, 100)]);
    };
    const latRef = Buffer.from(options.lat >= 0 ? 'N\0\0\0' : 'S\0\0\0', 'ascii');
    const lonRef = Buffer.from(options.lon >= 0 ? 'E\0\0\0' : 'W\0\0\0', 'ascii');
    gpsEntries.push({ tag: 0x0001, type: 2, count: 2, valueOrOffset: latRef.readUInt32LE(0) });
    gpsEntries.push({ tag: 0x0002, type: 5, count: 3, valueOrOffset: allocData(toDms(options.lat)) });
    gpsEntries.push({ tag: 0x0003, type: 2, count: 2, valueOrOffset: lonRef.readUInt32LE(0) });
    gpsEntries.push({ tag: 0x0004, type: 5, count: 3, valueOrOffset: allocData(toDms(options.lon)) });
  }

  const encodeIfd = (entries: typeof ifd0Entries) => {
    const buf = Buffer.alloc(2 + entries.length * 12 + 4);
    buf.writeUInt16LE(entries.length, 0);
    entries.forEach((e, idx) => {
      const base = 2 + idx * 12;
      buf.writeUInt16LE(e.tag, base);
      buf.writeUInt16LE(e.type, base + 2);
      buf.writeUInt32LE(e.count, base + 4);
      buf.writeUInt32LE(e.valueOrOffset, base + 8);
    });
    buf.writeUInt32LE(0, 2 + entries.length * 12);
    return buf;
  };

  const tiffHeader = Buffer.from([0x49, 0x49, 0x2a, 0x00, 0x08, 0x00, 0x00, 0x00]);
  chunks.push(tiffHeader, encodeIfd(ifd0Entries), encodeIfd(exifEntries));
  if (gpsCount > 0) chunks.push(encodeIfd(gpsEntries));
  chunks.push(...dataBlocks);

  const tiffPayload = Buffer.concat(chunks);
  const app1Header = Buffer.alloc(10);
  app1Header.writeUInt16BE(0xffe1, 0);
  app1Header.writeUInt16BE(tiffPayload.length + 8, 2);
  app1Header.write('Exif\0\0', 4, 'ascii');

  return Buffer.concat([
    Buffer.from([0xff, 0xd8]),
    app1Header,
    tiffPayload,
    Buffer.from([0xff, 0xd9]),
  ]);
}

describe('OfflineReverseGeocoder', () => {
  it('resolves valid GPS coordinates offline without network calls', () => {
    const geocoder = new OfflineReverseGeocoder();

    const sf = geocoder.lookup(37.7749, -122.4194);
    expect(sf.isUnknown).toBe(false);
    expect(sf.country).toBe('US');
    expect(sf.city).toContain('San Francisco');

    const tokyo = geocoder.lookup(35.6762, 139.6503);
    expect(tokyo.isUnknown).toBe(false);
    expect(tokyo.country).toBe('JP');
  });

  it('handles missing, invalid, and marine/remote coordinates gracefully', () => {
    const geocoder = new OfflineReverseGeocoder();
    expect(geocoder.lookup(null, null)).toEqual(UNKNOWN_LOCATION);
    expect(geocoder.lookup(Number.NaN, 10)).toEqual(UNKNOWN_LOCATION);
    expect(geocoder.lookup(120, 10)).toEqual(UNKNOWN_LOCATION);
    expect(geocoder.lookup(0, -160)).toEqual(UNKNOWN_LOCATION);
  });

  it('performs large batch lookups quickly (ICLOUDMOVE-21: failed when other processes used the CPU)', () => {
    const geocoder = new OfflineReverseGeocoder();
    geocoder.lookup(37.7749, -122.4194);

    const start = process.cpuUsage();
    for (let i = 0; i < 5_000; i += 1) {
      geocoder.lookup(37.7 + (i % 10) * 0.01, -122.4 - (i % 10) * 0.01);
    }
    const { user, system } = process.cpuUsage(start);
    expect((user + system) / 1000).toBeLessThan(1000);
  });
});

describe('extractMediaMetadata', () => {
  it('extracts EXIF timestamp, camera info, ISO, and GPS without modifying the file', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'icloud-mover-meta-'));
    tempDirs.push(dir);
    const filePath = path.join(dir, 'sample.jpg');
    const bytes = buildSyntheticExifJpeg({
      dateTimeOriginal: '2025:08:15 10:30:00',
      make: 'Apple',
      model: 'iPhone 16 Pro',
      iso: 200,
      lat: 51.5074,
      lon: -0.1278,
    });
    await fs.writeFile(filePath, bytes);
    const beforeStat = await fs.stat(filePath);

    const metadata = await extractMediaMetadata(filePath);
    const afterStat = await fs.stat(filePath);

    expect(afterStat.mtimeMs).toBe(beforeStat.mtimeMs);
    expect(metadata.timestampSource).toBe('exif');
    expect(metadata.createdAt.startsWith('2025-08-15')).toBe(true);
    expect(metadata.cameraMake).toBe('Apple');
    expect(metadata.cameraModel).toBe('iPhone 16 Pro');
    expect(metadata.iso).toBe(200);
    expect(metadata.gps).not.toBeNull();
    expect(metadata.location.country).toBe('GB');
    expect(metadata.location.isUnknown).toBe(false);
  });

  it('falls back to filesystem timestamps for invalid EXIF dates and missing EXIF', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'icloud-mover-fallback-'));
    tempDirs.push(dir);

    const invalidDatePath = path.join(dir, 'invalid-date.jpg');
    await fs.writeFile(
      invalidDatePath,
      buildSyntheticExifJpeg({ dateTimeOriginal: '0000:00:00 00:00:00' }),
    );
    const plainPath = path.join(dir, 'plain.bin');
    await fs.writeFile(plainPath, Buffer.from('not-an-image'));

    const [invalidMeta, plainMeta] = await extractMetadataBatch([invalidDatePath, plainPath]);
    expect(invalidMeta.timestampSource).toBe('filesystem');
    expect(invalidMeta.location).toEqual(UNKNOWN_LOCATION);
    expect(plainMeta.timestampSource).toBe('filesystem');
    expect(plainMeta.gps).toBeNull();
  });
});
