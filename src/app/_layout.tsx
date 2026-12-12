import { DarkTheme, DefaultTheme, Stack, ThemeProvider, useRouter, useSegments } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useRef, useState } from 'react';
import { View } from 'react-native';

import { AnimatedSplashOverlay } from '@/components/animated-icon';
import { AuthStore } from '@/services/authStore';
import { CatchLogStore } from '@/services/catchLogStore';
import { OfflineSyncService } from '@/services/offlineSyncService';
import { SettingsStore } from '@/services/settingsStore';
import { SubscriptionStore } from '@/services/subscriptionStore';
import { TrackStore } from '@/services/trackStore';
import { initWaypointsForUser } from '@/services/waypointStore';

SplashScreen.preventAutoHideAsync();

export default function RootLayout() {
  const [nightMode, setNightMode] = useState<boolean>(SettingsStore.isNightMode());
  const [isInitialized, setIsInitialized] = useState<boolean>(AuthStore.isInitialized());
  const [isAuth, setIsAuth] = useState<boolean>(AuthStore.isLoggedIn());
  const [userId, setUserId] = useState<string | null>(AuthStore.getUserId());
  const hydratedUserIdRef = useRef<string | null | undefined>(undefined);
  const segments = useSegments();
  const router = useRouter();

  useEffect(() => {
    void AuthStore.init();
  }, []);

  useEffect(() => {
    const unsubTheme = SettingsStore.subscribe(() => {
      setNightMode(SettingsStore.isNightMode());
    });
    return unsubTheme;
  }, []);

  useEffect(() => {
    const syncState = (state: ReturnType<typeof AuthStore.getAuth>) => {
      setIsInitialized(state.isInitialized);
      setIsAuth(state.isLoggedIn);
      setUserId(state.userId);
    };

    syncState(AuthStore.getAuth());
    const unsubAuth = AuthStore.subscribe(syncState);
    return unsubAuth;
  }, []);

  // Hydrate or clear user-scoped stores whenever active user changes
  useEffect(() => {
    if (!isInitialized) return;
    void SplashScreen.hideAsync().catch(() => undefined);

    if (hydratedUserIdRef.current === userId) return;
    hydratedUserIdRef.current = userId;

    void SettingsStore.initForUser(userId);
    void initWaypointsForUser(userId);
    void SubscriptionStore.initForUser(userId);
    void TrackStore.initForUser(userId);
    void CatchLogStore.initForUser(userId);
  }, [isInitialized, userId]);

  // Auto-sync pending offline changes & verify single-device lock on foreground / reconnect
  useEffect(() => {
    return OfflineSyncService.startAutoSync();
  }, []);

  // Protected route enforcement
  useEffect(() => {
    if (!isInitialized) return;
    const inAuthGroup = segments[0] === 'login';

    if (!isAuth && !inAuthGroup) {
      router.replace('/login');
    } else if (isAuth && inAuthGroup) {
      router.replace('/');
    }
  }, [isInitialized, isAuth, segments, router]);

  const activeTheme = nightMode ? DarkTheme : DefaultTheme;

  return (
    <ThemeProvider value={activeTheme}>
      <View style={{ flex: 1, backgroundColor: nightMode ? '#070D1E' : '#F8FAFC' }}>
        <StatusBar style={nightMode ? 'light' : 'dark'} animated={true} />
        <Stack screenOptions={{ headerShown: false }}>
          <Stack.Screen name="index" />
          <Stack.Screen name="login" />
          <Stack.Screen name="compass" />
          <Stack.Screen name="tide" />
          <Stack.Screen name="waypoints" />
          <Stack.Screen name="settings" />
          <Stack.Screen name="map" />
          <Stack.Screen name="calendar" />
          <Stack.Screen name="track" />
          <Stack.Screen name="premium" />
          <Stack.Screen name="weather" />
          <Stack.Screen name="camera" />
        </Stack>
        <AnimatedSplashOverlay />
      </View>
    </ThemeProvider>
  );
}
