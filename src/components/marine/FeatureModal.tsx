import { GpsService } from '@/services/gpsService';
import { MARINE_PORTS_DATABASE } from '@/services/marineData';
import { SettingsStore } from '@/services/settingsStore';
import { TrackStore } from '@/services/trackStore';
import { getWaypoints } from '@/services/waypointStore';
import React from 'react';
import {
  Modal,
  Platform,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  TouchableOpacity,
  TouchableWithoutFeedback,
  View,
} from 'react-native';
import { MarineFeatureId, Satellite } from './types';

interface FeatureModalProps {
  visible: boolean;
  featureId: MarineFeatureId | 'satellite' | 'coordinates' | null;
  featureTitle: string;
  selectedSat?: Satellite | null;
  nightMode?: boolean;
  onClose: () => void;
  onMarkWaypoint?: () => void;
}

export const FeatureModal: React.FC<FeatureModalProps> = ({
  visible,
  featureId,
  featureTitle,
  selectedSat,
  nightMode = false,
  onClose,
  onMarkWaypoint,
}) => {
  if (!visible || !featureId) return null;

  const colors = nightMode
    ? {
      bg: '#1A1C23',
      card: '#252836',
      text: '#ECEFF1',
      subtext: '#90A4AE',
      accent: '#00E676',
      border: 'rgba(255, 82, 82, 0.3)',
    }
    : {
      bg: '#FFFFFF',
      card: '#F4F6F9',
      text: '#212121',
      subtext: '#546E7A',
      accent: '#2979FF',
      border: '#E0E0E0',
    };

  const settings = SettingsStore.getSettings();
  const activePort =
    MARINE_PORTS_DATABASE.find((p) => p.id === settings.selectedPortId) ||
    MARINE_PORTS_DATABASE[0];
  const liveGps = GpsService.getLastTelemetry();
  const liveWaypoints = getWaypoints().slice(0, 3);
  const liveTracks = TrackStore.getTracks();
  const activeCoord = SettingsStore.formatCoordinates(
    liveGps?.latitude ?? activePort.lat,
    liveGps?.longitude ?? activePort.lon
  );

  const handleShareCoords = async () => {
    const text = `${activeCoord.latFormatted}, ${activeCoord.lonFormatted}`;
    if (Platform.OS === 'web' && typeof navigator !== 'undefined' && navigator.clipboard) {
      await navigator.clipboard.writeText(text).catch(() => undefined);
    } else {
      await Share.share({ message: text }).catch(() => undefined);
    }
    onClose();
  };

  const renderContent = () => {
    switch (featureId) {
      case 'compass': {
        const headingDeg = GpsService.getLastHeading();
        const sog = liveGps?.speedKnots ?? 0;
        return (
          <View style={styles.contentBox}>
            <View style={[styles.badge, { backgroundColor: '#E3F2FD' }]}>
              <Text style={styles.badgeText}>HEADING: {Math.round(headingDeg)}° TRUE</Text>
            </View>
            <View style={styles.metricGrid}>
              <View style={[styles.metricCard, { backgroundColor: colors.card }]}>
                <Text style={[styles.metricLabel, { color: colors.subtext }]}>Compass Heading</Text>
                <Text style={[styles.metricValue, { color: colors.text }]}>{Math.round(headingDeg)}°</Text>
              </View>
              <View style={[styles.metricCard, { backgroundColor: colors.card }]}>
                <Text style={[styles.metricLabel, { color: colors.subtext }]}>Datum</Text>
                <Text style={[styles.metricValue, { color: colors.text }]}>{settings.posDatum}</Text>
              </View>
              <View style={[styles.metricCard, { backgroundColor: colors.card }]}>
                <Text style={[styles.metricLabel, { color: colors.subtext }]}>Speed (SOG)</Text>
                <Text style={[styles.metricValue, { color: '#00C853' }]}>{sog.toFixed(1)} kn</Text>
              </View>
              <View style={[styles.metricCard, { backgroundColor: colors.card }]}>
                <Text style={[styles.metricLabel, { color: colors.subtext }]}>GPS Accuracy</Text>
                <Text style={[styles.metricValue, { color: colors.text }]}>
                  {liveGps?.accuracy ? `±${Math.round(liveGps.accuracy)} m` : 'Waiting Fix'}
                </Text>
              </View>
            </View>
          </View>
        );
      }

      case 'waypoints':
        return (
          <View style={styles.contentBox}>
            <Text style={[styles.sectionTitle, { color: colors.text }]}>
              Saved Fishing Marks ({getWaypoints().length} Total)
            </Text>
            <View style={styles.listWrap}>
              {liveWaypoints.length === 0 ? (
                <Text style={[styles.descText, { color: colors.subtext }]}>
                  No waypoints saved yet. Tap below to mark your current location.
                </Text>
              ) : (
                liveWaypoints.map((wp) => (
                  <View key={wp.id} style={[styles.listItem, { backgroundColor: colors.card }]}>
                    <Text style={styles.listIcon}>{wp.icon || '📍'}</Text>
                    <View style={styles.listInfo}>
                      <Text style={[styles.listName, { color: colors.text }]}>{wp.name}</Text>
                      <Text style={[styles.listSub, { color: colors.subtext }]}>
                        {wp.latDir} {wp.latDeg}° {wp.latMin}&apos;, {wp.lonDir} {wp.lonDeg}° {wp.lonMin}&apos; • {wp.distance}
                      </Text>
                    </View>
                    {wp.isActiveTarget ? <Text style={styles.targetBadge}>TARGET</Text> : null}
                  </View>
                ))
              )}
            </View>
            <TouchableOpacity
              onPress={onMarkWaypoint}
              style={[styles.primaryActionBtn, { backgroundColor: '#FF5722' }]}>
              <Text style={styles.primaryActionText}>+ Mark Current Fishing Spot</Text>
            </TouchableOpacity>
          </View>
        );

      case 'map':
        return (
          <View style={styles.contentBox}>
            <View style={[styles.badge, { backgroundColor: '#EDE7F6' }]}>
              <Text style={[styles.badgeText, { color: '#512DA8' }]}>NAUTICAL MARINE CHARTS</Text>
            </View>
            <Text style={[styles.descText, { color: colors.subtext }]}>
              Slippy marine navigation chart with OpenStreetMap, Satellite, and Ocean Bathymetry layers.
            </Text>
          </View>
        );

      case 'tide':
        return (
          <View style={styles.contentBox}>
            <View style={[styles.badge, { backgroundColor: '#E0F2F1' }]}>
              <Text style={[styles.badgeText, { color: '#00796B' }]}>
                {activePort.name.toUpperCase()} TIDE BASELINE
              </Text>
            </View>
            <View style={styles.metricGrid}>
              <View style={[styles.metricCard, { backgroundColor: colors.card }]}>
                <Text style={[styles.metricLabel, { color: colors.subtext }]}>High Spring Max</Text>
                <Text style={[styles.metricValue, { color: '#00BFA5' }]}>{activePort.highSpringMax} m</Text>
              </View>
              <View style={[styles.metricCard, { backgroundColor: colors.card }]}>
                <Text style={[styles.metricLabel, { color: colors.subtext }]}>Region</Text>
                <Text style={[styles.metricValue, { color: colors.text }]}>{activePort.region}</Text>
              </View>
            </View>
          </View>
        );

      case 'settings':
        return (
          <View style={styles.contentBox}>
            <View style={[styles.settingRow, { backgroundColor: colors.card }]}>
              <Text style={[styles.settingTitle, { color: colors.text }]}>GPS Datum</Text>
              <Text style={[styles.settingVal, { color: '#2979FF' }]}>{settings.posDatum}</Text>
            </View>
            <View style={[styles.settingRow, { backgroundColor: colors.card }]}>
              <Text style={[styles.settingTitle, { color: colors.text }]}>Coordinate Format</Text>
              <Text style={[styles.settingVal, { color: '#2979FF' }]}>{settings.posFormat}</Text>
            </View>
            <View style={[styles.settingRow, { backgroundColor: colors.card }]}>
              <Text style={[styles.settingTitle, { color: colors.text }]}>Units</Text>
              <Text style={[styles.settingVal, { color: '#2979FF' }]}>{settings.units}</Text>
            </View>
          </View>
        );

      case 'calendar':
        return (
          <View style={styles.contentBox}>
            <View style={[styles.badge, { backgroundColor: '#E1F5FE' }]}>
              <Text style={[styles.badgeText, { color: '#0288D1' }]}>
                SOLUNAR & TITHI • {activePort.name.toUpperCase()}
              </Text>
            </View>
            <Text style={[styles.descText, { color: colors.subtext }]}>
              {activePort.tideCharacteristics}
            </Text>
          </View>
        );

      case 'track': {
        const totalKm = liveTracks.reduce((sum, t) => sum + t.distanceKm, 0);
        return (
          <View style={styles.contentBox}>
            <View style={[styles.badge, { backgroundColor: '#FCE4EC' }]}>
              <Text style={[styles.badgeText, { color: '#C2185B' }]}>TRACK RECORDER LOGBOOK</Text>
            </View>
            <View style={styles.metricGrid}>
              <View style={[styles.metricCard, { backgroundColor: colors.card }]}>
                <Text style={[styles.metricLabel, { color: colors.subtext }]}>Saved Tracks</Text>
                <Text style={[styles.metricValue, { color: colors.text }]}>{liveTracks.length}</Text>
              </View>
              <View style={[styles.metricCard, { backgroundColor: colors.card }]}>
                <Text style={[styles.metricLabel, { color: colors.subtext }]}>Total Logged</Text>
                <Text style={[styles.metricValue, { color: colors.text }]}>{totalKm.toFixed(1)} km</Text>
              </View>
            </View>
          </View>
        );
      }

      case 'weather':
        return (
          <View style={styles.contentBox}>
            <View style={[styles.badge, { backgroundColor: '#E3F2FD' }]}>
              <Text style={[styles.badgeText, { color: '#1565C0' }]}>
                {activePort.name.toUpperCase()} • {activePort.weather.safety}
              </Text>
            </View>
            <View style={styles.metricGrid}>
              <View style={[styles.metricCard, { backgroundColor: colors.card }]}>
                <Text style={[styles.metricLabel, { color: colors.subtext }]}>Wind Speed</Text>
                <Text style={[styles.metricValue, { color: colors.text }]}>
                  {activePort.weather.windKnots} kn {activePort.weather.windDir}
                </Text>
              </View>
              <View style={[styles.metricCard, { backgroundColor: colors.card }]}>
                <Text style={[styles.metricLabel, { color: colors.subtext }]}>Wave Height</Text>
                <Text style={[styles.metricValue, { color: '#00C853' }]}>
                  {activePort.weather.waveMeters} m
                </Text>
              </View>
              <View style={[styles.metricCard, { backgroundColor: colors.card }]}>
                <Text style={[styles.metricLabel, { color: colors.subtext }]}>Water Temp</Text>
                <Text style={[styles.metricValue, { color: colors.text }]}>
                  {activePort.weather.waterTemp} °C
                </Text>
              </View>
              <View style={[styles.metricCard, { backgroundColor: colors.card }]}>
                <Text style={[styles.metricLabel, { color: colors.subtext }]}>Barometer</Text>
                <Text style={[styles.metricValue, { color: colors.text }]}>
                  {activePort.weather.pressure}
                </Text>
              </View>
            </View>
          </View>
        );

      case 'camera':
        return (
          <View style={styles.contentBox}>
            <View style={[styles.badge, { backgroundColor: '#FFF3E0' }]}>
              <Text style={[styles.badgeText, { color: '#EF6C00' }]}>GEO-STAMPED MARINE CATCH LOG</Text>
            </View>
            <Text style={[styles.descText, { color: colors.subtext }]}>
              Record catches with live GPS coordinates, water temperature, depth, and notes saved locally.
            </Text>
          </View>
        );

      case 'premium':
        return (
          <View style={styles.contentBox}>
            <View style={[styles.badge, { backgroundColor: '#FFF8E1' }]}>
              <Text style={[styles.badgeText, { color: '#F57F17' }]}>⭐ MARINE GPS PRO SUITE</Text>
            </View>
            <View style={styles.listWrap}>
              <Text style={[styles.premiumFeature, { color: colors.text }]}>
                ✓ Offline High-Res Bathymetric Sea Charts (No internet needed)
              </Text>
              <Text style={[styles.premiumFeature, { color: colors.text }]}>
                ✓ Unlimited Fishing Waypoints, Net Markers & Route Logs
              </Text>
              <Text style={[styles.premiumFeature, { color: colors.text }]}>
                ✓ Solunar Peak Fish Feeding & Bite Time Forecaster
              </Text>
              <Text style={[styles.premiumFeature, { color: colors.text }]}>
                ✓ Marine Weather, Wind Gust & Cyclone Radar Alerts
              </Text>
              <Text style={[styles.premiumFeature, { color: colors.text }]}>
                ✓ Cloud Sync across Phone, Tablet & Boat MFDs
              </Text>
            </View>
            <TouchableOpacity style={[styles.primaryActionBtn, { backgroundColor: '#FFB300' }]}>
              <Text style={[styles.primaryActionText, { color: '#000000' }]}>
                Start 7-Day Free Trial
              </Text>
            </TouchableOpacity>
          </View>
        );

      case 'satellite':
        if (!selectedSat) return null;
        return (
          <View style={styles.contentBox}>
            <View style={[styles.badge, { backgroundColor: '#E8F5E9' }]}>
              <Text style={[styles.badgeText, { color: '#2E7D32' }]}>
                SATELLITE PRN #{selectedSat.prn} • {selectedSat.type.toUpperCase()}
              </Text>
            </View>
            <View style={styles.metricGrid}>
              <View style={[styles.metricCard, { backgroundColor: colors.card }]}>
                <Text style={[styles.metricLabel, { color: colors.subtext }]}>Status</Text>
                <Text
                  style={[
                    styles.metricValue,
                    { color: selectedSat.used ? '#00C853' : '#2979FF' },
                  ]}>
                  {selectedSat.used ? 'LOCKED (USED)' : 'TRACKING'}
                </Text>
              </View>
              <View style={[styles.metricCard, { backgroundColor: colors.card }]}>
                <Text style={[styles.metricLabel, { color: colors.subtext }]}>Signal Strength</Text>
                <Text style={[styles.metricValue, { color: colors.text }]}>
                  {selectedSat.snr} dB-Hz
                </Text>
              </View>
              <View style={[styles.metricCard, { backgroundColor: colors.card }]}>
                <Text style={[styles.metricLabel, { color: colors.subtext }]}>Elevation</Text>
                <Text style={[styles.metricValue, { color: colors.text }]}>
                  {selectedSat.elevation}°
                </Text>
              </View>
              <View style={[styles.metricCard, { backgroundColor: colors.card }]}>
                <Text style={[styles.metricLabel, { color: colors.subtext }]}>Azimuth</Text>
                <Text style={[styles.metricValue, { color: colors.text }]}>
                  {selectedSat.azimuth}°
                </Text>
              </View>
            </View>
          </View>
        );

      case 'coordinates':
        return (
          <View style={styles.contentBox}>
            <View style={[styles.badge, { backgroundColor: '#E8F5E9' }]}>
              <Text style={[styles.badgeText, { color: '#2E7D32' }]}>
                {liveGps
                  ? `GPS 3D FIX (${Math.round(liveGps.accuracy ?? 5)}M CEP)`
                  : `PORT REFERENCE (${activePort.name.toUpperCase()})`}
              </Text>
            </View>
            <Text style={[styles.coordLarge, { color: colors.text }]}>
              {activeCoord.latFormatted}{'\n'}{activeCoord.lonFormatted}
            </Text>
            <Text style={[styles.descText, { color: colors.subtext }]}>
              {activePort.name} • {activePort.region}
            </Text>
            <View style={styles.buttonRow}>
              <TouchableOpacity
                onPress={handleShareCoords}
                style={[styles.primaryActionBtn, { flex: 1, backgroundColor: '#00C853' }]}>
                <Text style={styles.primaryActionText}>📋 Copy / Share Coordinates</Text>
              </TouchableOpacity>
            </View>
          </View>
        );

      default:
        return null;
    }
  };

  return (
    <Modal
      visible={visible}
      transparent
      animationType="slide"
      onRequestClose={onClose}>
      <TouchableWithoutFeedback onPress={onClose}>
        <View style={styles.overlay}>
          <TouchableWithoutFeedback>
            <View style={[styles.modalCard, { backgroundColor: colors.bg }]}>
              {/* Drag Handle */}
              <View style={styles.handleBar} />

              {/* Header */}
              <View style={styles.headerRow}>
                <Text style={[styles.headerTitle, { color: colors.text }]}>
                  {featureTitle}
                </Text>
                <TouchableOpacity onPress={onClose} style={styles.closeBtn}>
                  <Text style={[styles.closeBtnText, { color: colors.subtext }]}>✕</Text>
                </TouchableOpacity>
              </View>

              <ScrollView
                showsVerticalScrollIndicator={false}
                contentContainerStyle={styles.scrollContent}>
                {renderContent()}
              </ScrollView>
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
    backgroundColor: 'rgba(0, 0, 0, 0.55)',
    justifyContent: 'flex-end',
  },
  modalCard: {
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    paddingHorizontal: 20,
    paddingTop: 12,
    paddingBottom: 36,
    maxHeight: '75%',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: -4 },
    shadowOpacity: 0.25,
    shadowRadius: 10,
    elevation: 10,
  },
  handleBar: {
    width: 44,
    height: 5,
    borderRadius: 2.5,
    backgroundColor: '#B0BEC5',
    alignSelf: 'center',
    marginBottom: 14,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 16,
  },
  headerTitle: {
    fontSize: 20,
    fontWeight: '800',
    letterSpacing: 0.3,
  },
  closeBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: 'rgba(0, 0, 0, 0.06)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  closeBtnText: {
    fontSize: 16,
    fontWeight: '700',
  },
  scrollContent: {
    paddingBottom: 16,
  },
  contentBox: {
    gap: 14,
  },
  badge: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 6,
    alignSelf: 'flex-start',
  },
  badgeText: {
    fontSize: 12,
    fontWeight: '800',
    letterSpacing: 0.5,
  },
  sectionTitle: {
    fontSize: 16,
    fontWeight: '700',
  },
  descText: {
    fontSize: 14,
    lineHeight: 20,
  },
  metricGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
  },
  metricCard: {
    flexBasis: '48%',
    flexGrow: 1,
    padding: 12,
    borderRadius: 12,
    gap: 4,
  },
  metricLabel: {
    fontSize: 12,
    fontWeight: '600',
  },
  metricValue: {
    fontSize: 16,
    fontWeight: '800',
  },
  listWrap: {
    gap: 8,
  },
  listItem: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 12,
    borderRadius: 12,
    gap: 12,
  },
  listIcon: {
    fontSize: 20,
  },
  listInfo: {
    flex: 1,
  },
  listName: {
    fontSize: 14,
    fontWeight: '700',
  },
  listSub: {
    fontSize: 12,
    marginTop: 2,
  },
  targetBadge: {
    fontSize: 10,
    fontWeight: '800',
    color: '#D50000',
    backgroundColor: '#FFEBEE',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 4,
  },
  primaryActionBtn: {
    height: 48,
    borderRadius: 24,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 6,
  },
  primaryActionText: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '800',
  },
  settingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: 14,
    borderRadius: 12,
  },
  settingTitle: {
    fontSize: 14,
    fontWeight: '600',
  },
  settingVal: {
    fontSize: 13,
    fontWeight: '700',
  },
  premiumFeature: {
    fontSize: 14,
    fontWeight: '600',
    lineHeight: 22,
  },
  coordLarge: {
    fontSize: 24,
    fontWeight: '900',
    textAlign: 'center',
    letterSpacing: 0.8,
    lineHeight: 32,
    marginVertical: 6,
  },
  buttonRow: {
    flexDirection: 'row',
    gap: 10,
  },
  chipRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  featureChip: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 8,
  },
  chipText: {
    fontSize: 13,
    fontWeight: '600',
  },
  nextScreenHint: {
    marginTop: 20,
    padding: 12,
    borderRadius: 10,
  },
  hintText: {
    fontSize: 12.5,
    lineHeight: 18,
  },
});
