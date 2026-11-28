// src/services/entranceVoiceSync.ts
// Real-time synchronization between ESP32 gate events (GPIO 33 Entrance / GPIO 27 Exit)
// and Laptop Leo audio through the centralized voiceSynthesis priority queue.

import { ref, onValue } from 'firebase/database';
import type { Unsubscribe } from 'firebase/database';
import { rtdb } from './firebase';
import { voiceSynthesis } from './voiceSynthesis';
import { leoBrain } from './leoBrain';

export interface EntranceDialogueEvent {
  eventId: string;
  eventType?: 'ENTERED' | 'EXITED' | 'CLEAR' | string;
  pin?: number;
  sensor?: string;
  state?: string;
  beamState?: string;
  detected?: boolean;
  raw?: number;
  verified?: boolean;
  name?: string;
  announcement?: string;
  timestamp: number;
}

export type EntranceSyncListener = (event: EntranceDialogueEvent) => void;

export const ENTRANCE_ANNOUNCEMENT_TEXT = 'Someone has entered the base.';
export const EXIT_ANNOUNCEMENT_TEXT = 'Someone has left the base.';

/**
 * Checks whether an event represents a BEAM CLEAR state.
 */
export function isBeamClearEvent(event: Partial<EntranceDialogueEvent>): boolean {
  if (event.detected === false) return true;
  const s = String(
    event.state ||
    event.beamState ||
    (event as any).status ||
    (event as any).primaryValueText ||
    event.eventType ||
    ''
  ).toUpperCase();
  return (
    s.includes('BEAM CLEAR') ||
    s === 'CLEAR' ||
    s === 'BEAM_CLEAR' ||
    s === 'IDLE'
  );
}

/**
 * Checks whether an event represents a BEAM BROKEN / Transit state.
 */
export function isBeamBrokenEvent(event: Partial<EntranceDialogueEvent>): boolean {
  if (event.detected === true) return true;
  const s = String(
    event.state ||
    event.beamState ||
    (event as any).status ||
    (event as any).primaryValueText ||
    event.eventType ||
    ''
  ).toUpperCase();
  return (
    s.includes('BEAM BROKEN') ||
    s.includes('TRANSIT') ||
    s === 'ENTERED' ||
    s === 'EXITED' ||
    s === 'APPROACHING' ||
    s === 'EXITING'
  );
}

/**
 * Resolves the voice announcement text for gate sensor events.
 * Returns:
 * - "Someone has entered the base." for GPIO33 BEAM BROKEN / ENTERED
 * - "Someone has left the base." for GPIO27 BEAM BROKEN / EXITED
 * - null for BEAM CLEAR on either or both sensors (no announcement generated)
 */
export function resolveGateAnnouncementText(event: EntranceDialogueEvent): string | null {
  // 1. BEAM CLEAR: When GPIO33, GPIO27, or both report BEAM CLEAR, do not generate any voice announcement
  if (isBeamClearEvent(event)) {
    return null;
  }

  // 2. Exit sensor - GPIO27 (BEAM BROKEN / EXITED)
  const isExit =
    event.eventType === 'EXITED' ||
    event.state === 'EXITING' ||
    event.sensor === 'IR2_EXIT' ||
    event.pin === 27 ||
    String(event.sensor).includes('2') ||
    String(event.sensor).toUpperCase().includes('EXIT') ||
    String(event.state).toUpperCase().includes('EXIT') ||
    String(event.beamState).toUpperCase().includes('EXIT');

  if (isExit) {
    return EXIT_ANNOUNCEMENT_TEXT;
  }

  // 3. Entrance sensor - GPIO33 (BEAM BROKEN / ENTERED)
  const isEntrance =
    event.eventType === 'ENTERED' ||
    event.state === 'APPROACHING' ||
    event.sensor === 'IR1_ENTRY' ||
    event.pin === 33 ||
    String(event.sensor).includes('1') ||
    String(event.sensor).toUpperCase().includes('ENTR') ||
    String(event.state).toUpperCase().includes('ENTR') ||
    String(event.beamState).toUpperCase().includes('ENTR') ||
    isBeamBrokenEvent(event);

  if (isEntrance) {
    return ENTRANCE_ANNOUNCEMENT_TEXT;
  }

  return null;
}

export class EntranceVoiceSyncService {
  private processedEventIds: Set<string> = new Set();
  private unsubscribes: Unsubscribe[] = [];
  private listeners: Set<EntranceSyncListener> = new Set();
  private isEnabled = true;
  private sessionStartedAt = Date.now();

  // Edge-detection beam state tracking (pin 33 entrance, pin 27 exit)
  // Prevents repeated voice announcements while a beam remains broken
  private beamStates: Record<number, 'BROKEN' | 'CLEAR'> = { 33: 'CLEAR', 27: 'CLEAR' };
  private lastTriggerTimes: Record<number, number> = { 33: 0, 27: 0 };

