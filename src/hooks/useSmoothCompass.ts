import { useCallback, useEffect, useRef, useState } from 'react';
import {
  IOSReferenceFrame,
  SensorType,
  SharedValue,
  runOnJS,
  useAnimatedReaction,
  useAnimatedSensor,
  useSharedValue,
  withSpring,
} from 'react-native-reanimated';

import { GpsService } from '@/services/gpsService';

export interface UseSmoothCompassOptions {
  /** Whether heading tracking should be active (default: true). */
  enabled?: boolean;
  /** Optional SharedValue indicating the user is manually dragging the dial. */
  isDragging?: SharedValue<boolean>;
  /** Throttled callback fired only when the rounded integer heading (0-359) changes. */
  onHeadingIntChange?: (headingDeg: number) => void;
}

export interface SmoothCompassResult {
  /** Continuous accumulated dial rotation in degrees (negative heading, UI-thread SharedValue). */
  dialAngle: SharedValue<number>;
  /** Normalized live heading in [0, 360) (UI-thread SharedValue). */
  headingDeg: SharedValue<number>;
  /** True once hardware rotation or location heading sensor has emitted a reading. */
  sensorActive: boolean;
  /** Manually set heading (e.g. during finger pan gesture) without fighting sensor state. */
  setManualHeading: (deg: number) => void;
}

const GYRO_SPRING_CONFIG = {
  damping: 28,
  stiffness: 520,
  mass: 0.5,
  overshootClamping: true,
} as const;

const FALLBACK_SPRING_CONFIG = {
  damping: 34,
  stiffness: 260,
  mass: 1,
  overshootClamping: true,
} as const;

function shortestAngleDiffWorklet(target: number, current: number): number {
  'worklet';
  return ((((target - current) % 360) + 540) % 360) - 180;
}

function normalizeDegWorklet(deg: number): number {
  'worklet';
  return ((deg % 360) + 360) % 360;
}

/**
 * High-frequency (60Hz) native UI-thread compass hook.
 * Fuses Reanimated's hardware Rotation Vector (Gyro + Accel + Mag) with
 * expo-location's True/Magnetic North heading anchor via a complementary filter.
 */
