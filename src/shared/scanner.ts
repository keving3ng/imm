export type MediaType = 'photo' | 'video' | 'live-photo' | 'raw';

export type CloudStatus = 'local' | 'cloud-only';

export interface MediaAsset {
  uuid: string;
  filename: string;
  mediaType: MediaType;
  cloudStatus: CloudStatus;
  localPath: string | null;
  pairedVideoPath: string | null;
  sidecarFiles: string[];
  editedFiles: string[];
  byteSize: number;
  createdAt: string;
  isFavorite: boolean;
  isBurst: boolean;
  burstUuid: string | null;
  isRaw: boolean;
  hasEdits: boolean;
  albums: string[];
}

export function wallClockTime(timestamp: string): string {
  return timestamp.slice(0, 'YYYY-MM-DDTHH:MM:SS'.length);
}

export interface CatalogBreakdown {
  totalCount: number;
  localCount: number;
  cloudOnlyCount: number;
  totalBytes: number;
  localBytes: number;
  cloudOnlyBytes: number;
  livePhotoCount: number;
  burstCount: number;
  rawCount: number;
  editedCount: number;
}

export interface ScanFilter {
  dateFrom?: string;
  dateTo?: string;
  mediaTypes?: MediaType[];
  favoritesOnly?: boolean;
  albums?: string[];
  cloudStatus?: CloudStatus | 'all';
}

export interface ScanResult {
  libraryPath: string;
  assets: MediaAsset[];
  breakdown: CatalogBreakdown;
  scannedAt: string;
}

export interface RawPhotosRow {
  uuid: string;
  filename: string;
  relativePath: string;
  mediaGroupUuid?: string | null;
  burstUuid?: string | null;
  kind: 'image' | 'video' | 'sidecar' | 'edit';
  byteSize: number;
  createdAt: string;
  isFavorite?: boolean;
  isLocallyAvailable?: boolean;
  hasEdits?: boolean;
  albums?: string[];
}

export interface DownloadResult {
  uuid: string;
  triggered: boolean;
  message: string;
}
