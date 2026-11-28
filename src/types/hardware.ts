// Hardware-specific TypeScript types for SAFEHUB IoT integration
// Extends existing types/index.ts — do NOT duplicate those types here

// ─── ESP32 Hardware Node ────────────────────────────────────────────────────

export type HardwareSensorStatus = 'ok' | 'error' | 'no_data' | 'disconnected';

export type DeviceLiveStatus = 'ONLINE' | 'OFFLINE' | 'CONNECTING' | 'ERROR';

export type SensorCardStatus = 'ONLINE' | 'OFFLINE' | 'NOT_CONNECTED' | 'AWAITING_DATA' | 'CONNECTING' | 'ERROR';

export interface SensorDefinition {
  id: string;
  name: string;
  type: string;
  category: 'environmental' | 'safety' | 'occupancy';
  deviceId: string | null;
  gpioPin?: string;
  description: string;
  unit: string;
}

export interface RealtimeSensorData {
  deviceId: string;
  humidity: number;
  sensor: string;       // e.g. "DHT11", "DHT22"
  temperature: number;
  timestamp: number;
}

// ─── Complete Real-time Multi-Sensor Telemetry Schema ───────────────────────

export interface FlameSensorTelemetry {
  connected: boolean;
  raw: number | null;
  detected: boolean;
  flameDetected: boolean;
  status?: string;
  analogRaw?: number | null;
}

export interface DHT11Telemetry {
  connected: boolean;
  temperature: number | null;
  humidity: number | null;
}

export interface IRSensorTelemetry {
  connected: boolean;
  raw: number | null;
  detected: boolean;
}

export interface UnifiedESP32SensorPayload {
  deviceId: string;
  deviceStatus: string;
  flameSensor: FlameSensorTelemetry;
  dht11: DHT11Telemetry;
  irSensor1: IRSensorTelemetry;
  irSensor2: IRSensorTelemetry;
  timestamp: number;
}

export interface DHT22Reading {
  tempC: number;
  humidity: number;
  heatIndexC: number;
  timestamp: number;
  status: HardwareSensorStatus;
}

export interface FlameSensorReading {
  flameDetected: boolean;
  rawAnalog: number;        // 0-4095 (ADC12)
  thresholdValue: number;
  timestamp: number;
  status: HardwareSensorStatus;
}

export interface IRCounterState {
  occupancy: number;
  capacity: number;
  lastEntryAt: number | null;
  lastExitAt: number | null;
  ir1Status: HardwareSensorStatus;  // outer IR
  ir2Status: HardwareSensorStatus;  // inner IR
  lastDirection: 'entry' | 'exit' | 'none';
}

export interface GSMStatus {
  connected: boolean;
  signalStrength: number;   // 0-31 (AT+CSQ)
  networkName: string;
  smsSent: number;
  lastSmsSentAt: number | null;
  lastError: string | null;
  status: HardwareSensorStatus;
}

export interface BuzzerState {
  active: boolean;
  pattern: 'off' | 'slow' | 'fast' | 'continuous';
  activatedBy: 'flame' | 'flood' | 'sos' | 'test' | null;
  activatedAt: number | null;
}

export interface LEOStatus {
  available: boolean;
  listening: boolean;
  speaking: boolean;
  lastActivatedAt: number | null;
  micStatus: HardwareSensorStatus;
  speakerStatus: HardwareSensorStatus;
  lastQuery: string | null;
  lastResponse: string | null;
  conversationTurnCount: number;
}

export interface ESP32HardwareState {
  deviceId: string;
  shelterId: string;
  firmwareVersion: string;
  online: boolean;
  lastHeartbeatAt: number | null;
  wifiRssi: number;         // dBm
  freeHeapBytes: number;
  uptimeSeconds: number;

  // Per-sensor states
  dht22: DHT22Reading | null;
  flame: FlameSensorReading | null;
  irCounter: IRCounterState | null;
  gsm: GSMStatus | null;
  buzzer: BuzzerState;
  leo: LEOStatus | null;