export function useSmoothCompass(
  options: UseSmoothCompassOptions = {}
): SmoothCompassResult {
  const { enabled = true, isDragging, onHeadingIntChange } = options;

  const initialH = GpsService.getLastHeading();
  const [sensorActive, setSensorActive] = useState<boolean>(initialH !== null);
  const sensorActiveRef = useRef<boolean>(initialH !== null);

  const onHeadingIntChangeRef = useRef(onHeadingIntChange);
  onHeadingIntChangeRef.current = onHeadingIntChange;

  const emitIntHeading = useCallback((deg: number) => {
    onHeadingIntChangeRef.current?.(deg);
  }, []);

  const markSensorActive = useCallback(() => {
    if (!sensorActiveRef.current) {
      sensorActiveRef.current = true;
      setSensorActive(true);
    }
  }, []);

  // 60Hz hardware-fused Rotation Vector (Android TYPE_ROTATION_VECTOR / iOS CMDeviceMotion)
  const rotationSensor = useAnimatedSensor(SensorType.ROTATION, {
    interval: 16,
    adjustToInterfaceOrientation: true,
    iosReferenceFrame: IOSReferenceFrame.XArbitraryCorrectedZVertical,
  });

  const startDeg = initialH ?? 0;
  const headingDeg = useSharedValue<number>(startDeg);
  const accumulatedDialTarget = useSharedValue<number>(-startDeg);
  const dialAngle = useSharedValue<number>(-startDeg);

  const anchorHeading = useSharedValue<number>(initialH ?? -1);
  const smoothedAnchor = useSharedValue<number>(initialH ?? -1);
  const hasAnchor = useSharedValue<boolean>(initialH !== null);
  const hasGyroEvents = useSharedValue<boolean>(false);
  const prevSensorYawDeg = useSharedValue<number | null>(null);
  const lastGyroMotionTs = useSharedValue<number>(0);
  const lastReportedInt = useSharedValue<number>(Math.round(startDeg) % 360);
  const lastReportTs = useSharedValue<number>(0);

  // Subscribe to OS True/Magnetic North heading as absolute complementary anchor
  useEffect(() => {
    if (!enabled) return;

    let active = true;
    let unsubscribe: (() => void) | null = null;

    GpsService.startHeadingTracking((rawHeading: number) => {
      if (!active) return;
      markSensorActive();
      anchorHeading.value = rawHeading;
    }).then((unsub) => {
      if (!active) {
        unsub();
      } else {
        unsubscribe = unsub;
      }
    });

    return () => {
      active = false;
      unsubscribe?.();
    };
  }, [enabled, anchorHeading, markSensorActive]);

  // 1. High-frequency (60Hz) UI-thread gyro-fused rotation delta loop
  useAnimatedReaction(
    () => rotationSensor.sensor.value.yaw,
    (yaw) => {
      if (!enabled) return;
      if (typeof yaw !== 'number' || Number.isNaN(yaw)) return;

      // Both Android (-orientation[0]) and iOS (attitude.yaw) decrease yaw on clockwise turn
      const yawDeg = (-yaw * 180) / Math.PI;

      if (prevSensorYawDeg.value === null) {
        prevSensorYawDeg.value = yawDeg;
        return;
      }

      if (!hasGyroEvents.value && Math.abs(yawDeg - prevSensorYawDeg.value) > 0.001) {
        hasGyroEvents.value = true;
      }

      const delta = shortestAngleDiffWorklet(yawDeg, prevSensorYawDeg.value);
      prevSensorYawDeg.value = yawDeg;

      if (isDragging?.value) return;

      // Ignore impossible 1-frame gimbal-lock spikes (> 25 deg in 16ms) & stationary micro-noise
      if (Math.abs(delta) > 25) return;

      const now = Date.now();
      const isMoving = Math.abs(delta) >= 0.12;
      if (isMoving) {
        lastGyroMotionTs.value = now;
      }
      const recentlyMoving = isMoving || now - lastGyroMotionTs.value < 250;
      const cleanDelta = recentlyMoving && Math.abs(delta) >= 0.05 ? delta : 0;

      let nextH = normalizeDegWorklet(headingDeg.value + cleanDelta);

      // Gentle complementary pull toward smoothed True/Magnetic North anchor
      if (hasAnchor.value && smoothedAnchor.value >= 0) {
        const drift = shortestAngleDiffWorklet(smoothedAnchor.value, nextH);
        const absDrift = Math.abs(drift);
        if (recentlyMoving) {
          const pullGain = absDrift > 45 ? 0.25 : 0.04;
          nextH = normalizeDegWorklet(nextH + drift * pullGain);
        } else if (absDrift > 2.2) {
          // While stationary on a table, ignore < 2.2 deg magnetometer wobble
          const pullGain = absDrift > 45 ? 0.18 : 0.02;
          nextH = normalizeDegWorklet(nextH + drift * pullGain);
        }
      }

      if (cleanDelta === 0 && shortestAngleDiffWorklet(nextH, headingDeg.value) === 0) return;

      headingDeg.value = nextH;
      const targetDial = -nextH;
      const dialDiff = shortestAngleDiffWorklet(targetDial, accumulatedDialTarget.value);
      if (Math.abs(dialDiff) >= 0.22) {
        accumulatedDialTarget.value += dialDiff;
        dialAngle.value = withSpring(accumulatedDialTarget.value, GYRO_SPRING_CONFIG);
      }

      // 0.65 deg hysteresis prevents 124 <-> 125 flicker when sitting still near .5 deg
      if (Math.abs(shortestAngleDiffWorklet(nextH, lastReportedInt.value)) >= 0.65) {
        const rounded = Math.round(nextH) % 360;
        if (rounded !== lastReportedInt.value && now - lastReportTs.value >= 65) {
          lastReportedInt.value = rounded;
          lastReportTs.value = now;
          runOnJS(emitIntHeading)(rounded);
        }
      }
    },
    [enabled]
  );

  // 2. Absolute North anchor reaction (initial snap + fallback when gyro unavailable)
  useAnimatedReaction(
    () => anchorHeading.value,
    (anchorH) => {
      if (!enabled || anchorH < 0) return;
      if (isDragging?.value) return;

      if (!hasAnchor.value) {
        // First real heading reading: snap immediately instead of spinning from 0/354
        hasAnchor.value = true;
        smoothedAnchor.value = anchorH;
        headingDeg.value = anchorH;
        const targetDial = -anchorH;
        accumulatedDialTarget.value = targetDial;
        dialAngle.value = targetDial;

        const rounded = Math.round(anchorH) % 360;
        lastReportedInt.value = rounded;
        lastReportTs.value = Date.now();
        runOnJS(emitIntHeading)(rounded);
        return;
      }

      // Low-pass filter raw magnetometer anchor so table noise (+/- 1-2 deg) is averaged out
      const anchorDelta = shortestAngleDiffWorklet(anchorH, smoothedAnchor.value);
      const anchorAlpha = Math.abs(anchorDelta) > 15 ? 0.45 : 0.1;
      const filteredAnchor = normalizeDegWorklet(smoothedAnchor.value + anchorDelta * anchorAlpha);
      smoothedAnchor.value = filteredAnchor;

      // If rotation sensor is not active/available, drive dial smoothly from filtered anchor
      if (!hasGyroEvents.value) {
        const diff = shortestAngleDiffWorklet(filteredAnchor, headingDeg.value);
        if (Math.abs(diff) < 1.0) return;

        const alpha = Math.abs(diff) > 25 ? 0.75 : 0.45;
        const nextH = normalizeDegWorklet(headingDeg.value + diff * alpha);
        headingDeg.value = nextH;

        const targetDial = -nextH;
        const dialDiff = shortestAngleDiffWorklet(targetDial, accumulatedDialTarget.value);
        accumulatedDialTarget.value += dialDiff;
        dialAngle.value = withSpring(accumulatedDialTarget.value, FALLBACK_SPRING_CONFIG);

        if (Math.abs(shortestAngleDiffWorklet(nextH, lastReportedInt.value)) >= 0.65) {
          const rounded = Math.round(nextH) % 360;
          const now = Date.now();
          if (rounded !== lastReportedInt.value && now - lastReportTs.value >= 65) {
            lastReportedInt.value = rounded;
            lastReportTs.value = now;
            runOnJS(emitIntHeading)(rounded);
          }
        }
      } else {
        // Even when gyro is active, only correct large real drift (> 2.2 deg)
        const drift = shortestAngleDiffWorklet(filteredAnchor, headingDeg.value);
        if (Math.abs(drift) > 2.2) {
          const pullGain = Math.abs(drift) > 45 ? 0.3 : 0.08;
          const nextH = normalizeDegWorklet(headingDeg.value + drift * pullGain);
          headingDeg.value = nextH;

          const targetDial = -nextH;
          const dialDiff = shortestAngleDiffWorklet(targetDial, accumulatedDialTarget.value);
          accumulatedDialTarget.value += dialDiff;
          dialAngle.value = withSpring(accumulatedDialTarget.value, GYRO_SPRING_CONFIG);

          if (Math.abs(shortestAngleDiffWorklet(nextH, lastReportedInt.value)) >= 0.65) {
            const rounded = Math.round(nextH) % 360;
            if (rounded !== lastReportedInt.value) {
              lastReportedInt.value = rounded;
              lastReportTs.value = Date.now();
              runOnJS(emitIntHeading)(rounded);
            }
          }
        }
      }
    },
    [enabled]
  );

  const setManualHeading = useCallback(
    (deg: number) => {
      const norm = ((deg % 360) + 360) % 360;
      headingDeg.value = norm;
      const targetDial = -norm;
      const dialDiff = ((((targetDial - accumulatedDialTarget.value) % 360) + 540) % 360) - 180;
      accumulatedDialTarget.value += dialDiff;
      dialAngle.value = accumulatedDialTarget.value;

      const rounded = Math.round(norm) % 360;
      if (rounded !== lastReportedInt.value) {
        lastReportedInt.value = rounded;
        emitIntHeading(rounded);
      }
    },
    [accumulatedDialTarget, dialAngle, emitIntHeading, headingDeg, lastReportedInt]
  );

  return {
    dialAngle,
    headingDeg,
    sensorActive,
    setManualHeading,
  };
}
