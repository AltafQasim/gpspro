import { AppState, AppStateStatus, Platform } from 'react-native';

import { AuthStore } from './authStore';
import { SettingsStore } from './settingsStore';
import { SubscriptionStore } from './subscriptionStore';
import {
  getPendingWaypointSyncCount,
  hasPendingWaypointSync,
  syncWaypointsWithCloud,
} from './waypointStore';

export interface OfflineSyncResult {
  ok: boolean;
  waypointsSynced: boolean;
  settingsSynced: boolean;
  profileSynced: boolean;
  pendingCount: number;
}

let inFlightSync: Promise<OfflineSyncResult> | null = null;
let autoSyncUnsub: (() => void) | null = null;

export class OfflineSyncService {
  static hasPendingChanges(): boolean {
    return (
      hasPendingWaypointSync() ||
      SettingsStore.hasPendingSync() ||
      AuthStore.hasPendingProfileSync()
    );
  }

  static getPendingCount(): number {
    return (
      getPendingWaypointSyncCount() +
      (SettingsStore.hasPendingSync() ? 1 : 0) +
      (AuthStore.hasPendingProfileSync() ? 1 : 0)
    );
  }

  static async syncAll(): Promise<OfflineSyncResult> {
    const userId = AuthStore.getUserId();
    if (!AuthStore.isLoggedIn() || !userId) {
      return {
        ok: false,
        waypointsSynced: false,
        settingsSynced: false,
        profileSynced: false,
        pendingCount: 0,
      };
    }

    if (inFlightSync) return inFlightSync;

    inFlightSync = (async () => {
      const [profileSynced, waypointsSynced, settingsSynced] = await Promise.all([
        AuthStore.syncPendingProfile(),
        syncWaypointsWithCloud(userId),
        SettingsStore.syncWithCloud(userId),
        SubscriptionStore.fetchPlans(),
        SubscriptionStore.syncFromServer(userId),
        AuthStore.verifyActiveDeviceSession(),
      ]);

      return {
        ok: profileSynced && waypointsSynced && settingsSynced,
        waypointsSynced,
        settingsSynced,
        profileSynced,
        pendingCount: this.getPendingCount(),
      };
    })();

    try {
      return await inFlightSync;
    } finally {
      inFlightSync = null;
    }
  }

  /**
   * Automatically flushes pending offline mutations (waypoints, deletes, settings, profile)
   * whenever the app returns to foreground, the browser comes back online, or periodically
   * while active and pending changes exist.
   */
  static startAutoSync(): () => void {
    if (autoSyncUnsub) return autoSyncUnsub;

    let currentAppState: AppStateStatus = AppState.currentState;

    const appStateSub = AppState.addEventListener('change', (nextState) => {
      currentAppState = nextState;
      if (nextState === 'active' && AuthStore.isLoggedIn()) {
        void this.syncAll();
      }
    });

    const handleWebOnline = () => {
      if (AuthStore.isLoggedIn()) {
        void this.syncAll();
      }
    };

    if (Platform.OS === 'web' && typeof window !== 'undefined') {
      window.addEventListener('online', handleWebOnline);
    }

    const retryInterval = setInterval(() => {
      if (
        currentAppState === 'active' &&
        AuthStore.isLoggedIn() &&
        this.hasPendingChanges()
      ) {
        void this.syncAll();
      }
    }, 20000);

    autoSyncUnsub = () => {
      appStateSub.remove();
      clearInterval(retryInterval);
      if (Platform.OS === 'web' && typeof window !== 'undefined') {
        window.removeEventListener('online', handleWebOnline);
      }
      autoSyncUnsub = null;
    };

    return autoSyncUnsub;
  }
}
