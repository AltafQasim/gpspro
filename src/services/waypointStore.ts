import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Crypto from 'expo-crypto';
import { Platform } from 'react-native';

import { supabase } from '@/lib/supabase';
import { AuthStore } from './authStore';

export interface WaypointItem {
  id: string;
  userId: string;
  name: string;
  latitude: number;
  longitude: number;
  latDeg: string;
  latMin: string;
  latDir: 'N' | 'S';
  lonDeg: string;
  lonMin: string;
  lonDir: 'E' | 'W';
  icon: string;
  distance: string;
  bearing: string;
  depthMeters?: number;
  notes?: string;
  isActiveTarget?: boolean;
  createdAt: string;
  updatedAt: string;
  syncStatus: 'local' | 'synced' | 'pending';
  isDeleted?: boolean;
}

export function dmmToDecimal(
  deg: number | string,
  min: number | string,
  dir: 'N' | 'S' | 'E' | 'W'
): number {
  const d = Math.abs(parseFloat(String(deg)) || 0);
  const m = Math.abs(parseFloat(String(min)) || 0);
  let dec = d + m / 60;
  if (dir === 'S' || dir === 'W') {
    dec = -dec;
  }
  return Number(dec.toFixed(7));
}

export function decimalToDmm(
  dec: number,
  isLatitude: boolean
): { deg: string; min: string; dir: 'N' | 'S' | 'E' | 'W' } {
  const abs = Math.abs(dec);
  const deg = Math.floor(abs).toString();
  const min = ((abs - Math.floor(abs)) * 60).toFixed(3);
  let dir: 'N' | 'S' | 'E' | 'W';
  if (isLatitude) {
    dir = dec >= 0 ? 'N' : 'S';
  } else {
    dir = dec >= 0 ? 'E' : 'W';
  }
  return { deg, min, dir };
}

let allStoredWaypoints: WaypointItem[] = [];
let currentWaypoints: WaypointItem[] = [];
let activeTargetWaypoint: WaypointItem | null = null;
let pendingClearAllAt: string | null = null;
let pushPromise: Promise<boolean> | null = null;
let fullSyncPromise: Promise<boolean> | null = null;

const waypointListeners = new Set<(list: WaypointItem[]) => void>();
const targetListeners = new Set<(target: WaypointItem | null) => void>();

function storageKeyForUser(userId: string | null): string {
  return `gpspro_waypoints_v3_${userId || 'guest'}`;
}

function clearMarkerKeyForUser(userId: string | null): string {
  return `gpspro_waypoints_clear_v1_${userId || 'guest'}`;
}

function refreshActiveLists() {
  currentWaypoints = allStoredWaypoints.filter((w) => !w.isDeleted);
  activeTargetWaypoint = currentWaypoints.find((w) => w.isActiveTarget) || null;
}

function notifyWaypoints() {
  waypointListeners.forEach((fn) => {
    try {
      fn(currentWaypoints);
    } catch {
      // Ignore listener errors
    }
  });
}

function notifyTarget() {
  targetListeners.forEach((fn) => {
    try {
      fn(activeTargetWaypoint);
    } catch {
      // Ignore listener errors
    }
  });
}

async function persistLocalWaypoints(userId: string | null, list: WaypointItem[]) {
  if (Platform.OS === 'web' && typeof window === 'undefined') return;
  try {
    await AsyncStorage.setItem(storageKeyForUser(userId), JSON.stringify(list));
  } catch {
    // Ignore storage quota errors
  }
}

async function persistClearMarker(userId: string | null, clearedAt: string | null) {
  if (Platform.OS === 'web' && typeof window === 'undefined') return;
  try {
    if (clearedAt) {
      await AsyncStorage.setItem(clearMarkerKeyForUser(userId), clearedAt);
    } else {
      await AsyncStorage.removeItem(clearMarkerKeyForUser(userId));
    }
  } catch {
    // Ignore storage errors
  }
}

function toDbRow(wp: WaypointItem, userId: string) {
  return {
    id: wp.id,
    user_id: userId,
    name: wp.name,
    latitude: wp.latitude,
    longitude: wp.longitude,
    lat_deg: wp.latDeg,
    lat_min: wp.latMin,
    lat_dir: wp.latDir,
    lon_deg: wp.lonDeg,
    lon_min: wp.lonMin,
    lon_dir: wp.lonDir,
    icon: wp.icon || '📍',
    depth_meters: wp.depthMeters ?? null,
    notes: wp.notes ?? null,
    is_active_target: Boolean(wp.isActiveTarget),
    is_deleted: Boolean(wp.isDeleted),
    created_at: wp.createdAt,
    updated_at: wp.updatedAt,
  };
}

