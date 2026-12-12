export const APP_CONFIG = {
  appName: 'GPS Fishing RAHI Pro',
  versionLabel: '1.0.0',
  bundleId: 'com.ak2424.gpspro',
  supportPhone: process.env.EXPO_PUBLIC_SUPPORT_PHONE || '',
  supportWhatsapp: process.env.EXPO_PUBLIC_SUPPORT_WHATSAPP || '',
  supportEmail: process.env.EXPO_PUBLIC_SUPPORT_EMAIL || '',
  privacyPolicyUrl: process.env.EXPO_PUBLIC_PRIVACY_POLICY_URL || '',
  mapUserAgent: 'GpsProMarine/1.0.0 (com.ak2424.gpspro)',
} as const;
