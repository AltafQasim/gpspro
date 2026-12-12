import AsyncStorage from '@react-native-async-storage/async-storage';
import { RealtimeChannel } from '@supabase/supabase-js';
import * as AuthSession from 'expo-auth-session';
import Constants, { AppOwnership, ExecutionEnvironment } from 'expo-constants';
import * as Linking from 'expo-linking';
import * as WebBrowser from 'expo-web-browser';
import { getBundleOrigin } from 'expo/internal/bundle-origin';
import { Platform } from 'react-native';

import { supabase } from '@/lib/supabase';
import { getDeviceIdentity } from './deviceIdService';

WebBrowser.maybeCompleteAuthSession();

function extractParamsFromCallbackUrl(url: string): Record<string, string> {
  const result: Record<string, string> = {};
  const hashIdx = url.indexOf('#');
  const queryIdx = url.indexOf('?');

  const collect = (raw: string) => {
    if (!raw) return;
    const params = new URLSearchParams(raw);
    params.forEach((value, key) => {
      result[key] = value;
    });
  };

  if (queryIdx !== -1) {
    const queryEnd = hashIdx > queryIdx ? hashIdx : url.length;
    collect(url.slice(queryIdx + 1, queryEnd));
  }
  if (hashIdx !== -1) {
    collect(url.slice(hashIdx + 1));
  }
  return result;
}

export interface AuthState {
  isInitialized: boolean;
  isLoggedIn: boolean;
  userId: string | null;
  email: string | null;
  phoneNumber: string | null;
  userName: string | null;
  avatarUrl: string | null;
  createdAt: string | null;
  serverClockOffsetMs: number;
  pendingProfileSync?: boolean;
  loginTime: string | null;
  sessionRevokedReason: string | null;
}

const AUTH_CACHE_KEY = 'gpspro_auth_cache_v2';

let currentAuth: AuthState = {
  isInitialized: false,
  isLoggedIn: false,
  userId: null,
  email: null,
  phoneNumber: null,
  userName: null,
  avatarUrl: null,
  createdAt: null,
  serverClockOffsetMs: 0,
  pendingProfileSync: false,
  loginTime: null,
  sessionRevokedReason: null,
};

const listeners = new Set<(auth: AuthState) => void>();
let initPromise: Promise<void> | null = null;
let googleSignInPromise: Promise<{ ok: boolean; error?: string }> | null = null;
let deviceRealtimeChannel: RealtimeChannel | null = null;
let onSubscriptionSyncHandler:
  | ((subRow: any, userCreatedAt?: string | null, serverClockOffsetMs?: number) => void)
  | null = null;

function notify() {
  listeners.forEach((fn) => {
    try {
      fn(currentAuth);
    } catch {
      // Ignore listener errors
    }
  });
}

async function saveAuthCache(state: AuthState) {
  if (Platform.OS === 'web' && typeof window === 'undefined') return;
  try {
    await AsyncStorage.setItem(AUTH_CACHE_KEY, JSON.stringify(state));
  } catch {
    // Ignore storage errors
  }
}

async function clearAuthCache() {
  if (Platform.OS === 'web' && typeof window === 'undefined') return;
  try {
    await AsyncStorage.removeItem(AUTH_CACHE_KEY);
  } catch {
    // Ignore storage errors
  }
}

function detachRealtime() {
  if (deviceRealtimeChannel) {
    supabase.removeChannel(deviceRealtimeChannel);
    deviceRealtimeChannel = null;
  }
}

function attachDeviceRealtime(userId: string, currentDeviceId: string) {
  detachRealtime();
  deviceRealtimeChannel = supabase
    .channel(`device-lock-${userId}`)
    .on(
      'postgres_changes',
      {
        event: 'UPDATE',
        schema: 'public',
        table: 'user_devices',
        filter: `user_id=eq.${userId}`,
      },
      (payload) => {
        const updated = payload.new as { device_id?: string; is_active?: boolean };
        if (updated?.device_id === currentDeviceId && updated?.is_active === false) {
          void AuthStore.handleRemoteSessionRevoked(
            'Your account was signed in on another phone. Only 1 active device is allowed.'
          );
        }
      }
    )
    .subscribe();
}

export class AuthStore {
  static registerSubscriptionSyncHandler(
    handler: (subRow: any, userCreatedAt?: string | null, serverClockOffsetMs?: number) => void
  ) {
    onSubscriptionSyncHandler = handler;
  }

