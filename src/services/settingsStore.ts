import AsyncStorage from '@react-native-async-storage/async-storage';
import { Platform } from 'react-native';

import { supabase } from '@/lib/supabase';
import { AuthStore } from './authStore';
import { GpsService } from './gpsService';
import { VoiceService } from './voiceService';

export type AppTheme = 'system' | 'light' | 'dark';
export type UnitSystem = 'nm' | 'mile' | 'km';
export type SpeechLanguage = 'English' | 'Gujarati' | 'Hindi';
export type PositionFormat = 'DMF' | 'DMS' | 'DD';
export type PositionDatum = 'WGS84' | 'Indian 1975';

export interface AppSettings {
  theme: AppTheme;
  unitSystem: UnitSystem;
  ttsLang: SpeechLanguage;
  voiceAnnounce: boolean;
  posFormat: PositionFormat;
  posDatum: PositionDatum;
  keepScreenOn: boolean;
  ecoMode: boolean;
  selectedPortId: string;
}

export const DEFAULT_SETTINGS: AppSettings = {
  theme: 'system',
  unitSystem: 'mile',
  ttsLang: 'Gujarati',
  voiceAnnounce: true,
  posFormat: 'DMF',
  posDatum: 'WGS84',
  keepScreenOn: true,
  ecoMode: false,
  selectedPortId: 'navabandar',
};

let currentSettings: AppSettings = { ...DEFAULT_SETTINGS };
let pendingSettingsSyncAt: string | null = null;
let pushSettingsPromise: Promise<boolean> | null = null;
const settingsListeners = new Set<(settings: AppSettings) => void>();

function applySideEffects(s: AppSettings) {
  try {
    VoiceService.setLanguage(s.ttsLang);
    VoiceService.setEnabled(s.voiceAnnounce);
    if (!s.voiceAnnounce) {
      VoiceService.stop();
    }
    GpsService.setEcoMode(s.ecoMode);
  } catch {
    // Graceful fallback
  }
}

applySideEffects(currentSettings);

function storageKeyForUser(userId: string | null): string {
  return `gpspro_settings_v2_${userId || 'guest'}`;
}

function pendingKeyForUser(userId: string | null): string {
  return `gpspro_settings_pending_v1_${userId || 'guest'}`;
}

async function persistLocalSettings(userId: string | null, s: AppSettings) {
  if (Platform.OS === 'web' && typeof window === 'undefined') return;
  try {
    await AsyncStorage.setItem(storageKeyForUser(userId), JSON.stringify(s));
  } catch {
    // Ignore storage errors
  }
}

async function persistPendingSettingsFlag(userId: string | null, pendingAt: string | null) {
  if (Platform.OS === 'web' && typeof window === 'undefined') return;
  try {
    if (pendingAt) {
      await AsyncStorage.setItem(pendingKeyForUser(userId), pendingAt);
    } else {
      await AsyncStorage.removeItem(pendingKeyForUser(userId));
    }
  } catch {
    // Ignore storage errors
  }
}

function notifySettings() {
  settingsListeners.forEach((fn) => {
    try {
      fn(currentSettings);
    } catch {
      // Suppress listener errors
    }
  });
}

export class SettingsStore {
  static hasPendingSync(): boolean {
    return Boolean(pendingSettingsSyncAt);
  }

  static async pushPendingSettings(explicitUserId?: string | null): Promise<boolean> {
    const userId = explicitUserId ?? AuthStore.getUserId();
    if (!userId) return false;
    if (!pendingSettingsSyncAt) return true;

    if (pushSettingsPromise) return pushSettingsPromise;

    pushSettingsPromise = (async () => {
      try {
        const snapshotAt = pendingSettingsSyncAt;
        const snapshot = { ...currentSettings };
        const { error } = await supabase.from('user_settings').upsert(
          {
            user_id: userId,
            theme: snapshot.theme,
            unit_system: snapshot.unitSystem,
            tts_lang: snapshot.ttsLang,
            voice_announce: snapshot.voiceAnnounce,
            pos_format: snapshot.posFormat,
            pos_datum: snapshot.posDatum,
            keep_screen_on: snapshot.keepScreenOn,
            eco_mode: snapshot.ecoMode,
            selected_port_id: snapshot.selectedPortId,
          },
          { onConflict: 'user_id' }
        );

        if (error) {
          return false;
        }

        // Only clear pending flag if user didn't modify settings again while the request ran
        if (pendingSettingsSyncAt === snapshotAt) {
          pendingSettingsSyncAt = null;
          await persistPendingSettingsFlag(userId, null);
        }
        return true;
      } catch {
        return false;
      } finally {
        pushSettingsPromise = null;
      }
    })();

    return pushSettingsPromise;
  }

