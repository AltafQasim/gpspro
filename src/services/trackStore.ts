import AsyncStorage from '@react-native-async-storage/async-storage';
import { Platform } from 'react-native';

import { AuthStore } from './authStore';

export interface StoredTrackPoint {
  lat: number;
  lon: number;
  time: string;
  speedKnots?: number;
}

export interface StoredTrackItem {
  id: number;
  name: string;
  color: string;
  pointsCount: number;
  distanceKm: number;
  date: string;
  duration?: string;
  avgSpeedKnots?: number;
  points?: StoredTrackPoint[];
}

const STORAGE_KEY_PREFIX = 'gpspro_tracks_v1_';

let currentUserId: string | null = null;
let tracksList: StoredTrackItem[] = [];
let initializedForUser: string | null = null;
const listeners = new Set<(list: StoredTrackItem[]) => void>();

function storageKey(userId?: string | null): string {
  return `${STORAGE_KEY_PREFIX}${userId || 'guest'}`;
}

function notify() {
  const snapshot = [...tracksList];
  listeners.forEach((fn) => fn(snapshot));
}

async function persist(userId: string | null, list: StoredTrackItem[]): Promise<void> {
  if (Platform.OS === 'web' && typeof window === 'undefined') return;
  try {
    await AsyncStorage.setItem(storageKey(userId), JSON.stringify(list));
  } catch {
    // Ignore storage quota issues safely
  }
}

export class TrackStore {
  static async initForUser(userId: string | null): Promise<StoredTrackItem[]> {
    currentUserId = userId;
    initializedForUser = userId || 'guest';

    if (Platform.OS === 'web' && typeof window === 'undefined') {
      tracksList = [];
      notify();
      return [];
    }

    try {
      const saved = await AsyncStorage.getItem(storageKey(userId));
      if (saved) {
        const parsed = JSON.parse(saved);
        tracksList = Array.isArray(parsed) ? parsed : [];
      } else {
        tracksList = [];
      }
    } catch {
      tracksList = [];
    }

    notify();
    return [...tracksList];
  }

  static async ensureInitialized(): Promise<StoredTrackItem[]> {
    const activeUid = AuthStore.getUserId();
    const targetKey = activeUid || 'guest';
    if (initializedForUser !== targetKey) {
      return this.initForUser(activeUid);
    }
    return [...tracksList];
  }

  static getTracks(): StoredTrackItem[] {
    return [...tracksList];
  }

  static subscribe(fn: (list: StoredTrackItem[]) => void): () => void {
    listeners.add(fn);
    fn([...tracksList]);
    return () => {
      listeners.delete(fn);
    };
  }

  static async addTrack(input: Omit<StoredTrackItem, 'id'>): Promise<StoredTrackItem> {
    const uid = AuthStore.getUserId() ?? currentUserId;
    const nextId = tracksList.reduce((max, t) => Math.max(max, t.id), 0) + 1;
    const item: StoredTrackItem = {
      ...input,
      id: nextId,
    };
    tracksList = [item, ...tracksList];
    notify();
    await persist(uid, tracksList);
    return item;
  }

  static async updateTrack(id: number, partial: Partial<StoredTrackItem>): Promise<void> {
    const uid = AuthStore.getUserId() ?? currentUserId;
    tracksList = tracksList.map((t) => (t.id === id ? { ...t, ...partial } : t));
    notify();
    await persist(uid, tracksList);
  }

  static async deleteTrack(id: number): Promise<void> {
    const uid = AuthStore.getUserId() ?? currentUserId;
    tracksList = tracksList.filter((t) => t.id !== id);
    notify();
    await persist(uid, tracksList);
  }

  static async clearAllTracks(explicitUserId?: string | null): Promise<void> {
    const uid = explicitUserId ?? AuthStore.getUserId() ?? currentUserId;
    tracksList = [];
    notify();
    if (Platform.OS === 'web' && typeof window === 'undefined') return;
    try {
      await AsyncStorage.removeItem(storageKey(uid));
    } catch {
      // Ignore storage error
    }
  }
}