  public init() {
    if (this.unsubscribes.length > 0) return;
    this.sessionStartedAt = Date.now();

    try {
      // 1. Unified gate event stream (GPIO 33 ENTERED & GPIO 27 EXITED)
      const gateRef = ref(rtdb, 'shelterEvents/gate/latest');
      const unsubGate = onValue(
        gateRef,
        async (snapshot) => {
          if (!this.isEnabled || !snapshot.exists()) return;
          const val = snapshot.val() as EntranceDialogueEvent;
          await this.processIncomingEvent(val);
        },
        (err) => {
          console.warn('[EntranceVoiceSync] Gate RTDB listener error:', err);
        }
      );

      // 2. Legacy entrance arrival/dialogue stream (backwards compatibility, deduplicated by eventId)
      const dialogueRef = ref(rtdb, 'shelterEvents/entrance/dialogue');
      const unsubDialogue = onValue(
        dialogueRef,
        async (snapshot) => {
          if (!this.isEnabled || !snapshot.exists()) return;
          const val = snapshot.val() as EntranceDialogueEvent;
          await this.processIncomingEvent(val);
        },
        (err) => {
          console.warn('[EntranceVoiceSync] Dialogue RTDB listener error:', err);
        }
      );

      // 3. Telemetry stream for live sensor state tracking (detects BEAM BROKEN / BEAM CLEAR transitions)
      const telemetryRef = ref(rtdb, 'sensorData/SAFEHUB_ESP32_01');
      const unsubTelemetry = onValue(
        telemetryRef,
        async (snapshot) => {
          if (!this.isEnabled || !snapshot.exists()) return;
          const raw = snapshot.val();
          await this.processTelemetryUpdate(raw);
        },
        (err) => {
          console.warn('[EntranceVoiceSync] Telemetry RTDB listener error:', err);
        }
      );

      this.unsubscribes.push(unsubGate, unsubDialogue, unsubTelemetry);
    } catch (err) {
      console.warn('[EntranceVoiceSync] Failed to initialize Firebase listeners:', err);
    }
  }

  /**
   * Processes ESP32 periodic telemetry to track BEAM BROKEN (Transit) and BEAM CLEAR states.
   */
  public async processTelemetryUpdate(raw: any) {
    if (!raw || typeof raw !== 'object') return;

    // Check IR Sensor 1 (GPIO 33 - Entrance)
    const ir1 = raw.irSensor1;
    if (ir1 && typeof ir1 === 'object') {
      const isBroken = ir1.detected === true || ir1.raw === 0;
      if (isBroken) {
        if (this.beamStates[33] !== 'BROKEN') {
          const now = Date.now();
          if (now - (this.lastTriggerTimes[33] || 0) >= 3000) {
            await this.processIncomingEvent({
              eventId: `arr_telem_${raw.timestamp || now}`,
              eventType: 'ENTERED',
              state: 'BEAM BROKEN (Transit)',
              sensor: 'IR1_ENTRY',
              pin: 33,
              timestamp: raw.timestamp || now
            });
          }
        }
      } else {
        // ir1.detected === false -> BEAM CLEAR
        this.beamStates[33] = 'CLEAR';
      }
    }

    // Check IR Sensor 2 (GPIO 27 - Exit)
    const ir2 = raw.irSensor2;
    if (ir2 && typeof ir2 === 'object') {
      const isBroken = ir2.detected === true || ir2.raw === 0;
      if (isBroken) {
        if (this.beamStates[27] !== 'BROKEN') {
          const now = Date.now();
          if (now - (this.lastTriggerTimes[27] || 0) >= 3000) {
            await this.processIncomingEvent({
              eventId: `exit_telem_${raw.timestamp || now}`,
              eventType: 'EXITED',
              state: 'BEAM BROKEN (Transit)',
              sensor: 'IR2_EXIT',
              pin: 27,
              timestamp: raw.timestamp || now
            });
          }
        }
      } else {
        // ir2.detected === false -> BEAM CLEAR
        this.beamStates[27] = 'CLEAR';
      }
    }
  }

