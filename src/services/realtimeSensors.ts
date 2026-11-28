// Real-time Firebase Database listener for physical ESP32 sensor telemetry
// Path: sensorData/SAFEHUB_ESP32_01
import { ref, onValue } from 'firebase/database';
import type { Unsubscribe } from 'firebase/database';
import { rtdb } from './firebase';
import type {
  RealtimeSensorData,
  DeviceLiveStatus,
  UnifiedESP32SensorPayload,
  FlameSensorTelemetry,
  DHT11Telemetry,
  IRSensorTelemetry
} from '../types/hardware';

export interface SensorListenerState {
  data: RealtimeSensorData | null;
  telemetry: UnifiedESP32SensorPayload | null;
  rawPayload?: Record<string, any> | null;
  status: DeviceLiveStatus;
  lastUpdatedText: string;
  secondsSinceLastUpdate: number | null;
  errorMessage: string | null;
  isLoading: boolean;
}

export const STALE_THRESHOLD_MS = 30_000; // 30 seconds threshold for ONLINE vs OFFLINE

/**
 * Parses and normalizes incoming Realtime Database payload into UnifiedESP32SensorPayload.
 * Supports both target nested architecture and flat legacy telemetry schemas.
 */
export function parseUnifiedSensorTelemetry(
  raw: any,
  deviceId: string = 'SAFEHUB_ESP32_01'
): UnifiedESP32SensorPayload {
  if (!raw || typeof raw !== 'object') {
    return {
      deviceId,
      deviceStatus: 'offline',
      flameSensor: { connected: false, raw: null, detected: false, flameDetected: false, status: 'NOT_CONNECTED' },
      dht11: { connected: false, temperature: null, humidity: null },
      irSensor1: { connected: false, raw: null, detected: false },
      irSensor2: { connected: false, raw: null, detected: false },
      timestamp: 0
    };
  }

  // 1. DHT11 Telemetry
  let dht11: DHT11Telemetry = { connected: false, temperature: null, humidity: null };
  if (raw.dht11 && typeof raw.dht11 === 'object') {
    const t = typeof raw.dht11.temperature === 'number' && !isNaN(raw.dht11.temperature)
      ? Number(raw.dht11.temperature.toFixed(1))
      : null;
    const h = typeof raw.dht11.humidity === 'number' && !isNaN(raw.dht11.humidity)
      ? Number(raw.dht11.humidity.toFixed(1))
      : null;
    // Sensor is connected if connected is true OR if valid non-zero readings are present
    const isConnected = raw.dht11.connected === true || (raw.dht11.connected !== false && (t !== null && t > 0));
    dht11 = {
      connected: isConnected,
      temperature: isConnected ? t : null,
      humidity: isConnected ? h : null
    };
  } else if (typeof raw.temperature === 'number' || typeof raw.humidity === 'number') {
    const t = typeof raw.temperature === 'number' && !isNaN(raw.temperature) ? Number(raw.temperature.toFixed(1)) : null;
    const h = typeof raw.humidity === 'number' && !isNaN(raw.humidity) ? Number(raw.humidity.toFixed(1)) : null;
    const isConnected = (t !== null && t > 0) || (h !== null && h > 0);
    dht11 = {
      connected: isConnected,
      temperature: isConnected ? t : null,
      humidity: isConnected ? h : null
    };
  }

  // 2. Flame Sensor Telemetry
  let flameSensor: FlameSensorTelemetry = {
    connected: false,
    raw: null,
    detected: false,
    flameDetected: false,
    status: 'NOT_CONNECTED'
  };

  if (raw.flameSensor && typeof raw.flameSensor === 'object') {
    const rawVal = typeof raw.flameSensor.raw === 'number' ? raw.flameSensor.raw : null;
    const analogRawVal = typeof raw.flameSensor.analogRaw === 'number' ? raw.flameSensor.analogRaw : null;
    
    // Check all potential detection fields (detected, flameDetected, status, or active-LOW raw=0)
    const statusUpper = typeof raw.flameSensor.status === 'string' ? raw.flameSensor.status.toUpperCase() : '';
    const isDetected = 
      typeof raw.flameSensor.detected === 'boolean'
        ? raw.flameSensor.detected
        : typeof raw.flameSensor.flameDetected === 'boolean'
        ? raw.flameSensor.flameDetected
        : statusUpper.includes('FIRE') || statusUpper.includes('FLAME')
        ? true
        : rawVal !== null
        ? rawVal === 0
        : false;

    flameSensor = {
      connected: raw.flameSensor.connected !== false,
      raw: rawVal,
      analogRaw: analogRawVal,
      detected: isDetected,
      flameDetected: isDetected,
      status: isDetected ? 'FIRE_DETECTED' : 'SAFE'
    };
  } else if (raw.flameDetected !== undefined || raw.flame !== undefined || raw.flameRaw !== undefined || raw.flameStatus !== undefined) {
    const rawVal = typeof raw.flameRaw === 'number' ? raw.flameRaw : (typeof raw.raw === 'number' ? raw.raw : null);
    const statusUpper = typeof raw.flameStatus === 'string' ? raw.flameStatus.toUpperCase() : '';
    const isDetected = 
      typeof raw.flameDetected === 'boolean'
        ? raw.flameDetected
        : typeof raw.flame === 'boolean'
        ? raw.flame
        : typeof raw.detected === 'boolean'
        ? raw.detected
        : statusUpper.includes('FIRE')
        ? true
        : rawVal !== null
        ? rawVal === 0
        : false;

    flameSensor = {
      connected: true,
      raw: rawVal,
      detected: isDetected,
      flameDetected: isDetected,
      status: isDetected ? 'FIRE_DETECTED' : 'SAFE'
    };
  }

  // 3. IR Sensor 1 Telemetry (Entry)
  let irSensor1: IRSensorTelemetry = { connected: false, raw: null, detected: false };
  if (raw.irSensor1 && typeof raw.irSensor1 === 'object') {
    const rawVal = typeof raw.irSensor1.raw === 'number' ? raw.irSensor1.raw : null;
    const isDetected = typeof raw.irSensor1.detected === 'boolean'
      ? raw.irSensor1.detected
      : (rawVal !== null ? rawVal === 0 : false);
    irSensor1 = {
      connected: raw.irSensor1.connected !== false,
      raw: rawVal,
      detected: isDetected
    };
  } else if (raw.ir1 !== undefined || raw.irSensor1Detected !== undefined || raw.ir1Raw !== undefined) {
    const rawVal = typeof raw.ir1Raw === 'number' ? raw.ir1Raw : null;
    const isDetected = typeof raw.irSensor1Detected === 'boolean' 
      ? raw.irSensor1Detected 
      : (typeof raw.ir1 === 'boolean' ? raw.ir1 : (rawVal !== null ? rawVal === 0 : false));
    irSensor1 = {
      connected: true,
      raw: rawVal,
      detected: isDetected
    };
  }

  // 4. IR Sensor 2 Telemetry (Exit)
  let irSensor2: IRSensorTelemetry = { connected: false, raw: null, detected: false };
  if (raw.irSensor2 && typeof raw.irSensor2 === 'object') {
    const rawVal = typeof raw.irSensor2.raw === 'number' ? raw.irSensor2.raw : null;
    const isDetected = typeof raw.irSensor2.detected === 'boolean'
      ? raw.irSensor2.detected
      : (rawVal !== null ? rawVal === 0 : false);
    irSensor2 = {
      connected: raw.irSensor2.connected !== false,
      raw: rawVal,
      detected: isDetected
    };
  } else if (raw.ir2 !== undefined || raw.irSensor2Detected !== undefined || raw.ir2Raw !== undefined) {
    const rawVal = typeof raw.ir2Raw === 'number' ? raw.ir2Raw : null;
    const isDetected = typeof raw.irSensor2Detected === 'boolean' 
      ? raw.irSensor2Detected 
      : (typeof raw.ir2 === 'boolean' ? raw.ir2 : (rawVal !== null ? rawVal === 0 : false));
    irSensor2 = {
      connected: true,
      raw: rawVal,
      detected: isDetected
    };
  }

  return {
    deviceId: raw.deviceId || deviceId,
    deviceStatus: raw.deviceStatus || 'online',
    flameSensor,
    dht11,
    irSensor1,
    irSensor2,
    timestamp: typeof raw.timestamp === 'number' ? raw.timestamp : Date.now()
  };
}