  static async syncWithCloud(explicitUserId?: string | null): Promise<boolean> {
    const userId = explicitUserId ?? AuthStore.getUserId();
    if (!userId) return false;

    if (!pendingSettingsSyncAt && !(Platform.OS === 'web' && typeof window === 'undefined')) {
      try {
        pendingSettingsSyncAt = await AsyncStorage.getItem(pendingKeyForUser(userId));
      } catch {
        // Ignore storage errors
      }
    }

    // Always push pending offline changes before pulling, and never overwrite local edits if offline
    if (pendingSettingsSyncAt) {
      const pushed = await this.pushPendingSettings(userId);
      if (!pushed || pendingSettingsSyncAt) {
        return false;
      }
    }

    try {
      const { data, error } = await supabase
        .from('user_settings')
        .select('*')
        .eq('user_id', userId)
        .maybeSingle();

      if (error) {
        return false;
      }

      if (data && !pendingSettingsSyncAt) {
        currentSettings = {
          theme: (data.theme as AppTheme) || DEFAULT_SETTINGS.theme,
          unitSystem: (data.unit_system as UnitSystem) || DEFAULT_SETTINGS.unitSystem,
          ttsLang: (data.tts_lang as SpeechLanguage) || DEFAULT_SETTINGS.ttsLang,
          voiceAnnounce:
            typeof data.voice_announce === 'boolean'
              ? data.voice_announce
              : DEFAULT_SETTINGS.voiceAnnounce,
          posFormat: (data.pos_format as PositionFormat) || DEFAULT_SETTINGS.posFormat,
          posDatum: (data.pos_datum as PositionDatum) || DEFAULT_SETTINGS.posDatum,
          keepScreenOn:
            typeof data.keep_screen_on === 'boolean'
              ? data.keep_screen_on
              : DEFAULT_SETTINGS.keepScreenOn,
          ecoMode:
            typeof data.eco_mode === 'boolean' ? data.eco_mode : DEFAULT_SETTINGS.ecoMode,
          selectedPortId: data.selected_port_id || DEFAULT_SETTINGS.selectedPortId,
        };
        applySideEffects(currentSettings);
        await persistLocalSettings(userId, currentSettings);
        notifySettings();
      }
      return true;
    } catch {
      return false;
    }
  }

  static async initForUser(userId: string | null): Promise<void> {
    if (!userId) {
      currentSettings = { ...DEFAULT_SETTINGS };
      pendingSettingsSyncAt = null;
      applySideEffects(currentSettings);
      notifySettings();
      return;
    }

    // 1. Load cached local settings & pending flag first for offline speed
    if (!(Platform.OS === 'web' && typeof window === 'undefined')) {
      try {
        const [cached, pendingAt] = await Promise.all([
          AsyncStorage.getItem(storageKeyForUser(userId)),
          AsyncStorage.getItem(pendingKeyForUser(userId)),
        ]);
        pendingSettingsSyncAt = pendingAt;
        if (cached) {
          currentSettings = { ...DEFAULT_SETTINGS, ...JSON.parse(cached) };
          applySideEffects(currentSettings);
          notifySettings();
        }
      } catch {
        // Ignore cache read error
      }
    }

    // 2. Push pending offline edits first, then sync from Supabase user_settings table
    await this.syncWithCloud(userId);
  }

  static getSettings(): AppSettings {
    return currentSettings;
  }

  static getTheme(): AppTheme {
    return currentSettings.theme;
  }

