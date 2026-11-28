// src/services/fireAlertService.ts
// Real-time Fire Detection, Deduplication State Machine & Broadcast Engine

import { ref, onValue, set } from 'firebase/database';
import type { Unsubscribe } from 'firebase/database';
import { rtdb } from './firebase';
import { getDeviceLocation } from './deviceLocation';
import { createAlert } from './db';
import { emergencyAudio } from '../utils/emergencyAudio';
import { voiceSynthesis } from './voiceSynthesis';
import type {
  FireIncident,
  FireAlertTriggerPayload
} from '../types/fireAlert';
import type { UnifiedESP32SensorPayload } from '../types/hardware';
import { parseUnifiedSensorTelemetry } from './realtimeSensors';

const INCIDENTS_RTDB_PATH = 'fireIncidents';
const SENSOR_PATH = 'sensorData/SAFEHUB_ESP32_01';
const LOCAL_INCIDENTS_KEY = 'safehub_fire_incidents_cache';
const CROSS_TAB_FIRE_CLAIM_KEY = 'safehub_active_fire_claim';
const CROSS_TAB_RESOLVE_CLAIM_KEY = 'safehub_resolve_fire_claim';
const CROSS_TAB_FIRE_COOLDOWN_MS = 10_000;

// In-memory state machine for active fire detection session
export class FireAlertManager {
  private lastFlameState: 'SAFE' | 'FIRE_DETECTED' = 'SAFE';
  private activeIncident: FireIncident | null = null;
  private incidentListeners: Set<(incidents: FireIncident[]) => void> = new Set();
  private activeAlertListeners: Set<(active: FireIncident | null) => void> = new Set();
  private allIncidents: FireIncident[] = [];
  private rtdbUnsub: Unsubscribe | null = null;
  private incRtdbUnsub: Unsubscribe | null = null;
  private isInitialized = false;
  private triggerPromise: Promise<FireIncident> | null = null;
  private resolvePromise: Promise<void> | null = null;
  private announcedIncidentIds: Set<string> = new Set();

  constructor() {
    this.loadCachedIncidents();
  }

  private loadCachedIncidents() {
    if (typeof window !== 'undefined') {
      try {
        const cached = localStorage.getItem(LOCAL_INCIDENTS_KEY);
        if (cached) {
          this.allIncidents = JSON.parse(cached);
          const active = this.allIncidents.find((i) => i.status === 'ACTIVE');
          if (active) {
            this.activeIncident = active;
            this.lastFlameState = 'FIRE_DETECTED';
          }
        }
      } catch {}
    }
  }

  private persistLocalIncidents() {
    if (typeof window !== 'undefined') {
      try {
        localStorage.setItem(LOCAL_INCIDENTS_KEY, JSON.stringify(this.allIncidents.slice(0, 50)));
      } catch {}
    }
  }