  // Aggregated flags
  emergencyActive: boolean;
  lastEmergencyType: 'flame' | 'flood' | 'sos' | null;
  simMode: boolean;
}

// ─── Firebase Firestore document shapes ────────────────────────────────────

/** Stored at: devices/{deviceId}/hardware_state  (subcollection doc) */
export interface FirestoreHardwareState {
  deviceId: string;
  shelterId: string;
  firmwareVersion: string;
  online: boolean;
  lastHeartbeatAt: number;
  wifiRssi: number;
  freeHeapBytes: number;
  uptimeSeconds: number;
  dht22TempC: number | null;
  dht22Humidity: number | null;
  dht22HeatIndex: number | null;
  dht22Status: HardwareSensorStatus;
  flameDetected: boolean | null;
  flameRaw: number | null;
  flameStatus: HardwareSensorStatus;
  irOccupancy: number | null;
  irCapacity: number | null;
  ir1Status: HardwareSensorStatus;
  ir2Status: HardwareSensorStatus;
  gsmConnected: boolean | null;
  gsmSignal: number | null;
  gsmNetwork: string | null;
  gsmStatus: HardwareSensorStatus;
  buzzerActive: boolean;
  buzzerPattern: BuzzerState['pattern'];
  leoAvailable: boolean | null;
  leoListening: boolean | null;
  leoMicStatus: HardwareSensorStatus;
  emergencyActive: boolean;
  lastEmergencyType: ESP32HardwareState['lastEmergencyType'];
  simMode: boolean;
  updatedAt: number;
}

/** Stored at: hardware_events/{id} */
export interface HardwareEvent {
  id: string;
  deviceId: string;
  shelterId: string;
  eventType: 'flame_detected' | 'flame_cleared' | 'dht22_reading' | 'ir_entry' | 'ir_exit'
           | 'gsm_sms_sent' | 'buzzer_on' | 'buzzer_off' | 'leo_query' | 'heartbeat'
           | 'firmware_boot' | 'emergency_sos' | 'sensor_error';
  payload: Record<string, any>;
  severity: 'info' | 'warning' | 'critical';
  timestamp: number;
  simulated: boolean;
}

// ─── LEO Voice Assistant ────────────────────────────────────────────────────

export interface LEOVoiceRequest {
  deviceId: string;
  shelterId: string;
  audioBase64?: string;      // raw WAV/PCM from INMP441 — NOT sent to AI directly
  transcribedText: string;   // STT done on ESP32 or sent as text
  conversationHistory: Array<{ role: 'user' | 'assistant'; content: string }>;
  contextType: 'shelter_status' | 'sensor_reading' | 'general' | 'emergency';
}

export interface LEOVoiceResponse {
  reply: string;
  ttsAudioBase64?: string;   // returned only if TTS is server-side
  emergencyDetected: boolean;
  emergencyType?: string;
  timestamp: number;
}

// ─── Hardware API payloads ──────────────────────────────────────────────────

export interface HeartbeatPayload {
  deviceId: string;
  shelterId: string;
  firmwareVersion: string;
  wifiRssi: number;
  freeHeapBytes: number;
  uptimeSeconds: number;
  batteryPercent?: number;
  simMode?: boolean;
}

export interface DHT22Payload {
  deviceId: string;
  shelterId: string;
  tempC: number;
  humidity: number;
  heatIndexC?: number;
  simulated?: boolean;
}

export interface FlamePayload {
  deviceId: string;
  shelterId: string;
  flameDetected: boolean;
  rawAnalog: number;
  locationName?: string;
  coordinates?: { lat: number; lng: number };
  simulated?: boolean;
}

export interface OccupancyPayload {
  deviceId: string;
  shelterId: string;
  direction: 'entry' | 'exit';
  countDelta: number;
  ir1Triggered: boolean;
  ir2Triggered: boolean;
  simulated?: boolean;
}

export interface GSMSmsPayload {
  deviceId: string;
  shelterId: string;
  recipientPhone: string;
  message: string;
  eventType: string;
}