  public async processIncomingEvent(val: EntranceDialogueEvent | null | undefined) {
    if (!val || !val.eventId || !val.timestamp) return;

    // Do not replay old entrance/exit events from before the browser session started
    if (val.timestamp < this.sessionStartedAt) return;

    // Discard stale events older than 15s
    if (Date.now() - val.timestamp > 15000) return;

    // Deduplicate repeated Firebase events or reconnects (in-tab)
    if (this.processedEventIds.has(val.eventId)) return;
    this.processedEventIds.add(val.eventId);
    if (this.processedEventIds.size > 200) {
      const first = this.processedEventIds.values().next().value;
      if (first) this.processedEventIds.delete(first);
    }

    this.notifyListeners(val);

    const isExit =
      val.eventType === 'EXITED' ||
      val.state === 'EXITING' ||
      val.sensor === 'IR2_EXIT' ||
      val.pin === 27 ||
      String(val.sensor).includes('2') ||
      String(val.sensor).toUpperCase().includes('EXIT') ||
      String(val.state).toUpperCase().includes('EXIT');

    const pin = val.pin ?? (isExit ? 27 : 33);

    // 1. BEAM CLEAR: When GPIO33, GPIO27, or both report BEAM CLEAR, reset beam state and do NOT announce
    if (isBeamClearEvent(val)) {
      if (val.pin === 33 || val.pin === 27) {
        this.beamStates[val.pin] = 'CLEAR';
      } else {
        this.beamStates[33] = 'CLEAR';
        this.beamStates[27] = 'CLEAR';
      }
      return; // Do not generate voice announcement for BEAM CLEAR
    }

    // 2. BEAM BROKEN / Transit:
    if (isBeamBrokenEvent(val)) {
      // Do not announce repeatedly while a beam remains broken
      if (this.beamStates[pin] === 'BROKEN') {
        return;
      }

      const now = Date.now();
      if (now - (this.lastTriggerTimes[pin] || 0) < 3000) {
        return;
      }

      this.beamStates[pin] = 'BROKEN';
      this.lastTriggerTimes[pin] = now;
    }

    // Cross-tab claim so multiple open SAFEHUB tabs never speak the same IR event simultaneously
    if (!this.tryClaimCrossTabGateEvent(val.eventId)) return;

    await this.handleDialogueEvent(val);
  }

  private tryClaimCrossTabGateEvent(eventId: string): boolean {
    if (typeof window === 'undefined' || !window.localStorage) return true;
    try {
      const prefix = 'safehub_gate_event_claim_';
      const ttlMs = 60_000;
      const now = Date.now();
      const key = `${prefix}${eventId}`;
      const existing = window.localStorage.getItem(key);
      if (existing) {
        const ts = Number(existing);
        if (!Number.isNaN(ts) && now - ts < ttlMs) {
          return false;
        }
      }
      window.localStorage.setItem(key, String(now));

      // Prune expired gate event claims so localStorage never permanently blocks future events
      for (let i = window.localStorage.length - 1; i >= 0; i--) {
        const k = window.localStorage.key(i);
        if (k && k.startsWith(prefix) && k !== key) {
          const val = window.localStorage.getItem(k);
          const ts = val ? Number(val) : NaN;
          if (Number.isNaN(ts) || now - ts >= ttlMs) {
            window.localStorage.removeItem(k);
          }
        }
      }
      return true;
    } catch {
      return true;
    }
  }

  public async handleDialogueEvent(event: EntranceDialogueEvent) {
    const text = resolveGateAnnouncementText(event);
    if (!text) return; // Do not speak or queue empty announcement for BEAM CLEAR

    leoBrain.appendMessage('assistant', `Gatekeeper: ${text}`);
    // Use 'gate' priority: queued behind active fire/emergency alerts, never interrupts fire alerts
    await voiceSynthesis.speak(text, {
      priority: 'gate',
      dedupeKey: `gate_${event.eventId}`
    });
  }

  public getBeamState(pin: number): 'BROKEN' | 'CLEAR' {
    return this.beamStates[pin] || 'CLEAR';
  }

  public setBeamState(pin: number, state: 'BROKEN' | 'CLEAR') {
    this.beamStates[pin] = state;
    if (state === 'CLEAR') {
      this.lastTriggerTimes[pin] = 0;
    }
  }

  public resetBeamStates() {
    this.beamStates = { 33: 'CLEAR', 27: 'CLEAR' };
    this.lastTriggerTimes = { 33: 0, 27: 0 };
  }

  public subscribe(listener: EntranceSyncListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private notifyListeners(event: EntranceDialogueEvent) {
    this.listeners.forEach((cb) => {
      try {
        cb(event);
      } catch (e) {
        console.error(e);
      }
    });
  }

  public setEnabled(enabled: boolean) {
    this.isEnabled = enabled;
  }

  public destroy() {
    this.unsubscribes.forEach((unsub) => {
      try { unsub(); } catch {}
    });
    this.unsubscribes = [];
    this.resetBeamStates();
  }
}

const globalRef = globalThis as typeof globalThis & {
  __SAFEHUB_ENTRANCE_VOICE_SYNC__?: EntranceVoiceSyncService;
};

export const entranceVoiceSync: EntranceVoiceSyncService =
  globalRef.__SAFEHUB_ENTRANCE_VOICE_SYNC__ ??
  (globalRef.__SAFEHUB_ENTRANCE_VOICE_SYNC__ = new EntranceVoiceSyncService());
