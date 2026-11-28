// Hardware service — real-time Firestore listener for ESP32 hardware state
// Used by HardwareDashboard and AdminDashboard hardware tab
import {
  collection, doc, setDoc, getDoc, getDocs,
  onSnapshot, addDoc, query, orderBy, limit, where
} from 'firebase/firestore';
import { db } from './firebase';
import type {
  ESP32HardwareState,
  FirestoreHardwareState,
  HardwareEvent,
  DHT22Payload,
  FlamePayload,
  OccupancyPayload,
  HeartbeatPayload
} from '../types/hardware';

const HARDWARE_COLLECTION = 'hardware_state';
const HARDWARE_EVENTS_COLLECTION = 'hardware_events';

// ─── Firestore Listeners ──────────────────────────────────────────────────

/**
 * Subscribe to real-time hardware state for a specific device.
 * Returns unsubscribe function.
 */
export function subscribeHardwareState(
  deviceId: string,
  callback: (state: FirestoreHardwareState | null) => void
): () => void {
  const docRef = doc(db, HARDWARE_COLLECTION, deviceId);
  return onSnapshot(
    docRef,
    (snap) => {
      if (snap.exists()) {
        callback(snap.data() as FirestoreHardwareState);
      } else {
        callback(null);
      }
    },
    () => callback(null)
  );
}

/**
 * Subscribe to all hardware states (for admin overview).
 */
export function subscribeAllHardwareStates(
  callback: (states: FirestoreHardwareState[]) => void
): () => void {
  const col = collection(db, HARDWARE_COLLECTION);
  return onSnapshot(
    col,
    (snap) => {
      callback(snap.docs.map((d) => d.data() as FirestoreHardwareState));
    },
    () => callback([])
  );
}

/**
 * Subscribe to recent hardware events (last 50).
 */
export function subscribeHardwareEvents(
  deviceId: string | null,
  callback: (events: HardwareEvent[]) => void
): () => void {
  const col = collection(db, HARDWARE_EVENTS_COLLECTION);
  const q = deviceId
    ? query(col, where('deviceId', '==', deviceId), orderBy('timestamp', 'desc'), limit(50))
    : query(col, orderBy('timestamp', 'desc'), limit(50));

  return onSnapshot(
    q,
    (snap) => {
      callback(snap.docs.map((d) => ({ id: d.id, ...d.data() } as HardwareEvent)));
    },
    () => callback([])
  );
}

// ─── Fallback In-Memory State (for simulator / offline mode) ──────────────

let inMemoryHardwareState: FirestoreHardwareState | null = null;
let hwStateListeners: Array<(s: FirestoreHardwareState | null) => void> = [];

export function getInMemoryHardwareState(): FirestoreHardwareState | null {
  return inMemoryHardwareState;
}

export function setInMemoryHardwareState(state: FirestoreHardwareState) {
  inMemoryHardwareState = state;
  hwStateListeners.forEach((cb) => cb(state));
}

export function onInMemoryHardwareStateChange(
  cb: (s: FirestoreHardwareState | null) => void
): () => void {
  hwStateListeners.push(cb);
  if (inMemoryHardwareState) cb(inMemoryHardwareState);
  return () => {
    hwStateListeners = hwStateListeners.filter((f) => f !== cb);
  };
}

// ─── Write helpers (called by simulator or test mode) ─────────────────────

export async function writeHardwareStateToFirestore(
  state: FirestoreHardwareState
): Promise<void> {
  try {
    await setDoc(doc(db, HARDWARE_COLLECTION, state.deviceId), state, { merge: true });
  } catch {
    // Firestore offline — update in-memory only
    setInMemoryHardwareState(state);
  }
}

export async function logHardwareEvent(
  event: Omit<HardwareEvent, 'id'>
): Promise<void> {
  try {
    await addDoc(collection(db, HARDWARE_EVENTS_COLLECTION), event);
  } catch {
    // offline — ignore event log
  }
}

// ─── Simulator helpers ────────────────────────────────────────────────────

export function buildSimulatedHardwareState(
  overrides: Partial<FirestoreHardwareState> = {}
): FirestoreHardwareState {
  const now = Date.now();
  return {
    deviceId: 'SIM-ESP32-01',
    shelterId: 'shelter_central_high',
    firmwareVersion: '1.4.2-sim',
    online: true,
    lastHeartbeatAt: now,
    wifiRssi: -58,
    freeHeapBytes: 182400,
    uptimeSeconds: 3600,

    // DHT22
    dht22TempC: 28.4,
    dht22Humidity: 72.1,
    dht22HeatIndex: 31.2,
    dht22Status: 'ok',

    // Flame
    flameDetected: false,
    flameRaw: 3800,
    flameStatus: 'ok',

    // IR occupancy
    irOccupancy: 48,
    irCapacity: 120,
    ir1Status: 'ok',
    ir2Status: 'ok',

    // GSM
    gsmConnected: true,
    gsmSignal: 18,
    gsmNetwork: 'Airtel IN',
    gsmStatus: 'ok',

    // Buzzer
    buzzerActive: false,
    buzzerPattern: 'off',

    // LEO
    leoAvailable: true,
    leoListening: false,
    leoMicStatus: 'ok',

    emergencyActive: false,
    lastEmergencyType: null,
    simMode: true,
    updatedAt: now,
    ...overrides
  };
}

// ─── Sensor-status helpers used by UI ────────────────────────────────────

/** Returns true if the hardware node has sent a heartbeat in the last 90s */
export function isDeviceOnline(state: FirestoreHardwareState | null): boolean {
  if (!state || !state.lastHeartbeatAt) return false;
  return Date.now() - state.lastHeartbeatAt < 90_000;
}

/** Human-readable uptime string */
export function formatUptime(seconds: number): string {
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = seconds % 60;
  if (h > 0) return `${h}h ${m}m`;
  if (m > 0) return `${m}m ${s}s`;
  return `${s}s`;
}
