import { useRouter } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Animated,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { PrivacyPolicyModal } from '@/components/marine/PrivacyPolicyModal';
import { AuthStore } from '@/services/authStore';
import { SettingsStore } from '@/services/settingsStore';

export default function LoginScreen() {
  const router = useRouter();
  const [nightMode, setNightMode] = useState<boolean>(SettingsStore.isNightMode());
  const [isSigningIn, setIsSigningIn] = useState<boolean>(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [privacyVisible, setPrivacyVisible] = useState<boolean>(false);
  const [revokedNotice, setRevokedNotice] = useState<string | null>(
    () => AuthStore.getAuth().sessionRevokedReason
  );
  const devRedirectUri = __DEV__ ? AuthStore.getOAuthRedirectUri() : null;
  const devDebugInfo = __DEV__ ? AuthStore.getOAuthDebugInfo() : null;

  const pulseAnim = useRef(new Animated.Value(1)).current;

  useEffect(() => {
    const unsubSettings = SettingsStore.subscribe(() => {
      setNightMode(SettingsStore.isNightMode());
    });
    const unsubAuth = AuthStore.subscribe((auth) => {
      if (auth.sessionRevokedReason) {
        setRevokedNotice(auth.sessionRevokedReason);
      }
    });
    return () => {
      unsubSettings();
      unsubAuth();
    };
  }, []);

  useEffect(() => {
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulseAnim, {
          toValue: 1.06,
          duration: 900,
          useNativeDriver: true,
        }),
        Animated.timing(pulseAnim, {
          toValue: 1,
          duration: 900,
          useNativeDriver: true,
        }),
      ])
    );
    loop.start();
    return () => loop.stop();
  }, [pulseAnim]);

  const handleGoogleSignIn = async () => {
    setAuthError(null);
    setRevokedNotice(null);
    AuthStore.clearRevokedReason();
    setIsSigningIn(true);

    const res = await AuthStore.signInWithGoogle();
    setIsSigningIn(false);

    if (!res.ok) {
      setAuthError(res.error || 'Google Sign-In failed. Please try again.');
      return;
    }

    router.replace('/');
  };

  const themeColors = nightMode
    ? {
        bg: '#070D1E',
        cardBg: '#0F172A',
        cardBorder: '#1E293B',
        textPrimary: '#F8FAFC',
        textSecondary: '#94A3B8',
        accent: '#0284C7',
        accentGlow: '#38BDF8',
        statusDot: '#10B981',
        googleBtnBg: '#FFFFFF',
        googleBtnText: '#0F172A',
      }
    : {
        bg: '#F1F5F9',
        cardBg: '#FFFFFF',
        cardBorder: '#E2E8F0',
        textPrimary: '#0F172A',
        textSecondary: '#64748B',
        accent: '#1D4ED8',
        accentGlow: '#2563EB',
        statusDot: '#059669',
        googleBtnBg: '#0F172A',
        googleBtnText: '#FFFFFF',
      };

  return (
    <SafeAreaView
      edges={['top', 'left', 'right', 'bottom']}
      style={[styles.container, { backgroundColor: themeColors.bg }]}>
      <StatusBar hidden={true} />

      <ScrollView
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}>
        {/* Marine Hero Header */}
        <View style={styles.heroSection}>
          <Animated.View
            style={[
              styles.logoCircle,
              { transform: [{ scale: pulseAnim }], borderColor: themeColors.accentGlow },
            ]}>
            <View
              style={[
                styles.logoInnerCircle,
                { backgroundColor: nightMode ? '#0A2540' : '#DBEAFE' },
              ]}>
              <Text style={styles.logoAnchor}>⚓</Text>
            </View>
          </Animated.View>

          <Text style={[styles.appTitle, { color: themeColors.textPrimary }]}>
            GPS FISHING RAHI
          </Text>
          <Text style={[styles.appSubtitle, { color: themeColors.accentGlow }]}>
            PROFESSIONAL MARINE NAVIGATION & ARABIAN SEA CHARTS
          </Text>

          <View style={styles.secureBadgeRow}>
            <View style={[styles.secureBadge, { borderColor: themeColors.cardBorder }]}>
              <View style={[styles.liveDot, { backgroundColor: themeColors.statusDot }]} />
              <Text style={[styles.secureBadgeText, { color: themeColors.textSecondary }]}>
                CAPTAIN PORTAL • CLOUD SYNC & 1-DEVICE LOCK
              </Text>
            </View>
          </View>
        </View>

        {/* Revoked Session Warning (Auto-Logout from another phone) */}
        {revokedNotice && (
          <View style={styles.revokedBanner}>
            <Text style={styles.revokedTitle}>⚠️ Logged Out From This Device</Text>
            <Text style={styles.revokedText}>{revokedNotice}</Text>
          </View>
        )}

        {/* Main Google Sign-In Card */}
        <View
          style={[
            styles.loginCard,
            { backgroundColor: themeColors.cardBg, borderColor: themeColors.cardBorder },
          ]}>
          <View style={styles.cardTitleWrap}>
            <Text style={[styles.cardTitle, { color: themeColors.textPrimary }]}>
              Sign In to Continue
            </Text>
            <Text style={[styles.cardSub, { color: themeColors.textSecondary }]}>
              Sign in with your Google account to sync waypoints, settings, and your subscription on this phone.
            </Text>
          </View>

          {authError && (
            <View style={styles.errorBox}>
              <Text style={styles.errorText}>⚠️ {authError}</Text>
            </View>
          )}

          <TouchableOpacity
            activeOpacity={0.85}
            onPress={handleGoogleSignIn}
            disabled={isSigningIn}
            style={[
              styles.googleBtn,
              {
                backgroundColor: themeColors.googleBtnBg,
                opacity: isSigningIn ? 0.75 : 1,
              },
            ]}>
            {isSigningIn ? (
              <ActivityIndicator color={themeColors.googleBtnText} size="small" />
            ) : (
              <View style={styles.googleIconBadge}>
                <Text style={styles.googleIconText}>G</Text>
              </View>
            )}
            <Text style={[styles.googleBtnText, { color: themeColors.googleBtnText }]}>
              {isSigningIn ? 'Signing in with Google...' : 'Continue with Google'}
            </Text>
          </TouchableOpacity>

          <View style={[styles.trustDivider, { borderColor: themeColors.cardBorder }]} />

          <View style={styles.securityGuarantees}>
            <View style={styles.guaranteeItem}>
              <Text style={styles.guaranteeIcon}>📱</Text>
              <Text style={[styles.guaranteeText, { color: themeColors.textSecondary }]}>
                Single-device protection: logging in on a new phone signs out the previous device
              </Text>
            </View>
            <View style={styles.guaranteeItem}>
              <Text style={styles.guaranteeIcon}>☁️</Text>
              <Text style={[styles.guaranteeText, { color: themeColors.textSecondary }]}>
                Automatic cloud backup for your waypoints & navigation settings
              </Text>
            </View>
            <View style={styles.guaranteeItem}>
              <Text style={styles.guaranteeIcon}>📶</Text>
              <Text style={[styles.guaranteeText, { color: themeColors.textSecondary }]}>
                Once signed in, works 100% offline out at sea
              </Text>
            </View>
          </View>
        </View>

        <View style={styles.footerNoteRow}>
          <Text style={[styles.footerNoteText, { color: themeColors.textSecondary }]}>
            Compliant with Gujarat Maritime Board & Indian EEZ Navigation Rules
          </Text>
          <TouchableOpacity
            onPress={() => setPrivacyVisible(true)}
            style={{ marginTop: 8, paddingVertical: 4, paddingHorizontal: 10 }}>
            <Text style={[styles.footerNoteText, { color: themeColors.accentCyan, textDecorationLine: 'underline' }]}>
              Privacy Policy & Terms of Service
            </Text>
          </TouchableOpacity>
          {devRedirectUri && (
            <Text style={[styles.footerNoteText, { color: themeColors.textSecondary, marginTop: 6 }]}>
              Dev Redirect URI: {devRedirectUri}
              {devDebugInfo ? `\n${devDebugInfo}` : ''}
            </Text>
          )}
        </View>
      </ScrollView>

      <PrivacyPolicyModal
        visible={privacyVisible}
        nightMode={nightMode}
        onClose={() => setPrivacyVisible(false)}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  scrollContent: {
    paddingHorizontal: 20,
    paddingTop: 18,
    paddingBottom: 40,
    gap: 18,
  },
  heroSection: {
    alignItems: 'center',
    gap: 8,
    marginTop: 6,
    marginBottom: 4,
  },
  logoCircle: {
    width: 82,
    height: 82,
    borderRadius: 41,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 2,
    shadowColor: '#00E5FF',
    shadowOpacity: 0.35,
    shadowRadius: 12,
    elevation: 8,
  },
  logoInnerCircle: {
    width: 66,
    height: 66,
    borderRadius: 33,
    alignItems: 'center',
    justifyContent: 'center',
  },
  logoAnchor: {
    fontSize: 34,
  },
  appTitle: {
    fontSize: 24,
    fontWeight: '900',
    letterSpacing: 1.5,
    textAlign: 'center',
  },
  appSubtitle: {
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 1.2,
    textAlign: 'center',
    maxWidth: '90%',
  },
  secureBadgeRow: {
    marginTop: 4,
  },
  secureBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 12,
    borderWidth: 1,
  },
  liveDot: {
    width: 7,
    height: 7,
    borderRadius: 3.5,
  },
  secureBadgeText: {
    fontSize: 9.5,
    fontWeight: '800',
    letterSpacing: 0.5,
  },
  revokedBanner: {
    backgroundColor: 'rgba(239, 68, 68, 0.14)',
    borderWidth: 1.2,
    borderColor: '#EF4444',
    borderRadius: 16,
    padding: 14,
    gap: 4,
  },
  revokedTitle: {
    color: '#F87171',
    fontSize: 13.5,
    fontWeight: '900',
  },
  revokedText: {
    color: '#FCA5A5',
    fontSize: 12,
    fontWeight: '600',
    lineHeight: 17,
  },
  loginCard: {
    borderRadius: 24,
    padding: 22,
    gap: 18,
    borderWidth: 1.2,
    shadowColor: '#000',
    shadowOpacity: 0.25,
    shadowRadius: 10,
    elevation: 6,
  },
  cardTitleWrap: {
    gap: 6,
  },
  cardTitle: {
    fontSize: 18,
    fontWeight: '900',
    letterSpacing: -0.2,
  },
  cardSub: {
    fontSize: 13,
    fontWeight: '500',
    lineHeight: 19,
  },
  errorBox: {
    backgroundColor: 'rgba(239, 68, 68, 0.12)',
    borderRadius: 12,
    padding: 10,
    borderWidth: 1,
    borderColor: '#EF4444',
  },
  errorText: {
    color: '#EF4444',
    fontSize: 12.5,
    fontWeight: '700',
  },
  googleBtn: {
    height: 54,
    borderRadius: 14,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 12,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.25,
    shadowRadius: 6,
    elevation: 4,
  },
  googleIconBadge: {
    width: 26,
    height: 26,
    borderRadius: 13,
    backgroundColor: '#2563EB',
    alignItems: 'center',
    justifyContent: 'center',
  },
  googleIconText: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '900',
  },
  googleBtnText: {
    fontSize: 15.5,
    fontWeight: '800',
    letterSpacing: 0.3,
  },
  trustDivider: {
    borderTopWidth: 1,
    marginTop: 2,
  },
  securityGuarantees: {
    gap: 10,
  },
  guaranteeItem: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
  },
  guaranteeIcon: {
    fontSize: 14,
    marginTop: 1,
  },
  guaranteeText: {
    flex: 1,
    fontSize: 12,
    fontWeight: '600',
    lineHeight: 17,
  },
  footerNoteRow: {
    alignItems: 'center',
    paddingHorizontal: 20,
  },
  footerNoteText: {
    fontSize: 10.5,
    fontWeight: '600',
    textAlign: 'center',
    lineHeight: 15,
  },
});
