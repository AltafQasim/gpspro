import AsyncStorage from '@react-native-async-storage/async-storage';
import { Platform } from 'react-native';

import { AuthStore } from './authStore';

export interface CatchLogItem {
  id: string;
  species: string;
  weightKg: number;
  time: string;
  date: string;
  coords: string;
  latitude?: number;
  longitude?: number;
  portName: string;
  depthMeters?: number;
  temp: number;
  note: string;
}

const STORAGE_KEY_PREFIX = 'gpspro_catches_v1_';

let currentUserId: string | null = null;
let catchesList: CatchLogItem[] = [];
let initializedForUser: string | null = null;
const listeners = new Set<(list: CatchLogItem[]) => void>();

function storageKey(userId?: string | null): string {
  return `${STORAGE_KEY_PREFIX}${userId || 'guest'}`;
}

function notify() {
  const snapshot = [...catchesList];
  listeners.forEach((fn) => fn(snapshot));
}

async function persist(userId: string | null, list: CatchLogItem[]): Promise<void> {
  if (Platform.OS === 'web' && typeof window === 'undefined') return;
  try {
    await AsyncStorage.setItem(storageKey(userId), JSON.stringify(list));
  } catch {
    // Ignore storage quota issues safely
  }
}

export class CatchLogStore {
  static async initForUser(userId: string | null): Promise<CatchLogItem[]> {
    currentUserId = userId;
    initializedForUser = userId || 'guest';

    if (Platform.OS === 'web' && typeof window === 'undefined') {
      catchesList = [];
      notify();
      return [];
    }

    try {
      const saved = await AsyncStorage.getItem(storageKey(userId));
      if (saved) {
        const parsed = JSON.parse(saved);
        catchesList = Array.isArray(parsed) ? parsed : [];
      } else {
        catchesList = [];
      }
    } catch {
      catchesList = [];
    }

    notify();
    return [...catchesList];
  }

  static async ensureInitialized(): Promise<CatchLogItem[]> {
    const activeUid = AuthStore.getUserId();
    const targetKey = activeUid || 'guest';
    if (initializedForUser !== targetKey) {
      return this.initForUser(activeUid);
    }
    return [...catchesList];
  }

  static getCatches(): CatchLogItem[] {
    return [...catchesList];
  }

  static subscribe(fn: (list: CatchLogItem[]) => void): () => void {
    listeners.add(fn);
    fn([...catchesList]);
    return () => {
      listeners.delete(fn);
    };
  }

  static async addCatch(input: Omit<CatchLogItem, 'id'>): Promise<CatchLogItem> {
    const uid = AuthStore.getUserId() ?? currentUserId;
    const item: CatchLogItem = {
      ...input,
      id: `catch_${Date.now()}_${Math.floor(Math.random() * 1000)}`,
    };
    catchesList = [item, ...catchesList];
    notify();
    await persist(uid, catchesList);
    return item;
  }

  static async deleteCatch(id: string): Promise<void> {
    const uid = AuthStore.getUserId() ?? currentUserId;
    catchesList = catchesList.filter((c) => c.id !== id);
    notify();
    await persist(uid, catchesList);
  }

  static async clearAllCatches(explicitUserId?: string | null): Promise<void> {
    const uid = explicitUserId ?? AuthStore.getUserId() ?? currentUserId;
    catchesList = [];
    notify();
    if (Platform.OS === 'web' && typeof window === 'undefined') return;
    try {
      await AsyncStorage.removeItem(storageKey(uid));
    } catch {
      // Ignore storage error
    }
  }
}