  private tryClaimCrossTabFire(incidentId: string): boolean {
    if (typeof window === 'undefined' || !window.localStorage) return true;
    try {
      const now = Date.now();
      const raw = window.localStorage.getItem(CROSS_TAB_FIRE_CLAIM_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed.ts === 'number' && now - parsed.ts < CROSS_TAB_FIRE_COOLDOWN_MS) {
          return false;
        }
      }
      window.localStorage.setItem(
        CROSS_TAB_FIRE_CLAIM_KEY,
        JSON.stringify({ incidentId, ts: now })
      );
      return true;
    } catch {
      return true;
    }
  }

  private tryClaimCrossTabResolve(incidentId: string): boolean {
    if (typeof window === 'undefined' || !window.localStorage) return true;
    try {
      const now = Date.now();
      const raw = window.localStorage.getItem(CROSS_TAB_RESOLVE_CLAIM_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        // Only deduplicate simultaneous tabs resolving the same incidentId
        if (parsed && parsed.incidentId === incidentId) {
          return false;
        }
      }
      window.localStorage.setItem(
        CROSS_TAB_RESOLVE_CLAIM_KEY,
        JSON.stringify({ incidentId, ts: now })
      );
      window.localStorage.removeItem(CROSS_TAB_FIRE_CLAIM_KEY);
      return true;
    } catch {
      return true;
    }
  }

  /**
   * Initializes the persistent RTDB sensor stream monitor (idempotent)
   */
  public init() {
    if (this.isInitialized) return;
    this.isInitialized = true;

    // 1. Subscribe to sensor telemetry
    const sensorRef = ref(rtdb, SENSOR_PATH);
    this.rtdbUnsub = onValue(sensorRef, (snapshot) => {
      if (snapshot.exists()) {
        const raw = snapshot.val();
        const telemetry = parseUnifiedSensorTelemetry(raw, 'SAFEHUB_ESP32_01');
        void this.processSensorTelemetry(telemetry);
      }
    });

    // 2. Also subscribe to historical fire incidents in RTDB
    try {
      const incRef = ref(rtdb, INCIDENTS_RTDB_PATH);
      this.incRtdbUnsub = onValue(incRef, (snapshot) => {
        if (snapshot.exists()) {
          const val = snapshot.val();
          const items: FireIncident[] = Object.values(val);
          items.sort((a, b) => b.detectedAt - a.detectedAt);
          this.allIncidents = items;
          this.persistLocalIncidents();
          this.notifyIncidentListeners();
        }
      });
    } catch {}
  }

  public destroy() {
    if (this.rtdbUnsub) {
      try { this.rtdbUnsub(); } catch {}
      this.rtdbUnsub = null;
    }
    if (this.incRtdbUnsub) {
      try { this.incRtdbUnsub(); } catch {}
      this.incRtdbUnsub = null;
    }
    this.isInitialized = false;
  }

  /**
   * Main idempotent state machine processor for incoming ESP32 sensor telemetry
   */
  public async processSensorTelemetry(telemetry: UnifiedESP32SensorPayload) {
    const isFlame = Boolean(
      telemetry.flameSensor.detected ||
      telemetry.flameSensor.flameDetected ||
      (typeof telemetry.flameSensor.status === 'string' &&
        telemetry.flameSensor.status.toUpperCase().includes('FIRE'))
    );

    const currentState: 'SAFE' | 'FIRE_DETECTED' = isFlame ? 'FIRE_DETECTED' : 'SAFE';

    // SCENARIO 1: Transition SAFE -> FIRE_DETECTED (Fresh fire outbreak)
    if (this.lastFlameState === 'SAFE' && currentState === 'FIRE_DETECTED') {
      this.lastFlameState = 'FIRE_DETECTED';
      await this.triggerNewFireAlert(telemetry);
      return;
    }

    // SCENARIO 2: Still FIRE_DETECTED (Subsequent 5-second telemetry uploads during fire)
    if (this.lastFlameState === 'FIRE_DETECTED' && currentState === 'FIRE_DETECTED') {
      return;
    }

    // SCENARIO 3: Transition FIRE_DETECTED -> SAFE (Fire extinguished or sensor cleared)
    if (this.lastFlameState === 'FIRE_DETECTED' && currentState === 'SAFE') {
      this.lastFlameState = 'SAFE';
      await this.resolveActiveFireAlert();
      return;
    }

    // SCENARIO 4: Still SAFE
    this.lastFlameState = 'SAFE';
  }

  /**
   * Triggers a new fire alert incident and broadcasts across all channels
   */
  public async triggerNewFireAlert(telemetry?: UnifiedESP32SensorPayload, notes?: string): Promise<FireIncident> {
    // If an active incident already exists, return it immediately
    if (this.activeIncident && this.activeIncident.status === 'ACTIVE') {
      return this.activeIncident;
    }

    // If a trigger is already in flight, await the exact same promise (true async mutex)
    if (this.triggerPromise) {
      return this.triggerPromise;
    }

    this.triggerPromise = this.executeTriggerNewFireAlert(telemetry, notes).finally(() => {
      this.triggerPromise = null;
    });

    return this.triggerPromise;
  }

  private async executeTriggerNewFireAlert(
    telemetry?: UnifiedESP32SensorPayload,
    notes?: string
  ): Promise<FireIncident> {
    const detectedAt = Date.now();
    const incidentId = `FIRE_INC_${detectedAt}`;
    const location = await getDeviceLocation('SAFEHUB_ESP32_01');

    // Re-check after async await
    if (this.activeIncident && this.activeIncident.status === 'ACTIVE') {
      return this.activeIncident;
    }

    const newIncident: FireIncident = {
      id: incidentId,
      deviceId: 'SAFEHUB_ESP32_01',
      type: 'FIRE',
      status: 'ACTIVE',
      detectedAt,
      resolvedAt: null,
      deviceLocation: {
        shelterId: location.shelterId,
        shelterName: location.shelterName,
        address: location.address,
        latitude: location.latitude,
        longitude: location.longitude
      },
      flameSensor: {
        detected: true,
        raw: telemetry?.flameSensor?.raw ?? 0,
        status: 'FIRE_DETECTED',
        analogRaw: telemetry?.flameSensor?.analogRaw ?? null
      },
      notifications: {
        telegram: { sent: false },
        inApp: { broadcast: false },
        push: { status: 'pending_fcm_configuration' }
      },
      notes: notes || 'Automated flame detection trigger from ESP32 edge node'
    };

    this.activeIncident = newIncident;
    this.allIncidents.unshift(newIncident);
    this.persistLocalIncidents();
    this.notifyActiveListeners();
    this.notifyIncidentListeners();

    // Only one browser tab should claim external broadcasts + spoken announcement for this fire
    const isLeaderForFire = this.tryClaimCrossTabFire(incidentId);

    // 1. Play in-app audio siren & Leo Spoken Emergency Warning (deduplicated, highest priority)
    if (isLeaderForFire) {
      emergencyAudio.startFireAlarm();
      if (!this.announcedIncidentIds.has(incidentId)) {
        this.announcedIncidentIds.add(incidentId);
        voiceSynthesis
          .speak(
            `Emergency alert! Active flame detected in ${location.shelterName}. Please evacuate to the designated assembly area immediately!`,
            { priority: 'fire', dedupeKey: `fire_${incidentId}` }
          )
          .catch(() => {});
      }

      // 2. Broadcast in-app Alert & Notification into SAFEHUB
      try {
        const alertId = await createAlert({
          category: 'sos',
          severity: 'Critical',
          title: '🔥 FIRE EMERGENCY DETECTED',
          description: `Active flame detected by node SAFEHUB_ESP32_01 at ${location.shelterName} (${location.address}). Immediate emergency response required!`,
          affectedArea: location.shelterName,
          relatedShelterId: location.shelterId,
          relatedDeviceId: 'SAFEHUB_ESP32_01',
          recipients: ['all']
        });
        newIncident.notifications.inApp = {
          broadcast: true,
          alertId,
          broadcastAt: Date.now()
        };
      } catch (err) {
        console.warn('[FireAlert] In-app alert dispatch fallback:', err);
      }

      // 3. Trigger Backend Telegram Automation (Trusted server-side dispatch)
      try {
        const payload: FireAlertTriggerPayload = {
          incidentId,
          deviceId: 'SAFEHUB_ESP32_01',
          detectedAt,
          location: {
            shelterName: location.shelterName,
            address: location.address,
            latitude: location.latitude,
            longitude: location.longitude
          },
          flameSensor: {
            detected: true,
            raw: telemetry?.flameSensor?.raw ?? 0,
            status: 'FIRE_DETECTED'
          }
        };

        const res = await fetch('/api/alerts/fire', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload)
        });

        if (res.ok) {
          const data = await res.json();
          newIncident.notifications.telegram = {
            sent: data.ok === true,
            sentAt: Date.now(),
            messageId: data.telegramMessageId || data.messageId,
            error: data.error || null
          };
        } else {
          newIncident.notifications.telegram = {
            sent: false,
            error: `HTTP ${res.status}`
          };
        }
      } catch (err: any) {
        newIncident.notifications.telegram = {
          sent: false,
          error: err.message
        };
      }

      // 4. Save incident to Firebase RTDB
      this.saveIncidentToFirebase(newIncident);
    }

    this.persistLocalIncidents();
    this.notifyIncidentListeners();
    this.notifyActiveListeners();

    return newIncident;
  }

  /**
   * Resolves the current active fire incident
   */
  public async resolveActiveFireAlert(): Promise<void> {
    if (!this.activeIncident) return;
    if (this.resolvePromise) {
      return this.resolvePromise;
    }

    this.resolvePromise = this.executeResolveActiveFireAlert().finally(() => {
      this.resolvePromise = null;
    });

    return this.resolvePromise;
  }

  private async executeResolveActiveFireAlert(): Promise<void> {
    const incidentToResolve = this.activeIncident;
    if (!incidentToResolve) return;

    // Synchronously clear activeIncident and reset flame state before any await
    this.activeIncident = null;
    this.lastFlameState = 'SAFE';

    const resolvedAt = Date.now();
    incidentToResolve.status = 'RESOLVED';
    incidentToResolve.resolvedAt = resolvedAt;

    // Stop continuous audio siren
    emergencyAudio.stopFireAlarm();
    this.notifyActiveListeners();
    this.notifyIncidentListeners();
    this.persistLocalIncidents();

    const isLeaderForResolve = this.tryClaimCrossTabResolve(incidentToResolve.id);
    if (!isLeaderForResolve) {
      return;
    }

    emergencyAudio.playChime();
    voiceSynthesis
      .speak(
        `Attention shelter occupants. The fire hazard has been successfully cleared and safety conditions are restored.`,
        { priority: 'fire', dedupeKey: `fire_resolved_${incidentToResolve.id}` }
      )
      .catch(() => {});

    // Notify backend that fire is cleared
    try {
      await fetch('/api/alerts/fire/resolve', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          incidentId: incidentToResolve.id,
          deviceId: incidentToResolve.deviceId,
          resolvedAt
        })
      });
    } catch {}

    // Save updated incident
    this.saveIncidentToFirebase(incidentToResolve);
    this.persistLocalIncidents();
    this.notifyActiveListeners();
    this.notifyIncidentListeners();
  }

  private async saveIncidentToFirebase(incident: FireIncident) {
    try {
      const incRef = ref(rtdb, `${INCIDENTS_RTDB_PATH}/${incident.id}`);
      await set(incRef, incident);
    } catch {
      try {
        const nestedRef = ref(rtdb, `sensorData/${incident.deviceId}/activeFireIncident`);
        await set(nestedRef, incident);
      } catch {}
    }
  }

  // --- Subscription Listeners ---
  public subscribeIncidents(callback: (incidents: FireIncident[]) => void): () => void {
    this.incidentListeners.add(callback);
    callback(this.allIncidents);
    return () => this.incidentListeners.delete(callback);
  }

  public subscribeActiveAlert(callback: (active: FireIncident | null) => void): () => void {
    this.activeAlertListeners.add(callback);
    callback(this.activeIncident);
    return () => this.activeAlertListeners.delete(callback);
  }

  private notifyIncidentListeners() {
    this.incidentListeners.forEach((cb) => cb([...this.allIncidents]));
  }

  private notifyActiveListeners() {
    this.activeAlertListeners.forEach((cb) => cb(this.activeIncident));
  }

  public getActiveIncident(): FireIncident | null {
    return this.activeIncident;
  }

  public getAllIncidents(): FireIncident[] {
    return [...this.allIncidents];
  }

  // --- Software Testing & Simulation Controls ---
  public async simulateFireDetection(notes = 'Software simulation test event'): Promise<FireIncident> {
    return this.triggerNewFireAlert(undefined, notes);
  }

  public async simulateFireResolution(): Promise<void> {
    return this.resolveActiveFireAlert();
  }
}

const globalRef = globalThis as typeof globalThis & {
  __SAFEHUB_FIRE_ALERT_SERVICE__?: FireAlertManager;
};

export const fireAlertService: FireAlertManager =
  globalRef.__SAFEHUB_FIRE_ALERT_SERVICE__ ??
  (globalRef.__SAFEHUB_FIRE_ALERT_SERVICE__ = new FireAlertManager());
