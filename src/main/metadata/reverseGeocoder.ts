import cities from 'all-the-cities';
import type { GeoLocation } from '../../shared/metadata';

interface CityRecord {
  name: string;
  country: string;
  adminCode: string;
  lat: number;
  lon: number;
}

export const UNKNOWN_LOCATION: GeoLocation = {
  country: 'Unknown',
  region: 'Unknown',
  city: 'Unknown Location',
  distanceKm: null,
  isUnknown: true,
};

const EARTH_RADIUS_KM = 6371;
const DEG_TO_RAD = Math.PI / 180;

function haversineKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const dLat = (lat2 - lat1) * DEG_TO_RAD;
  const dLon = (lon2 - lon1) * DEG_TO_RAD;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(lat1 * DEG_TO_RAD) * Math.cos(lat2 * DEG_TO_RAD) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
  return 2 * EARTH_RADIUS_KM * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function cellKey(latBucket: number, lonBucket: number): number {
  return (latBucket + 180) * 1000 + (lonBucket + 360);
}

export class OfflineReverseGeocoder {
  private grid: Map<number, CityRecord[]> | null = null;
  private readonly maxDistanceKm: number;

  constructor(maxDistanceKm = 150) {
    this.maxDistanceKm = maxDistanceKm;
  }

  private ensureIndex(): Map<number, CityRecord[]> {
    if (this.grid) return this.grid;

    const index = new Map<number, CityRecord[]>();
    for (let i = 0; i < cities.length; i += 1) {
      const entry = cities[i];
      const [lon, lat] = entry.loc.coordinates;
      const key = cellKey(Math.floor(lat), Math.floor(lon));
      const record: CityRecord = {
        name: entry.name,
        country: entry.country,
        adminCode: entry.adminCode || '',
        lat,
        lon,
      };
      const bucket = index.get(key);
      if (bucket) {
        bucket.push(record);
      } else {
        index.set(key, [record]);
      }
    }

    this.grid = index;
    return index;
  }

  lookup(latitude: number | null | undefined, longitude: number | null | undefined): GeoLocation {
    if (
      typeof latitude !== 'number' ||
      typeof longitude !== 'number' ||
      !Number.isFinite(latitude) ||
      !Number.isFinite(longitude) ||
      latitude < -90 ||
      latitude > 90 ||
      longitude < -180 ||
      longitude > 180
    ) {
      return { ...UNKNOWN_LOCATION };
    }

    const index = this.ensureIndex();
    const baseLat = Math.floor(latitude);
    const baseLon = Math.floor(longitude);

    let bestCity: CityRecord | null = null;
    let bestDistance = Number.POSITIVE_INFINITY;

    for (let dLat = -2; dLat <= 2; dLat += 1) {
      for (let dLon = -2; dLon <= 2; dLon += 1) {
        const bucket = index.get(cellKey(baseLat + dLat, baseLon + dLon));
        if (!bucket) continue;
        for (let i = 0; i < bucket.length; i += 1) {
          const city = bucket[i];
          const dist = haversineKm(latitude, longitude, city.lat, city.lon);
          if (dist < bestDistance) {
            bestDistance = dist;
            bestCity = city;
          }
        }
      }
    }

    if (!bestCity || bestDistance > this.maxDistanceKm) {
      return { ...UNKNOWN_LOCATION };
    }

    return {
      country: bestCity.country,
      region: bestCity.adminCode || bestCity.country,
      city: bestCity.name,
      distanceKm: Math.round(bestDistance * 100) / 100,
      isUnknown: false,
    };
  }
}
