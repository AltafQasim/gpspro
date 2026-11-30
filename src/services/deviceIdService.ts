import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Application from 'expo-application';
import * as Crypto from 'expo-crypto';
import * as Device from 'expo-device';
import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';

const DEVICE_ID_STORAGE_KEY = 'gpspro_unique_device_id_v1';

export interface DeviceIdentity {
  deviceId: string;
  deviceName: string;
  platform: 'android' | 'ios' | 'web';
  osVersion: string;
}

let cachedIdentity: DeviceIdentity | null = null;

async function readFallbackUuid(): Promise<string | null> {
  if (Platform.OS === 'web') {
    if (typeof window === 'undefined') return null;
    return await AsyncStorage.getItem(DEVICE_ID_STORAGE_KEY);
  }
  try {
    const secureVal = await SecureStore.getItemAsync(DEVICE_ID_STORAGE_KEY);
    if (secureVal) return secureVal;
  } catch {
    // Fallback to AsyncStorage
  }
  return await AsyncStorage.getItem(DEVICE_ID_STORAGE_KEY);
}

async function writeFallbackUuid(id: string): Promise<void> {
  if (Platform.OS === 'web') {
    if (typeof window === 'undefined') return;
    await AsyncStorage.setItem(DEVICE_ID_STORAGE_KEY, id);
    return;
  }
  try {
    await SecureStore.setItemAsync(DEVICE_ID_STORAGE_KEY, id);
  } catch {
    // Ignore SecureStore failure
  }
  try {
    await AsyncStorage.setItem(DEVICE_ID_STORAGE_KEY, id);
  } catch {
    // Ignore AsyncStorage failure
  }
}

export async function getDeviceIdentity(): Promise<DeviceIdentity> {
  if (cachedIdentity) {
    return cachedIdentity;
  }

  let deviceId: string | null = null;

  if (Platform.OS === 'android') {
    try {
      deviceId = Application.getAndroidId();
    } catch {
      deviceId = null;
    }
  } else if (Platform.OS === 'ios') {
    // Check Keychain first so ID persists across full app uninstalls
    deviceId = await readFallbackUuid();
    if (!deviceId) {
      try {
        deviceId = await Application.getIosIdForVendorAsync();
      } catch {
        deviceId = null;
      }
      if (deviceId) {
        await writeFallbackUuid(deviceId);
      }
    }
  }

  if (!deviceId) {
    deviceId = await readFallbackUuid();
    if (!deviceId) {
      deviceId = Crypto.randomUUID();
      await writeFallbackUuid(deviceId);
    }
  }

  const platform: 'android' | 'ios' | 'web' =
    Platform.OS === 'android' ? 'android' : Platform.OS === 'ios' ? 'ios' : 'web';

  const brand = Device.brand ? `${Device.brand} ` : '';
  const model = Device.modelName || (platform === 'web' ? 'Web Browser' : 'Mobile Device');
  const deviceName = `${brand}${model}`.trim();
  const osVersion = Device.osVersion || Platform.Version?.toString() || 'unknown';

  cachedIdentity = {
    deviceId,
    deviceName,
    platform,
    osVersion,
  };

  return cachedIdentity;
}
