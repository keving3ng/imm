export interface GpsCoordinates {
  latitude: number;
  longitude: number;
}

export interface GeoLocation {
  country: string;
  region: string;
  city: string;
  distanceKm: number | null;
  isUnknown: boolean;
}

export type TimestampSource = 'exif' | 'quicktime' | 'filesystem';

export interface MediaMetadata {
  filePath: string;
  createdAt: string;
  timestampSource: TimestampSource;
  cameraMake: string | null;
  cameraModel: string | null;
  iso: number | null;
  lens: string | null;
  gps: GpsCoordinates | null;
  location: GeoLocation;
}
