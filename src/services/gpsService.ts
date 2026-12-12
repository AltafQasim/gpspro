import * as Location from 'expo-location';
import { Platform } from 'react-native';

export interface LocationTelemetry {
  latitude: number;
  longitude: number;
  speedKnots: number;
  altitude?: number;
  accuracy?: number;
  latFormatted: string;
  lonFormatted: string;
}

export type HeadingCallback = (heading: number) => void;
export type LocationCallback = (telemetry: LocationTelemetry) => void;

// Format decimal latitude to Nautical DDM (Degrees & Decimal Minutes)
export function formatNauticalLat(lat: number): string {
  const dir = lat >= 0 ? 'N' : 'S';
  const abs = Math.abs(lat);
  const deg = Math.floor(abs);
  const min = ((abs - deg) * 60).toFixed(3);
  return `${dir} ${deg}° ${min}'`;
}

// Format decimal longitude to Nautical DDM (Degrees & Decimal Minutes)
export function formatNauticalLon(lon: number): string {
  const dir = lon >= 0 ? 'E' : 'W';
  const abs = Math.abs(lon);
  const deg = Math.floor(abs);
  const min = ((abs - deg) * 60).toFixed(3);
  return `${dir} ${deg}° ${min}'`;
}

// Calculate Nautical Miles & Bearing between two GPS points
export function calculateNavDistanceAndBearing(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number
): { distanceNmi: string; bearing: number } {
  const R = 3440.065; // Earth radius in nautical miles
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const radLat1 = (lat1 * Math.PI) / 180;
  const radLat2 = (lat2 * Math.PI) / 180;

  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(radLat1) * Math.cos(radLat2) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  const dist = R * c;

  const y = Math.sin(dLon) * Math.cos(radLat2);
  const x =
    Math.cos(radLat1) * Math.sin(radLat2) -
    Math.sin(radLat1) * Math.cos(radLat2) * Math.cos(dLon);
  let bearing = (Math.atan2(y, x) * 180) / Math.PI;
  bearing = ((bearing % 360) + 360) % 360;

  return {
    distanceNmi: dist.toFixed(2) + ' NM',
    bearing: Math.round(bearing) % 360,
  };
}

// Calculate distance in Kilometers between two lat/lon coordinates (Haversine formula)
export function calculateDistanceKm(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number
): number {
  const R = 6371; // Earth radius in km
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const radLat1 = (lat1 * Math.PI) / 180;
  const radLat2 = (lat2 * Math.PI) / 180;

  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(radLat1) * Math.cos(radLat2) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return parseFloat((R * c).toFixed(1));
}

export class GpsService {
  private static posSubscription: Location.LocationSubscription | null = null;
  private static headingSubscription: Location.LocationSubscription | null = null;
  private static webOrientationHandler: any = null;
  private static ecoMode: boolean = false;
  private static lastTelemetry: LocationTelemetry | null = null;
  private static lastHeading: number | null = null;

  private static locationListeners = new Set<LocationCallback>();
  private static headingListeners = new Set<HeadingCallback>();
  private static posStartPromise: Promise<boolean> | null = null;
  private static headingStartPromise: Promise<boolean> | null = null;

  static getLastTelemetry(): LocationTelemetry | null {
    return this.lastTelemetry;
  }

  static getLastHeading(): number | null {
    return this.lastHeading;
  }

  static async getCurrentLocationAsync(): Promise<LocationTelemetry | null> {
    if (this.lastTelemetry) return this.lastTelemetry;
    try {
      const loc = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
      const lat = loc.coords.latitude;
      const lon = loc.coords.longitude;
      const speedKnots =
        loc.coords.speed !== null && loc.coords.speed >= 0
          ? parseFloat((loc.coords.speed * 1.94384).toFixed(1))
          : 0;
      const tele: LocationTelemetry = {
        latitude: lat,
        longitude: lon,
        speedKnots,
        altitude: loc.coords.altitude !== null ? Math.round(loc.coords.altitude) : undefined,
        accuracy: loc.coords.accuracy !== null ? Math.round(loc.coords.accuracy) : undefined,
        latFormatted: formatNauticalLat(lat),
        lonFormatted: formatNauticalLon(lon),
      };
      this.lastTelemetry = tele;
      return tele;
    } catch {
      return null;
    }
  }

  // Sea Eco Mode / Battery Optimization
  static setEcoMode(enabled: boolean) {
    this.ecoMode = enabled;
  }

  static isEcoMode(): boolean {
    return this.ecoMode;
  }

