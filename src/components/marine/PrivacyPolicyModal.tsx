import { APP_CONFIG } from '@/constants/appConfig';
import React from 'react';
import {
  Alert,
  Linking,
  Modal,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  TouchableWithoutFeedback,
  View,
} from 'react-native';

interface PrivacyPolicyModalProps {
  visible: boolean;
  nightMode?: boolean;
  onClose: () => void;
}

export const PrivacyPolicyModal: React.FC<PrivacyPolicyModalProps> = ({
  visible,
  nightMode = false,
  onClose,
}) => {
  const colors = nightMode
    ? {
        bg: '#0F172A',
        card: '#1E293B',
        text: '#F8FAFC',
        sub: '#94A3B8',
        border: '#334155',
        accent: '#38BDF8',
      }
    : {
        bg: '#FFFFFF',
        card: '#F8FAFC',
        text: '#0F172A',
        sub: '#475569',
        border: '#E2E8F0',
        accent: '#0284C7',
      };

  const handleOpenWebPolicy = () => {
    if (!APP_CONFIG.privacyPolicyUrl) {
      Alert.alert(
        'Privacy Policy URL',
        'Hosted Privacy Policy URL is not configured yet. Set EXPO_PUBLIC_PRIVACY_POLICY_URL before Play Store release.'
      );
      return;
    }
    Linking.openURL(APP_CONFIG.privacyPolicyUrl).catch(() => {
      Alert.alert('Cannot Open Link', APP_CONFIG.privacyPolicyUrl);
    });
  };

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <TouchableWithoutFeedback onPress={onClose}>
        <View style={styles.overlay}>
          <TouchableWithoutFeedback>
            <View style={[styles.sheet, { backgroundColor: colors.bg, borderColor: colors.border }]}>
              <View style={[styles.header, { borderBottomColor: colors.border }]}>
                <Text style={[styles.title, { color: colors.text }]}>
                  Privacy Policy & Terms
                </Text>
                <TouchableOpacity onPress={onClose} style={styles.closeBtn}>
                  <Text style={[styles.closeText, { color: colors.sub }]}>✕</Text>
                </TouchableOpacity>
              </View>

              <ScrollView contentContainerStyle={styles.body} showsVerticalScrollIndicator={false}>
                <Text style={[styles.sectionTitle, { color: colors.accent }]}>
                  1. Location & Marine GPS Data
                </Text>
                <Text style={[styles.para, { color: colors.sub }]}>
                  {APP_CONFIG.appName} accesses device GPS location while the app is open to display vessel position, compass bearing, speed in knots, track logs, catch timestamps, and nearest coastal port. Location telemetry is never sold or shared with advertising networks.
                </Text>

                <Text style={[styles.sectionTitle, { color: colors.accent }]}>
                  2. Account & Single-Device Sync
                </Text>
                <Text style={[styles.para, { color: colors.sub }]}>
                  When you sign in with Google, your account email, name, subscription status, saved waypoints, and preferences are stored securely in Supabase so your navigation data backs up across sessions and enforces single-device license protection.
                </Text>

                <Text style={[styles.sectionTitle, { color: colors.accent }]}>
                  3. Offline Storage at Sea
                </Text>
                <Text style={[styles.para, { color: colors.sub }]}>
                  Waypoints, boat tracks, catch logs, settings, and cached map tiles are stored locally on your device so navigation works offshore without internet. Offline changes sync automatically once signal returns.
                </Text>

                <Text style={[styles.sectionTitle, { color: colors.accent }]}>
                  4. Account & Data Deletion
                </Text>
                <Text style={[styles.para, { color: colors.sub }]}>
                  You can permanently delete your account and all cloud/local data anytime from Settings → Danger Zone → Delete Account & Data.
                </Text>

                <Text style={[styles.sectionTitle, { color: colors.accent }]}>
                  5. Marine Safety Disclaimer
                </Text>
                <Text style={[styles.para, { color: colors.sub }]}>
                  Electronic charts, tides, weather advisories, and astronomical predictions are navigational aids only. Always maintain a proper lookout and follow official coastal advisories.
                </Text>

                {APP_CONFIG.privacyPolicyUrl ? (
                  <TouchableOpacity
                    onPress={handleOpenWebPolicy}
                    style={[styles.webBtn, { borderColor: colors.accent }]}>
                    <Text style={[styles.webBtnText, { color: colors.accent }]}>
                      View Full Web Privacy Policy ↗
                    </Text>
                  </TouchableOpacity>
                ) : null}
              </ScrollView>

              <TouchableOpacity onPress={onClose} style={styles.doneBtn}>
                <Text style={styles.doneBtnText}>Close</Text>
              </TouchableOpacity>
            </View>
          </TouchableWithoutFeedback>
        </View>
      </TouchableWithoutFeedback>
    </Modal>
  );
};

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    backgroundColor: 'rgba(2, 6, 23, 0.72)',
    justifyContent: 'flex-end',
  },
  sheet: {
    maxHeight: '85%',
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    borderTopWidth: 1,
    paddingHorizontal: 20,
    paddingBottom: 22,
    paddingTop: 14,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingBottom: 12,
    borderBottomWidth: 1,
  },
  title: {
    fontSize: 17,
    fontWeight: '900',
  },
  closeBtn: {
    padding: 6,
  },
  closeText: {
    fontSize: 18,
    fontWeight: '800',
  },
  body: {
    paddingVertical: 14,
    gap: 10,
  },
  sectionTitle: {
    fontSize: 13.5,
    fontWeight: '800',
    marginTop: 4,
  },
  para: {
    fontSize: 12.5,
    lineHeight: 19,
    fontWeight: '500',
  },
  webBtn: {
    marginTop: 8,
    borderWidth: 1,
    borderRadius: 12,
    paddingVertical: 10,
    alignItems: 'center',
  },
  webBtnText: {
    fontSize: 13,
    fontWeight: '800',
  },
  doneBtn: {
    marginTop: 8,
    backgroundColor: '#0284C7',
    borderRadius: 14,
    paddingVertical: 13,
    alignItems: 'center',
  },
  doneBtnText: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '800',
  },
});