function fromDbRow(row: any): WaypointItem {
  return {
    id: row.id,
    userId: row.user_id,
    name: row.name,
    latitude: Number(row.latitude),
    longitude: Number(row.longitude),
    latDeg: String(row.lat_deg),
    latMin: String(row.lat_min),
    latDir: row.lat_dir === 'S' ? 'S' : 'N',
    lonDeg: String(row.lon_deg),
    lonMin: String(row.lon_min),
    lonDir: row.lon_dir === 'W' ? 'W' : 'E',
    icon: row.icon || '📍',
    distance: '0.00 Mi',
    bearing: '000°',
    depthMeters:
      row.depth_meters !== null && row.depth_meters !== undefined
        ? Number(row.depth_meters)
        : undefined,
    notes: row.notes || undefined,
    isActiveTarget: Boolean(row.is_active_target),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    syncStatus: 'synced',
    isDeleted: Boolean(row.is_deleted),
  };
}

export function hasPendingWaypointSync(): boolean {
  return Boolean(pendingClearAllAt) || allStoredWaypoints.some((w) => w.syncStatus !== 'synced');
}

export function getPendingWaypointSyncCount(): number {
  const pendingItems = allStoredWaypoints.filter((w) => w.syncStatus !== 'synced').length;
  return pendingItems + (pendingClearAllAt ? 1 : 0);
}

export async function pushPendingWaypoints(explicitUserId?: string | null): Promise<boolean> {
  const userId = explicitUserId ?? AuthStore.getUserId();
  if (!userId) return false;

  if (pushPromise) return pushPromise;

  pushPromise = (async () => {
    try {
      // 1. Flush pending clear-all marker first so older cloud items stay deleted
      if (pendingClearAllAt) {
        const clearTimestamp = pendingClearAllAt;
        const { error: clearErr } = await supabase
          .from('waypoints')
          .update({
            is_deleted: true,
            is_active_target: false,
            updated_at: clearTimestamp,
          })
          .eq('user_id', userId)
          .lte('created_at', clearTimestamp);

        if (clearErr) {
          return false;
        }
        pendingClearAllAt = null;
        await persistClearMarker(userId, null);
      }

      // 2. Push all pending local mutations (adds, edits, active-target switches, and deletes)
      const pendingItems = allStoredWaypoints.filter((w) => w.syncStatus !== 'synced');
      if (pendingItems.length === 0) {
        return true;
      }

      const pushedVersions = new Map<string, string>(
        pendingItems.map((w) => [w.id, w.updatedAt])
      );

      const { error } = await supabase
        .from('waypoints')
        .upsert(
          pendingItems.map((w) => toDbRow(w, userId)),
          { onConflict: 'id' }
        );

      if (error) {
        return false;
      }

      // Mark only items whose updatedAt has not changed since the upsert started, and prune synced tombstones
      allStoredWaypoints = allStoredWaypoints
        .map((item) => {
          const pushedAt = pushedVersions.get(item.id);
          if (pushedAt && item.updatedAt === pushedAt) {
            return { ...item, syncStatus: 'synced' as const };
          }
          return item;
        })
        .filter((item) => !(item.isDeleted && item.syncStatus === 'synced'));

      refreshActiveLists();
      await persistLocalWaypoints(userId, allStoredWaypoints);
      notifyWaypoints();
      notifyTarget();
      return true;
    } catch {
      return false;
    } finally {
      pushPromise = null;
    }
  })();

  return pushPromise;
}