  // Request Foreground Location Permissions
  static async requestPermissions(): Promise<Location.PermissionStatus> {
    try {
      const { status } = await Location.requestForegroundPermissionsAsync();
      return status;
    } catch {
      return Location.PermissionStatus.DENIED;
    }
  }

  // Check current permission status
  static async checkPermissions(): Promise<Location.PermissionStatus> {
    try {
      const { status } = await Location.getForegroundPermissionsAsync();
      return status;
    } catch {
      return Location.PermissionStatus.UNDETERMINED;
    }
  }

  private static notifyLocationListeners(telemetry: LocationTelemetry) {
    this.lastTelemetry = telemetry;
    this.locationListeners.forEach((fn) => {
      try {
        fn(telemetry);
      } catch {
        // Ignore subscriber errors
      }
    });
  }

  private static notifyHeadingListeners(rawH: number) {
    const normalized = ((rawH % 360) + 360) % 360;
    this.lastHeading = normalized;
    this.headingListeners.forEach((fn) => {
      try {
        fn(normalized);
      } catch {
        // Ignore subscriber errors
      }
    });
  }

  private static async ensureLocationWatch(): Promise<boolean> {
    if (this.posSubscription) return true;
    if (this.posStartPromise) return this.posStartPromise;

    this.posStartPromise = (async () => {
      // Seed immediately with last known / balanced position so UI never stalls at 0.00
      if (!this.lastTelemetry && Platform.OS !== 'web') {
        void Location.getLastKnownPositionAsync()
          .then((lastLoc) => {
            if (lastLoc && !this.lastTelemetry && this.locationListeners.size > 0) {
              const lat = lastLoc.coords.latitude;
              const lon = lastLoc.coords.longitude;
              const speedKnots =
                lastLoc.coords.speed !== null && lastLoc.coords.speed >= 0
                  ? parseFloat((lastLoc.coords.speed * 1.94384).toFixed(1))
                  : 0;
              this.notifyLocationListeners({
                latitude: lat,
                longitude: lon,
                speedKnots,
                altitude: lastLoc.coords.altitude !== null ? Math.round(lastLoc.coords.altitude) : undefined,
                accuracy: lastLoc.coords.accuracy !== null ? Math.round(lastLoc.coords.accuracy) : undefined,
                latFormatted: formatNauticalLat(lat),
                lonFormatted: formatNauticalLon(lon),
              });
            }
          })
          .catch(() => undefined);

        void Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced })
          .then((curLoc) => {
            if (curLoc && !this.lastTelemetry && this.locationListeners.size > 0) {
              const lat = curLoc.coords.latitude;
              const lon = curLoc.coords.longitude;
              const speedKnots =
                curLoc.coords.speed !== null && curLoc.coords.speed >= 0
                  ? parseFloat((curLoc.coords.speed * 1.94384).toFixed(1))
                  : 0;
              this.notifyLocationListeners({
                latitude: lat,
                longitude: lon,
                speedKnots,
                altitude: curLoc.coords.altitude !== null ? Math.round(curLoc.coords.altitude) : undefined,
                accuracy: curLoc.coords.accuracy !== null ? Math.round(curLoc.coords.accuracy) : undefined,
                latFormatted: formatNauticalLat(lat),
                lonFormatted: formatNauticalLon(lon),
              });
            }
          })
          .catch(() => undefined);
      }

      // Balanced accuracy and optimal polling interval saves 50%+ battery out at sea
      const accuracy = this.ecoMode ? Location.Accuracy.Balanced : Location.Accuracy.High;
      const timeInterval = this.ecoMode ? 4500 : 2000;
      const distanceInterval = this.ecoMode ? 5 : 0;

      try {
        this.posSubscription = await Location.watchPositionAsync(
          {
            accuracy,
            timeInterval,
            distanceInterval,
          },
          (loc) => {
            if (this.locationListeners.size === 0) return;
            const lat = loc.coords.latitude;
            const lon = loc.coords.longitude;
            const speedKnots =
              loc.coords.speed !== null && loc.coords.speed >= 0
                ? parseFloat((loc.coords.speed * 1.94384).toFixed(1))
                : 0;

            const altitude = loc.coords.altitude !== null ? Math.round(loc.coords.altitude) : undefined;
            const acc = loc.coords.accuracy !== null ? Math.round(loc.coords.accuracy) : undefined;

            this.notifyLocationListeners({
              latitude: lat,
              longitude: lon,
              speedKnots,
              altitude,
              accuracy: acc,
              latFormatted: formatNauticalLat(lat),
              lonFormatted: formatNauticalLon(lon),
            });
          }
        );
        return true;
      } catch {
        // Web Geolocation Fallback
        if (Platform.OS === 'web' && typeof navigator !== 'undefined' && navigator.geolocation) {
          const watchId = navigator.geolocation.watchPosition(
            (pos) => {
              if (this.locationListeners.size === 0) return;
              const lat = pos.coords.latitude;
              const lon = pos.coords.longitude;
              const speedKnots =
                pos.coords.speed !== null && pos.coords.speed >= 0
                  ? parseFloat((pos.coords.speed * 1.94384).toFixed(1))
                  : 0;
              const altitude = pos.coords.altitude !== null ? Math.round(pos.coords.altitude) : undefined;
              const acc = pos.coords.accuracy !== null ? Math.round(pos.coords.accuracy) : undefined;
              this.notifyLocationListeners({
                latitude: lat,
                longitude: lon,
                speedKnots,
                altitude,
                accuracy: acc,
                latFormatted: formatNauticalLat(lat),
                lonFormatted: formatNauticalLon(lon),
              });
            },
            undefined,
            { enableHighAccuracy: !this.ecoMode }
          );
          this.posSubscription = {
            remove: () => navigator.geolocation.clearWatch(watchId),
          } as any;
          return true;
        }
        return false;
      } finally {
        this.posStartPromise = null;
      }
    })();

    return this.posStartPromise;
  }

  private static async ensureHeadingWatch(): Promise<boolean> {
    if (this.headingSubscription || this.webOrientationHandler) return true;
    if (this.headingStartPromise) return this.headingStartPromise;

    this.headingStartPromise = (async () => {
      try {
        this.headingSubscription = await Location.watchHeadingAsync((headingData) => {
          if (this.headingListeners.size === 0) return;
          // Prefer trueHeading, fallback to magHeading
          const rawH =
            headingData.trueHeading >= 0 ? headingData.trueHeading : headingData.magHeading;
          if (typeof rawH === 'number' && !isNaN(rawH)) {
            this.notifyHeadingListeners(rawH);
          }
        });
        return true;
      } catch {
        // Web DeviceOrientation fallback for browser testing
        if (Platform.OS === 'web' && typeof window !== 'undefined' && 'addEventListener' in window) {
          this.webOrientationHandler = (e: any) => {
            if (this.headingListeners.size === 0) return;
            let h: number | null = null;
            if (typeof e.webkitCompassHeading !== 'undefined') {
              h = e.webkitCompassHeading;
            } else if (e.alpha !== null && typeof e.alpha !== 'undefined') {
              h = (360 - e.alpha) % 360;
            }
            if (h !== null && !isNaN(h)) {
              this.notifyHeadingListeners(h);
            }
          };
          window.addEventListener('deviceorientation', this.webOrientationHandler, true);
          return true;
        }
        return false;
      } finally {
        this.headingStartPromise = null;
      }
    })();

    return this.headingStartPromise;
  }

  // Start Live GPS Location Tracking (ref-counted multi-subscriber)
  static async startLocationTracking(callback: LocationCallback): Promise<() => void> {
    this.locationListeners.add(callback);
    if (this.lastTelemetry) {
      callback(this.lastTelemetry);
    }
    await this.ensureLocationWatch();
    return () => {
      this.locationListeners.delete(callback);
      if (this.locationListeners.size === 0) {
        this.stopLocationTracking();
      }
    };
  }

  // Start Live Mobile Sensor Compass Heading Tracking (ref-counted multi-subscriber)
  static async startHeadingTracking(callback: HeadingCallback): Promise<() => void> {
    this.headingListeners.add(callback);
    if (this.lastHeading !== null) {
      callback(this.lastHeading);
    }
    await this.ensureHeadingWatch();
    return () => {
      this.headingListeners.delete(callback);
      if (this.headingListeners.size === 0) {
        this.stopHeadingTracking();
      }
    };
  }

  static stopLocationTracking() {
    if (this.locationListeners.size > 0) return;
    if (this.posSubscription) {
      this.posSubscription.remove();
      this.posSubscription = null;
    }
  }

  static stopHeadingTracking() {
    if (this.headingListeners.size > 0) return;
    if (this.headingSubscription) {
      this.headingSubscription.remove();
      this.headingSubscription = null;
    }
    if (this.webOrientationHandler && Platform.OS === 'web' && typeof window !== 'undefined') {
      window.removeEventListener('deviceorientation', this.webOrientationHandler, true);
      this.webOrientationHandler = null;
    }
  }

  static stopAll() {
    this.stopLocationTracking();
    this.stopHeadingTracking();
  }
}