  static getAuth(): AuthState {
    return currentAuth;
  }

  static isInitialized(): boolean {
    return currentAuth.isInitialized;
  }

  static isLoggedIn(): boolean {
    return currentAuth.isLoggedIn;
  }

  static getUserId(): string | null {
    return currentAuth.userId;
  }

  static getEmail(): string | null {
    return currentAuth.email;
  }

  static getPhone(): string | null {
    return currentAuth.phoneNumber;
  }

  static getUserName(): string {
    return currentAuth.userName || currentAuth.email?.split('@')[0] || 'Captain';
  }

  static clearRevokedReason() {
    if (currentAuth.sessionRevokedReason) {
      currentAuth = { ...currentAuth, sessionRevokedReason: null };
      notify();
    }
  }

  static async init(): Promise<void> {
    if (initPromise) return initPromise;

    initPromise = (async () => {
      try {
        if (!(Platform.OS === 'web' && typeof window === 'undefined')) {
          const cachedRaw = await AsyncStorage.getItem(AUTH_CACHE_KEY);
          if (cachedRaw) {
            const cached = JSON.parse(cachedRaw) as Partial<AuthState>;
            if (cached.isLoggedIn && cached.userId) {
              currentAuth = {
                ...currentAuth,
                ...cached,
                isInitialized: false,
                sessionRevokedReason: null,
              };
            }
          }
        }

        const { data: sessionData } = await supabase.auth.getSession();
        const session = sessionData?.session;

        if (!session?.user) {
          currentAuth = {
            isInitialized: true,
            isLoggedIn: false,
            userId: null,
            email: null,
            phoneNumber: null,
            userName: null,
            avatarUrl: null,
            createdAt: null,
            serverClockOffsetMs: 0,
            loginTime: null,
            sessionRevokedReason: null,
          };
          await clearAuthCache();
          notify();
          return;
        }

        const user = session.user;
        currentAuth = {
          isInitialized: true,
          isLoggedIn: true,
          userId: user.id,
          email: user.email || currentAuth.email,
          phoneNumber: user.phone || currentAuth.phoneNumber,
          userName:
            currentAuth.userName ||
            (user.user_metadata?.full_name as string | undefined) ||
            (user.user_metadata?.name as string | undefined) ||
            user.email?.split('@')[0] ||
            'Captain',
          avatarUrl: (user.user_metadata?.avatar_url as string | undefined) || currentAuth.avatarUrl,
          createdAt: user.created_at || currentAuth.createdAt || null,
          serverClockOffsetMs: currentAuth.serverClockOffsetMs || 0,
          loginTime: currentAuth.loginTime || new Date().toISOString(),
          sessionRevokedReason: null,
        };
        await saveAuthCache(currentAuth);
        notify();

        const device = await getDeviceIdentity();
        attachDeviceRealtime(user.id, device.deviceId);
        await this.verifyActiveDeviceSession();
      } catch {
        currentAuth = { ...currentAuth, isInitialized: true };
        notify();
      }
    })();

    return initPromise;
  }