export async function syncWaypointsWithCloud(explicitUserId?: string | null): Promise<boolean> {
  const userId = explicitUserId ?? AuthStore.getUserId();
  if (!userId) return false;

  if (fullSyncPromise) return fullSyncPromise;

  fullSyncPromise = (async () => {
    try {
      // Never pull & overwrite local state if pending offline mutations failed to push
      const pushed = await pushPendingWaypoints(userId);
      if (!pushed) {
        return false;
      }

      const { data, error } = await supabase
        .from('waypoints')
        .select('*')
        .eq('user_id', userId)
        .eq('is_deleted', false)
        .order('created_at', { ascending: false });

      if (error || !Array.isArray(data)) {
        return false;
      }

      // Preserve any local mutations made while the fetch request was in flight
      const inFlightPending = new Map<string, WaypointItem>(
        allStoredWaypoints
          .filter((w) => w.syncStatus !== 'synced')
          .map((w) => [w.id, w])
      );

      const merged: WaypointItem[] = data.map((row) => {
        const remote = fromDbRow(row);
        const localOverride = inFlightPending.get(remote.id);
        if (localOverride) {
          inFlightPending.delete(remote.id);
          return localOverride;
        }
        return remote;
      });

      inFlightPending.forEach((pendingNewItem) => {
        merged.unshift(pendingNewItem);
      });

      allStoredWaypoints = merged;
      refreshActiveLists();
      await persistLocalWaypoints(userId, allStoredWaypoints);
      notifyWaypoints();
      notifyTarget();
      return true;
    } catch {
      return false;
    } finally {
      fullSyncPromise = null;
    }
  })();

  return fullSyncPromise;
}

export async function initWaypointsForUser(userId: string | null): Promise<void> {
  if (!userId) {
    allStoredWaypoints = [];
    currentWaypoints = [];
    activeTargetWaypoint = null;
    pendingClearAllAt = null;
    notifyWaypoints();
    notifyTarget();
    return;
  }

  // 1. Load offline cache (including pending tombstones & clear-all marker) immediately
  let cachedList: WaypointItem[] = [];
  let savedClearAt: string | null = null;
  if (!(Platform.OS === 'web' && typeof window === 'undefined')) {
    try {
      const [saved, clearAt] = await Promise.all([
        AsyncStorage.getItem(storageKeyForUser(userId)),
        AsyncStorage.getItem(clearMarkerKeyForUser(userId)),
      ]);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) {
          cachedList = parsed;
        }
      }
      savedClearAt = clearAt;
    } catch {
      cachedList = [];
      savedClearAt = null;
    }
  }

  pendingClearAllAt = savedClearAt;
  allStoredWaypoints = cachedList;
  refreshActiveLists();
  notifyWaypoints();
  notifyTarget();

  // 2. Push pending offline mutations first, then fetch latest from Supabase
  await syncWaypointsWithCloud(userId);
}

export function getWaypoints(): WaypointItem[] {
  return currentWaypoints;
}

export function setGlobalWaypoints(list: WaypointItem[]) {
  const userId = AuthStore.getUserId();
  const now = new Date().toISOString();

  const nextIds = new Set(list.map((w) => w.id));
  const preservedTombstones = allStoredWaypoints
    .filter((w) => !nextIds.has(w.id))
    .map((w) => ({
      ...w,
      isDeleted: true,
      isActiveTarget: false,
      updatedAt: w.isDeleted ? w.updatedAt : now,
      syncStatus: 'pending' as const,
    }));

  const updatedActive = list.map((wp) => {
    const lat = wp.latitude ?? dmmToDecimal(wp.latDeg, wp.latMin, wp.latDir);
    const lon = wp.longitude ?? dmmToDecimal(wp.lonDeg, wp.lonMin, wp.lonDir);
    return {
      ...wp,
      latitude: lat,
      longitude: lon,
      userId: userId || wp.userId || '',
      updatedAt: now,
      syncStatus: 'pending' as const,
      isDeleted: false,
    };
  });

  allStoredWaypoints = [...updatedActive, ...preservedTombstones];
  refreshActiveLists();
  void persistLocalWaypoints(userId, allStoredWaypoints);
  notifyWaypoints();
  notifyTarget();
  if (userId) {
    void pushPendingWaypoints(userId);
  }
}

export function addWaypoint(
  wp: Omit<
    WaypointItem,
    'id' | 'createdAt' | 'updatedAt' | 'syncStatus' | 'userId' | 'latitude' | 'longitude'
  > & {
    latitude?: number;
    longitude?: number;
  }
): WaypointItem {
  const now = new Date().toISOString();
  const userId = AuthStore.getUserId() || '';
  const lat = wp.latitude ?? dmmToDecimal(wp.latDeg, wp.latMin, wp.latDir);
  const lon = wp.longitude ?? dmmToDecimal(wp.lonDeg, wp.lonMin, wp.lonDir);

  const item: WaypointItem = {
    ...wp,
    id: Crypto.randomUUID(),
    userId,
    latitude: lat,
    longitude: lon,
    createdAt: now,
    updatedAt: now,
    syncStatus: 'pending',
    isDeleted: false,
  };

  allStoredWaypoints = [item, ...allStoredWaypoints];
  refreshActiveLists();
  void persistLocalWaypoints(userId || null, allStoredWaypoints);
  notifyWaypoints();
  if (userId) {
    void pushPendingWaypoints(userId);
  }

  return item;
}