  static isNightMode(): boolean {
    if (currentSettings.theme === 'dark') return true;
    if (currentSettings.theme === 'light') return false;
    const hour = new Date().getHours();
    return hour >= 19 || hour < 6;
  }

  static getSelectedPortId(): string {
    return currentSettings.selectedPortId || 'navabandar';
  }

  static setSelectedPortId(portId: string) {
    this.updateSettings({ selectedPortId: portId });
  }

  static updateSettings(partial: Partial<AppSettings>) {
    currentSettings = {
      ...currentSettings,
      ...partial,
    };

    applySideEffects(currentSettings);

    const userId = AuthStore.getUserId();
    const now = new Date().toISOString();
    pendingSettingsSyncAt = now;
    void persistLocalSettings(userId, currentSettings);
    void persistPendingSettingsFlag(userId, now);
    notifySettings();

    if (userId) {
      void this.pushPendingSettings(userId);
    }
  }

  static subscribe(fn: (settings: AppSettings) => void): () => void {
    settingsListeners.add(fn);
    return () => {
      settingsListeners.delete(fn);
    };
  }

  static resetToDefaults() {
    this.updateSettings(DEFAULT_SETTINGS);
  }

  static formatDistance(distanceInNauticalMiles: number): string {
    const unit = currentSettings.unitSystem;
    if (unit === 'nm') {
      return `${distanceInNauticalMiles.toFixed(2)} NM`;
    } else if (unit === 'km') {
      const km = distanceInNauticalMiles * 1.852;
      return `${km.toFixed(2)} km`;
    } else {
      const mi = distanceInNauticalMiles * 1.15078;
      return `${mi.toFixed(2)} Mi`;
    }
  }

  static convertDistanceString(distStr: string): string {
    if (!distStr || distStr === '--') return distStr;
    const match = distStr.match(/^([\d.]+)\s*(Mi|NM|nm|km|mi)?$/i);
    if (!match) return distStr;

    const num = parseFloat(match[1]);
    const rawUnit = (match[2] || 'mi').toLowerCase();

    let baseNm = num;
    if (rawUnit === 'mi' || rawUnit === 'mile') {
      baseNm = num / 1.15078;
    } else if (rawUnit === 'km') {
      baseNm = num / 1.852;
    }

    return this.formatDistance(baseNm);
  }

  static formatCoordinates(
    lat: number,
    lon: number
  ): { latFormatted: string; lonFormatted: string } {
    const format = currentSettings.posFormat;
    const latDir = lat >= 0 ? 'N' : 'S';
    const lonDir = lon >= 0 ? 'E' : 'W';
    const absLat = Math.abs(lat);
    const absLon = Math.abs(lon);

    if (format === 'DD') {
      return {
        latFormatted: `${absLat.toFixed(5)}° ${latDir}`,
        lonFormatted: `${absLon.toFixed(5)}° ${lonDir}`,
      };
    }

    if (format === 'DMS') {
      const latDeg = Math.floor(absLat);
      const latMinRem = (absLat - latDeg) * 60;
      const latMin = Math.floor(latMinRem);
      const latSec = ((latMinRem - latMin) * 60).toFixed(1);

      const lonDeg = Math.floor(absLon);
      const lonMinRem = (absLon - lonDeg) * 60;
      const lonMin = Math.floor(lonMinRem);
      const lonSec = ((lonMinRem - lonMin) * 60).toFixed(1);

      return {
        latFormatted: `${latDir} ${latDeg}° ${latMin}' ${latSec}"`,
        lonFormatted: `${lonDir} ${lonDeg}° ${lonMin}' ${lonSec}"`,
      };
    }

    const latDeg = Math.floor(absLat);
    const latMin = ((absLat - latDeg) * 60).toFixed(3);

    const lonDeg = Math.floor(absLon);
    const lonMin = ((absLon - lonDeg) * 60).toFixed(3);

    return {
      latFormatted: `${latDir} ${latDeg}° ${latMin}'`,
      lonFormatted: `${lonDir} ${lonDeg}° ${lonMin}'`,
    };
  }
}