  static getOAuthRedirectUri(): string {
    if (Platform.OS === 'web') {
      return AuthSession.makeRedirectUri();
    }

    const isExpoGo =
      Constants.executionEnvironment === ExecutionEnvironment.StoreClient ||
      Boolean(Constants.expoGoConfig) ||
      Constants.appOwnership === AppOwnership.Expo ||
      Boolean(Constants.experienceUrl && Constants.experienceUrl.startsWith('exp'));

    if (isExpoGo || __DEV__) {
      if (Constants.experienceUrl && Constants.experienceUrl.startsWith('exp')) {
        return Constants.experienceUrl.replace(/\/--($|\/.*$)/, '');
      }

      const hostUri =
        Constants.expoConfig?.hostUri ||
        (Constants.manifest2 as any)?.extra?.expoClient?.hostUri;
      if (hostUri) {
        return `exp://${hostUri}`;
      }

      const bundleOrigin = getBundleOrigin();
      if (bundleOrigin) {
        return bundleOrigin.replace(/^https?:\/\//, 'exp://');
      }

      if (Constants.linkingUri && Constants.linkingUri.startsWith('exp')) {
        return Constants.linkingUri.replace(/\/--($|\/.*$)/, '');
      }
    }

    return AuthSession.makeRedirectUri({
      scheme: 'gpspro',
    });
  }

  static getOAuthDebugInfo(): string {
    return `env=${Constants.executionEnvironment} | app=${Constants.appOwnership ?? 'null'} | expUrl=${Constants.experienceUrl || 'none'}`;
  }

  static async signInWithGoogle(): Promise<{ ok: boolean; error?: string }> {
    if (googleSignInPromise) {
      return googleSignInPromise;
    }

    googleSignInPromise = (async () => {
      let linkSub: { remove: () => void } | null = null;
      try {
        // Clear any leftover unauthenticated session or orphaned PKCE verifiers from a prior attempt
        if (!currentAuth.isLoggedIn) {
          await supabase.auth.signOut({ scope: 'local' }).catch(() => undefined);
        }

        const redirectTo = this.getOAuthRedirectUri();
        console.log('[Google Auth] redirectTo:', redirectTo);

        const { data, error } = await supabase.auth.signInWithOAuth({
          provider: 'google',
          options: {
            redirectTo,
            skipBrowserRedirect: true,
            queryParams: {
              prompt: 'select_account',
            },
          },
        });

        if (error) {
          return { ok: false, error: error.message };
        }

        if (!data?.url) {
          return { ok: false, error: 'Google OAuth URL could not be generated.' };
        }

        let capturedLinkingUrl: string | null = null;
        linkSub = Linking.addEventListener('url', (event) => {
          if (
            event?.url &&
            (event.url.includes('access_token=') ||
              event.url.includes('code=') ||
              event.url.includes('error=') ||
              event.url.includes('error_description='))
          ) {
            capturedLinkingUrl = event.url;
          }
        });

        // On Android, launch Custom Tabs directly with FLAG_ACTIVITY_NEW_TASK + NO_HISTORY
        // (useProxyActivity: false, showInRecents: false) so deep-link redirects bring the
        // app immediately to the foreground while destroying the Custom Tab cleanly.
        const result = await WebBrowser.openAuthSessionAsync(
          data.url,
          redirectTo,
          Platform.OS === 'android'
            ? { createTask: true, useProxyActivity: false, showInRecents: false }
            : undefined
        );
        console.log('[Google Auth] WebBrowser result:', result.type);

        if (result.type === 'dismiss' && !capturedLinkingUrl) {
          // On some Android devices, Linking delivers the callback shortly after browser dismisses
          await new Promise((resolve) => setTimeout(resolve, 400));
        }

        const callbackUrl =
          result.type === 'success' && result.url ? result.url : capturedLinkingUrl;

        if (!callbackUrl) {
          return {
            ok: false,
            error:
              result.type === 'cancel'
                ? 'Google sign-in was cancelled.'
                : `Sign-in did not return to app (redirectTo: ${redirectTo}). Check Supabase Redirect URLs.`,
          };
        }

        const params = extractParamsFromCallbackUrl(callbackUrl);

        if (params.error_description || params.error) {
          const rawErr = params.error_description || params.error;
          if (
            rawErr.toLowerCase().includes('oauth state not found or expired') ||
            params.error_code === 'bad_oauth_state'
          ) {
            return {
              ok: false,
              error:
                'Google login session expired or was interrupted. Please tap "Continue with Google" again and complete sign-in without pressing Back.',
            };
          }
          return { ok: false, error: rawErr };
        }

        const code = params.code;
        const accessToken = params.access_token;
        const refreshToken = params.refresh_token;

        if (code) {
          const { error: exchangeErr } = await supabase.auth.exchangeCodeForSession(code);
          if (exchangeErr) {
            return { ok: false, error: exchangeErr.message };
          }
        } else if (accessToken && refreshToken) {
          const { error: sessionErr } = await supabase.auth.setSession({
            access_token: accessToken,
            refresh_token: refreshToken,
          });
          if (sessionErr) {
            return { ok: false, error: sessionErr.message };
          }
        } else {
          return { ok: false, error: 'No authentication tokens returned from Google.' };
        }

        const regRes = await this.registerCurrentDeviceSession();
        if (!regRes.ok) {
          await supabase.auth.signOut({ scope: 'local' }).catch(() => undefined);
        }
        return regRes;
      } catch (err: any) {
        return { ok: false, error: err?.message || 'Google sign-in failed.' };
      } finally {
        linkSub?.remove();
      }
    })();

    try {
      return await googleSignInPromise;
    } finally {
      googleSignInPromise = null;
    }
  }

  static async registerCurrentDeviceSession(): Promise<{ ok: boolean; error?: string }> {
    const { data: sessionData } = await supabase.auth.getSession();
    const user = sessionData?.session?.user;
    if (!user) {
      return { ok: false, error: 'Authenticated session not found.' };
    }

    const device = await getDeviceIdentity();
    const displayName =
      (user.user_metadata?.full_name as string | undefined) ||
      (user.user_metadata?.name as string | undefined) ||
      user.email?.split('@')[0] ||
      'Captain';

    const { data: rpcData, error: rpcError } = await supabase.rpc('register_device_session', {
      p_device_id: device.deviceId,
      p_device_name: device.deviceName,
      p_platform: device.platform,
      p_os_version: device.osVersion,
      p_full_name: displayName,
    });

    if (rpcError) {
      return { ok: false, error: rpcError.message };
    }

    const lastSignInMs = user.last_sign_in_at ? new Date(user.last_sign_in_at).getTime() : NaN;
    const rawClockDiff = !isNaN(lastSignInMs) ? lastSignInMs - Date.now() : 0;
    const serverClockOffsetMs =
      Math.abs(rawClockDiff) > 6 * 60 * 60 * 1000 ? rawClockDiff : 0;

    const serverUser = rpcData?.user;
    currentAuth = {
      isInitialized: true,
      isLoggedIn: true,
      userId: user.id,
      email: serverUser?.email || user.email || null,
      phoneNumber: serverUser?.phone_number || user.phone || null,
      userName: serverUser?.full_name || displayName,
      avatarUrl: serverUser?.avatar_url || (user.user_metadata?.avatar_url as string | undefined) || null,
      createdAt: user.created_at || null,
      serverClockOffsetMs,
      loginTime: new Date().toISOString(),
      sessionRevokedReason: null,
    };

    if (onSubscriptionSyncHandler) {
      onSubscriptionSyncHandler(
        rpcData?.subscription ?? null,
        user.created_at ?? null,
        serverClockOffsetMs
      );
    }

    await saveAuthCache(currentAuth);
    attachDeviceRealtime(user.id, device.deviceId);
    notify();

    return { ok: true };
  }

  static async verifyActiveDeviceSession(): Promise<boolean> {
    if (!currentAuth.isLoggedIn || !currentAuth.userId) return false;

    try {
      await this.syncPendingProfile();

      const device = await getDeviceIdentity();
      const { data, error } = await supabase.rpc('verify_device_session', {
        p_device_id: device.deviceId,
      });

      // If network is offline at sea, keep local cached session alive
      if (error) {
        return true;
      }

      if (data && data.valid === false) {
        if (data.reason === 'LOGGED_IN_OTHER_DEVICE') {
          await this.handleRemoteSessionRevoked(
            'Your account was signed in on another phone. Only 1 active device is allowed.'
          );
          return false;
        }
        if (data.reason === 'NOT_AUTHENTICATED') {
          await this.handleRemoteSessionRevoked('Session expired. Please sign in again.');
          return false;
        }
      }

      if (data?.user) {
        currentAuth = {
          ...currentAuth,
          email: data.user.email || currentAuth.email,
          phoneNumber: currentAuth.pendingProfileSync
            ? currentAuth.phoneNumber
            : data.user.phone_number || currentAuth.phoneNumber,
          userName: currentAuth.pendingProfileSync
            ? currentAuth.userName
            : data.user.full_name || currentAuth.userName,
          avatarUrl: data.user.avatar_url || currentAuth.avatarUrl,
        };
        await saveAuthCache(currentAuth);
        notify();
      }

      if (data?.subscription && onSubscriptionSyncHandler) {
        onSubscriptionSyncHandler(data.subscription);
      }

      return true;
    } catch {
      // Keep offline session active when out at sea
      return true;
    }
  }

  static hasPendingProfileSync(): boolean {
    return Boolean(currentAuth.pendingProfileSync);
  }

  static async syncPendingProfile(): Promise<boolean> {
    if (!currentAuth.isLoggedIn || !currentAuth.userId || !currentAuth.pendingProfileSync) {
      return true;
    }
    try {
      const snapshotName = currentAuth.userName;
      const snapshotPhone = currentAuth.phoneNumber;
      const { error } = await supabase
        .from('users')
        .update({
          full_name: snapshotName,
          phone_number: snapshotPhone,
        })
        .eq('id', currentAuth.userId);

      if (error) {
        return false;
      }

      if (currentAuth.userName === snapshotName && currentAuth.phoneNumber === snapshotPhone) {
        currentAuth = { ...currentAuth, pendingProfileSync: false };
        await saveAuthCache(currentAuth);
        notify();
      }
      return true;
    } catch {
      return false;
    }
  }

  static async updateProfile(userName: string, phoneNumber?: string): Promise<void> {
    const trimmedName = userName.trim();
    const trimmedPhone = phoneNumber ? phoneNumber.trim() : currentAuth.phoneNumber;

    currentAuth = {
      ...currentAuth,
      userName: trimmedName || currentAuth.userName,
      phoneNumber: trimmedPhone,
      pendingProfileSync: true,
    };

    await saveAuthCache(currentAuth);
    notify();

    await this.syncPendingProfile();
  }

  static async handleRemoteSessionRevoked(reason: string): Promise<void> {
    detachRealtime();
    try {
      await supabase.auth.signOut({ scope: 'local' });
    } catch {
      // Ignore signOut errors
    }
    await clearAuthCache();

    currentAuth = {
      isInitialized: true,
      isLoggedIn: false,
      userId: null,
      email: null,
      phoneNumber: null,
      userName: null,
      avatarUrl: null,
      createdAt: null,
      serverClockOffsetMs: 0,
      pendingProfileSync: false,
      loginTime: null,
      sessionRevokedReason: reason,
    };
    notify();
  }

  static async logout(): Promise<void> {
    detachRealtime();
    try {
      const device = await getDeviceIdentity();
      await supabase.rpc('logout_device_session', { p_device_id: device.deviceId });
    } catch {
      // Ignore network errors during logout
    }
    try {
      await supabase.auth.signOut({ scope: 'local' });
    } catch {
      // Ignore signOut errors
    }
    await clearAuthCache();

    currentAuth = {
      isInitialized: true,
      isLoggedIn: false,
      userId: null,
      email: null,
      phoneNumber: null,
      userName: null,
      avatarUrl: null,
      createdAt: null,
      serverClockOffsetMs: 0,
      pendingProfileSync: false,
      loginTime: null,
      sessionRevokedReason: null,
    };
    notify();
  }

  static async deleteAccount(): Promise<{ ok: boolean; error?: string }> {
    if (!currentAuth.isLoggedIn || !currentAuth.userId) {
      return { ok: false, error: 'You must be signed in to delete your account.' };
    }

    const uid = currentAuth.userId;
    detachRealtime();

    try {
      const { data, error } = await supabase.rpc('delete_user_account');
      if (error || (data && data.ok === false)) {
        return {
          ok: false,
          error:
            error?.message ||
            data?.error ||
            'Could not delete account on server. Please connect to the internet and try again.',
        };
      }
    } catch {
      return {
        ok: false,
        error: 'Network error while deleting account. Please try again with internet access.',
      };
    }

    // Clear all user-scoped local caches
    if (!(Platform.OS === 'web' && typeof window === 'undefined')) {
      try {
        await AsyncStorage.multiRemove([
          `gpspro_waypoints_v1_${uid}`,
          `gpspro_waypoints_clear_v1_${uid}`,
          `gpspro_settings_v1_${uid}`,
          `gpspro_settings_pending_v1_${uid}`,
          `gpspro_sub_v2_${uid}`,
          `gpspro_tracks_v1_${uid}`,
          `gpspro_catches_v1_${uid}`,
        ]);
      } catch {
        // Ignore individual key cleanup errors
      }
    }

    try {
      await supabase.auth.signOut({ scope: 'local' });
    } catch {
      // Ignore local signOut cleanup errors
    }
    await clearAuthCache();

    currentAuth = {
      isInitialized: true,
      isLoggedIn: false,
      userId: null,
      email: null,
      phoneNumber: null,
      userName: null,
      avatarUrl: null,
      createdAt: null,
      serverClockOffsetMs: 0,
      pendingProfileSync: false,
      loginTime: null,
      sessionRevokedReason: null,
    };
    notify();

    return { ok: true };
  }

  static subscribe(fn: (auth: AuthState) => void): () => void {
    listeners.add(fn);
    return () => {
      listeners.delete(fn);
    };
  }
}