/**
 * Calculates human-readable time format from timestamp
 */
export function formatSensorTimestamp(timestamp: number): string {
  if (!timestamp) return 'No timestamp';
  const d = new Date(timestamp);
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

/**
 * Calculates relative time string e.g. "5s ago", "2m ago"
 */
export function formatRelativeTime(timestamp: number): string {
  if (!timestamp) return 'Never';
  const elapsedMs = Math.max(0, Date.now() - timestamp);
  const seconds = Math.floor(elapsedMs / 1000);
  if (seconds < 5) return 'Just now';
  if (seconds < 60) return `${seconds}s ago`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  return `${hours}h ago`;
}

/**
 * Evaluates whether the ESP32 is actively uploading data within the 30-second window
 */
export function evaluateDeviceLiveStatus(timestamp?: number | null): DeviceLiveStatus {
  if (!timestamp || typeof timestamp !== 'number') return 'OFFLINE';
  const ageMs = Date.now() - timestamp;
  return ageMs <= STALE_THRESHOLD_MS ? 'ONLINE' : 'OFFLINE';
}

/**
 * Computes an estimated Heat Index in °C
 */
export function computeHeatIndexC(tempC: number, humidity: number): number {
  if (tempC < 20 || humidity < 30) return tempC;
  return tempC + (humidity - 40) * 0.1;
}

/**
 * Real-time listener for ESP32 DHT readings in Firebase Realtime Database
 * @param deviceId - e.g. "SAFEHUB_ESP32_01"
 * @param onUpdate - callback receiving real-time state
 * @returns unsubscribe function to clean up listener
 */
export function subscribeEsp32RealtimeSensors(
  deviceId: string = 'SAFEHUB_ESP32_01',
  onUpdate: (state: SensorListenerState) => void
): Unsubscribe {
  const dbPath = `sensorData/${deviceId}`;
  const sensorRef = ref(rtdb, dbPath);

  // Notify initial connecting state
  onUpdate({
    data: null,
    telemetry: null,
    rawPayload: null,
    status: 'CONNECTING',
    lastUpdatedText: 'Connecting to Firebase Realtime Database...',
    secondsSinceLastUpdate: null,
    errorMessage: null,
    isLoading: true
  });

  const unsubscribe = onValue(
    sensorRef,
    (snapshot) => {
      if (snapshot.exists()) {
        const raw = snapshot.val();

        // Parse unified telemetry (supports both nested and flat legacy schemas)
        const telemetry = parseUnifiedSensorTelemetry(raw, deviceId);

        // Derive legacy RealtimeSensorData from unified telemetry for backward compat
        const dht = telemetry.dht11;
        const sensorData: RealtimeSensorData = {
          deviceId: telemetry.deviceId,
          humidity: dht.humidity !== null ? dht.humidity : (typeof raw.humidity === 'number' ? Number(raw.humidity.toFixed(1)) : 0),
          sensor: raw.sensor || 'DHT11',
          temperature: dht.temperature !== null ? dht.temperature : (typeof raw.temperature === 'number' ? Number(raw.temperature.toFixed(1)) : 0),
          timestamp: telemetry.timestamp
        };

        const ageMs = Date.now() - telemetry.timestamp;
        const secondsAgo = Math.floor(ageMs / 1000);
        const isLive = ageMs <= STALE_THRESHOLD_MS;

        onUpdate({
          data: sensorData,
          telemetry,
          rawPayload: raw,
          status: isLive ? 'ONLINE' : 'OFFLINE',
          lastUpdatedText: formatRelativeTime(telemetry.timestamp),
          secondsSinceLastUpdate: secondsAgo,
          errorMessage: null,
          isLoading: false
        });
      } else {
        // Path does not exist in Realtime Database yet
        onUpdate({
          data: null,
          telemetry: null,
          rawPayload: null,
          status: 'OFFLINE',
          lastUpdatedText: `Waiting for ${deviceId} to push readings...`,
          secondsSinceLastUpdate: null,
          errorMessage: null,
          isLoading: false
        });
      }
    },
    (error) => {
      console.error('[Firebase RTDB Error]', error);
      onUpdate({
        data: null,
        telemetry: null,
        rawPayload: null,
        status: 'ERROR',
        lastUpdatedText: 'Database connection failed',
        secondsSinceLastUpdate: null,
        errorMessage: error.message || 'Permission denied or network failure',
        isLoading: false
      });
    }
  );

  return unsubscribe;
}