export function updateWaypoint(id: string, partial: Partial<WaypointItem>): boolean {
  const userId = AuthStore.getUserId();
  let updatedItem: WaypointItem | null = null;

  allStoredWaypoints = allStoredWaypoints.map((wp) => {
    if (wp.id === id && !wp.isDeleted) {
      const next: WaypointItem = {
        ...wp,
        ...partial,
        updatedAt: new Date().toISOString(),
        syncStatus: 'pending',
      };
      if (partial.latDeg || partial.latMin || partial.latDir) {
        next.latitude = dmmToDecimal(next.latDeg, next.latMin, next.latDir);
      }
      if (partial.lonDeg || partial.lonMin || partial.lonDir) {
        next.longitude = dmmToDecimal(next.lonDeg, next.lonMin, next.lonDir);
      }
      updatedItem = next;
      return next;
    }
    return wp;
  });

  if (updatedItem) {
    refreshActiveLists();
    void persistLocalWaypoints(userId, allStoredWaypoints);
    notifyWaypoints();
    notifyTarget();
    if (userId) {
      void pushPendingWaypoints(userId);
    }
    return true;
  }
  return false;
}

export function deleteWaypoint(id: string): boolean {
  const userId = AuthStore.getUserId();
  const target = allStoredWaypoints.find((wp) => wp.id === id && !wp.isDeleted);
  if (!target) return false;

  const now = new Date().toISOString();
  allStoredWaypoints = allStoredWaypoints.map((wp) =>
    wp.id === id
      ? {
          ...wp,
          isDeleted: true,
          isActiveTarget: false,
          updatedAt: now,
          syncStatus: 'pending' as const,
        }
      : wp
  );

  refreshActiveLists();
  void persistLocalWaypoints(userId, allStoredWaypoints);
  notifyWaypoints();
  notifyTarget();

  if (userId) {
    void pushPendingWaypoints(userId);
  }

  return true;
}

export function clearAllWaypoints(): void {
  const userId = AuthStore.getUserId();
  const now = new Date().toISOString();

  allStoredWaypoints = allStoredWaypoints.map((wp) => ({
    ...wp,
    isDeleted: true,
    isActiveTarget: false,
    updatedAt: wp.isDeleted ? wp.updatedAt : now,
    syncStatus: 'pending' as const,
  }));
  pendingClearAllAt = now;

  refreshActiveLists();
  void persistLocalWaypoints(userId, allStoredWaypoints);
  void persistClearMarker(userId, now);
  notifyWaypoints();
  notifyTarget();

  if (userId) {
    void pushPendingWaypoints(userId);
  }
}

export function subscribeWaypoints(fn: (list: WaypointItem[]) => void): () => void {
  waypointListeners.add(fn);
  return () => {
    waypointListeners.delete(fn);
  };
}

export function getActiveTarget(): WaypointItem | null {
  return activeTargetWaypoint;
}

export function setActiveTarget(wp: WaypointItem | null) {
  const userId = AuthStore.getUserId();
  const now = new Date().toISOString();
  const nextTargetId = wp ? wp.id : null;

  allStoredWaypoints = allStoredWaypoints.map((item) => {
    if (item.isDeleted) return item;
    const shouldBeActive = nextTargetId !== null && item.id === nextTargetId;
    if (Boolean(item.isActiveTarget) !== shouldBeActive) {
      return {
        ...item,
        isActiveTarget: shouldBeActive,
        updatedAt: now,
        syncStatus: 'pending' as const,
      };
    }
    return item;
  });

  refreshActiveLists();
  void persistLocalWaypoints(userId, allStoredWaypoints);
  notifyWaypoints();
  notifyTarget();

  if (userId) {
    void pushPendingWaypoints(userId);
  }
}

export function subscribeActiveTarget(fn: (target: WaypointItem | null) => void): () => void {
  targetListeners.add(fn);
  return () => {
    targetListeners.delete(fn);
  };
}

export function exportWaypointsForCloudSync(): WaypointItem[] {
  const userId = AuthStore.getUserId() || '';
  return currentWaypoints.map((wp) => ({
    ...wp,
    userId: userId || wp.userId,
    updatedAt: new Date().toISOString(),
  }));
}
