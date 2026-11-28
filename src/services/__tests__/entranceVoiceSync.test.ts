import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  resolveGateAnnouncementText,
  isBeamClearEvent,
  isBeamBrokenEvent,
  ENTRANCE_ANNOUNCEMENT_TEXT,
  EXIT_ANNOUNCEMENT_TEXT,
  EntranceVoiceSyncService,
  type EntranceDialogueEvent
} from '../entranceVoiceSync';

// --- Mock Firebase and VoiceSynthesis dependencies ---
vi.mock('../firebase', () => ({
  rtdb: {}
}));

vi.mock('firebase/database', () => ({
  ref: vi.fn(),
  onValue: vi.fn()
}));

vi.mock('../voiceSynthesis', () => ({
  voiceSynthesis: {
    speak: vi.fn().mockResolvedValue(undefined)
  }
}));

vi.mock('../leoBrain', () => ({
  leoBrain: {
    appendMessage: vi.fn()
  }
}));

import { voiceSynthesis } from '../voiceSynthesis';

// Helper: build a valid gate event
function makeEvent(overrides: Partial<EntranceDialogueEvent> = {}): EntranceDialogueEvent {
  return {
    eventId: 'evt_001',
    eventType: 'ENTERED',
    timestamp: Date.now(),
    ...overrides
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// 1. resolveGateAnnouncementText & BEAM State Helper Tests
// ─────────────────────────────────────────────────────────────────────────────

describe('resolveGateAnnouncementText & Beam State Classification', () => {
  it('ENTRANCE_ANNOUNCEMENT_TEXT is "Someone has entered the base."', () => {
    expect(ENTRANCE_ANNOUNCEMENT_TEXT).toBe('Someone has entered the base.');
  });

  it('EXIT_ANNOUNCEMENT_TEXT is "Someone has left the base."', () => {
    expect(EXIT_ANNOUNCEMENT_TEXT).toBe('Someone has left the base.');
  });

  describe('Entrance detection (GPIO 33)', () => {
    it('returns "Someone has entered the base." when GPIO33 reports BEAM BROKEN (Transit)', () => {
      const text = resolveGateAnnouncementText(
        makeEvent({
          pin: 33,
          state: 'BEAM BROKEN (Transit)',
          sensor: 'IR1_ENTRY'
        })
      );
      expect(text).toBe(ENTRANCE_ANNOUNCEMENT_TEXT);
    });

    it('returns entrance text for ENTERED eventType', () => {
      expect(resolveGateAnnouncementText(makeEvent({ eventType: 'ENTERED', pin: 33 }))).toBe(
        ENTRANCE_ANNOUNCEMENT_TEXT
      );
    });

    it('returns entrance text for state=APPROACHING', () => {
      expect(
        resolveGateAnnouncementText(makeEvent({ eventType: undefined, state: 'APPROACHING', pin: 33 }))
      ).toBe(ENTRANCE_ANNOUNCEMENT_TEXT);
    });

    it('returns entrance text for sensor=IR1_ENTRY', () => {
      expect(
        resolveGateAnnouncementText(makeEvent({ eventType: undefined, sensor: 'IR1_ENTRY' }))
      ).toBe(ENTRANCE_ANNOUNCEMENT_TEXT);
    });
  });

  describe('Exit detection (GPIO 27)', () => {
    it('returns "Someone has left the base." when GPIO27 reports BEAM BROKEN (Transit)', () => {
      const text = resolveGateAnnouncementText(
        makeEvent({
          pin: 27,
          state: 'BEAM BROKEN (Transit)',
          sensor: 'IR2_EXIT'
        })
      );
      expect(text).toBe(EXIT_ANNOUNCEMENT_TEXT);
    });

    it('returns exit text for EXITED eventType', () => {
      expect(resolveGateAnnouncementText(makeEvent({ eventType: 'EXITED', pin: 27 }))).toBe(
        EXIT_ANNOUNCEMENT_TEXT
      );
    });

    it('returns exit text for state=EXITING', () => {
      expect(
        resolveGateAnnouncementText(makeEvent({ eventType: undefined, state: 'EXITING', pin: 27 }))
      ).toBe(EXIT_ANNOUNCEMENT_TEXT);
    });

    it('returns exit text for sensor=IR2_EXIT', () => {
      expect(
        resolveGateAnnouncementText(makeEvent({ eventType: undefined, sensor: 'IR2_EXIT' }))
      ).toBe(EXIT_ANNOUNCEMENT_TEXT);
    });
  });

  describe('BEAM CLEAR handling (Both sensors)', () => {
    it('returns null when GPIO33 reports BEAM CLEAR', () => {
      const text = resolveGateAnnouncementText(
        makeEvent({
          pin: 33,
          state: 'BEAM CLEAR',
          sensor: 'IR1_ENTRY'
        })
      );
      expect(text).toBeNull();
    });

    it('returns null when GPIO27 reports BEAM CLEAR', () => {
      const text = resolveGateAnnouncementText(
        makeEvent({
          pin: 27,
          state: 'BEAM CLEAR',
          sensor: 'IR2_EXIT'
        })
      );
      expect(text).toBeNull();
    });

    it('returns null when both sensors report BEAM CLEAR (pin unspecified or state CLEAR)', () => {
      expect(resolveGateAnnouncementText(makeEvent({ state: 'BEAM CLEAR' }))).toBeNull();
      expect(resolveGateAnnouncementText(makeEvent({ eventType: 'CLEAR' }))).toBeNull();
      expect(resolveGateAnnouncementText(makeEvent({ detected: false }))).toBeNull();
    });
  });

  describe('isBeamClearEvent & isBeamBrokenEvent helpers', () => {
    it('isBeamClearEvent correctly identifies clear states', () => {
      expect(isBeamClearEvent({ state: 'BEAM CLEAR' })).toBe(true);
      expect(isBeamClearEvent({ beamState: 'BEAM CLEAR' })).toBe(true);
      expect(isBeamClearEvent({ eventType: 'CLEAR' })).toBe(true);
      expect(isBeamClearEvent({ detected: false })).toBe(true);
      expect(isBeamClearEvent({ state: 'IDLE' })).toBe(true);
    });

    it('isBeamBrokenEvent correctly identifies broken states', () => {
      expect(isBeamBrokenEvent({ state: 'BEAM BROKEN (Transit)' })).toBe(true);
      expect(isBeamBrokenEvent({ eventType: 'ENTERED' })).toBe(true);
      expect(isBeamBrokenEvent({ eventType: 'EXITED' })).toBe(true);
      expect(isBeamBrokenEvent({ state: 'APPROACHING' })).toBe(true);
      expect(isBeamBrokenEvent({ state: 'EXITING' })).toBe(true);
      expect(isBeamBrokenEvent({ detected: true })).toBe(true);
    });
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// 2. EntranceVoiceSyncService.processIncomingEvent & Edge-Detection Tests
// ─────────────────────────────────────────────────────────────────────────────

describe('EntranceVoiceSyncService – Edge-Detection & Announcement Lifecycle', () => {
  let svc: EntranceVoiceSyncService;
  let speakSpy: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    vi.clearAllMocks();
    svc = new EntranceVoiceSyncService();
    speakSpy = vi.mocked(voiceSynthesis.speak);
  });

  afterEach(() => {
    svc.destroy();
  });

  it('1. GPIO33 BEAM BROKEN (Transit) announces "Someone has entered the base." exactly once', async () => {
    const event = makeEvent({
      eventId: 'evt_enter_1',
      pin: 33,
      state: 'BEAM BROKEN (Transit)',
      sensor: 'IR1_ENTRY'
    });
    await svc.processIncomingEvent(event);

    expect(speakSpy).toHaveBeenCalledOnce();
    expect(speakSpy).toHaveBeenCalledWith(ENTRANCE_ANNOUNCEMENT_TEXT, {
      priority: 'gate',
      dedupeKey: 'gate_evt_enter_1'
    });
    expect(svc.getBeamState(33)).toBe('BROKEN');
  });

  it('2. While GPIO33 beam remains broken, repeated events do NOT generate speech', async () => {
    // Initial break
    await svc.processIncomingEvent(
      makeEvent({
        eventId: 'evt_broken_1',
        pin: 33,
        state: 'BEAM BROKEN (Transit)'
      })
    );
    expect(speakSpy).toHaveBeenCalledTimes(1);

    // Repeated event while beam remains broken
    await svc.processIncomingEvent(
      makeEvent({
        eventId: 'evt_broken_2',
        pin: 33,
        state: 'BEAM BROKEN (Transit)'
      })
    );
    expect(speakSpy).toHaveBeenCalledTimes(1); // Still 1

    // Another repeated event while broken
    await svc.processIncomingEvent(
      makeEvent({
        eventId: 'evt_broken_3',
        pin: 33,
        state: 'BEAM BROKEN (Transit)'
      })
    );
    expect(speakSpy).toHaveBeenCalledTimes(1); // Still 1
  });

  it('3. GPIO33 BEAM CLEAR resets beam state and does NOT generate any voice announcement', async () => {
    // First break the beam
    await svc.processIncomingEvent(
      makeEvent({
        eventId: 'evt_broken_entry',
        pin: 33,
        state: 'BEAM BROKEN (Transit)'
      })
    );
    expect(speakSpy).toHaveBeenCalledTimes(1);

    // Beam clears
    await svc.processIncomingEvent(
      makeEvent({
        eventId: 'evt_clear_entry',
        pin: 33,
        state: 'BEAM CLEAR'
      })
    );
    expect(speakSpy).toHaveBeenCalledTimes(1); // No new announcement for clear
    expect(svc.getBeamState(33)).toBe('CLEAR');
  });

  it('4. After GPIO33 beam clears, a new transit event announces "Someone has entered the base."', async () => {
    // Break 1
    await svc.processIncomingEvent(
      makeEvent({
        eventId: 'evt_person_1',
        pin: 33,
        state: 'BEAM BROKEN (Transit)'
      })
    );
    expect(speakSpy).toHaveBeenCalledTimes(1);

    // Clear
    await svc.processIncomingEvent(
      makeEvent({
        eventId: 'evt_clear_1',
        pin: 33,
        state: 'BEAM CLEAR'
      })
    );
    expect(speakSpy).toHaveBeenCalledTimes(1);

    // Advance time past debounce window
    svc.setBeamState(33, 'CLEAR');

    // Break 2 (new person)
    await svc.processIncomingEvent(
      makeEvent({
        eventId: 'evt_person_2',
        pin: 33,
        state: 'BEAM BROKEN (Transit)'
      })
    );
    expect(speakSpy).toHaveBeenCalledTimes(2);
    expect(speakSpy).toHaveBeenLastCalledWith(ENTRANCE_ANNOUNCEMENT_TEXT, expect.any(Object));
  });

  it('5. GPIO27 BEAM BROKEN (Transit) announces "Someone has left the base." exactly once', async () => {
    const event = makeEvent({
      eventId: 'evt_exit_1',
      pin: 27,
      state: 'BEAM BROKEN (Transit)',
      sensor: 'IR2_EXIT'
    });
    await svc.processIncomingEvent(event);

    expect(speakSpy).toHaveBeenCalledOnce();
    expect(speakSpy).toHaveBeenCalledWith(EXIT_ANNOUNCEMENT_TEXT, {
      priority: 'gate',
      dedupeKey: 'gate_evt_exit_1'
    });
    expect(svc.getBeamState(27)).toBe('BROKEN');
  });

  it('6. While GPIO27 exit beam remains broken, repeated events do NOT generate speech', async () => {
    await svc.processIncomingEvent(
      makeEvent({
        eventId: 'evt_exit_broken_1',
        pin: 27,
        state: 'BEAM BROKEN (Transit)'
      })
    );
    expect(speakSpy).toHaveBeenCalledTimes(1);

    // Repeated while broken
    await svc.processIncomingEvent(
      makeEvent({
        eventId: 'evt_exit_broken_2',
        pin: 27,
        state: 'BEAM BROKEN (Transit)'
      })
    );
    expect(speakSpy).toHaveBeenCalledTimes(1); // Still 1
  });

  it('7. GPIO27 BEAM CLEAR resets exit beam state and does NOT generate any voice announcement', async () => {
    await svc.processIncomingEvent(
      makeEvent({
        eventId: 'evt_exit_broken',
        pin: 27,
        state: 'BEAM BROKEN (Transit)'
      })
    );
    expect(speakSpy).toHaveBeenCalledTimes(1);

    await svc.processIncomingEvent(
      makeEvent({
        eventId: 'evt_exit_clear',
        pin: 27,
        state: 'BEAM CLEAR'
      })
    );
    expect(speakSpy).toHaveBeenCalledTimes(1);
    expect(svc.getBeamState(27)).toBe('CLEAR');
  });

  it('8. Both sensors reporting BEAM CLEAR does NOT generate any voice announcement', async () => {
    await svc.processIncomingEvent(
      makeEvent({
        eventId: 'evt_both_clear',
        state: 'BEAM CLEAR'
      })
    );
    expect(speakSpy).not.toHaveBeenCalled();
    expect(svc.getBeamState(33)).toBe('CLEAR');
    expect(svc.getBeamState(27)).toBe('CLEAR');
  });

  it('9. Telemetry update with irSensor1.detected=true triggers entrance announcement', async () => {
    await svc.processTelemetryUpdate({
      irSensor1: { connected: true, raw: 0, detected: true },
      irSensor2: { connected: true, raw: 1, detected: false },
      timestamp: Date.now()
    });

    expect(speakSpy).toHaveBeenCalledOnce();
    expect(speakSpy).toHaveBeenCalledWith(ENTRANCE_ANNOUNCEMENT_TEXT, expect.any(Object));
    expect(svc.getBeamState(33)).toBe('BROKEN');
  });

  it('10. Telemetry update while irSensor1.detected=true remains broken does NOT repeat speech', async () => {
    // First telemetry upload
    await svc.processTelemetryUpdate({
      irSensor1: { connected: true, raw: 0, detected: true },
      irSensor2: { connected: true, raw: 1, detected: false },
      timestamp: Date.now()
    });
    expect(speakSpy).toHaveBeenCalledTimes(1);

    // Second telemetry upload 5s later while still standing in front of sensor
    await svc.processTelemetryUpdate({
      irSensor1: { connected: true, raw: 0, detected: true },
      irSensor2: { connected: true, raw: 1, detected: false },
      timestamp: Date.now() + 5000
    });
    expect(speakSpy).toHaveBeenCalledTimes(1); // Still 1
  });

  it('11. Telemetry update with irSensor1.detected=false clears beam state without speech', async () => {
    svc.setBeamState(33, 'BROKEN');

    await svc.processTelemetryUpdate({
      irSensor1: { connected: true, raw: 1, detected: false },
      irSensor2: { connected: true, raw: 1, detected: false },
      timestamp: Date.now()
    });

    expect(speakSpy).not.toHaveBeenCalled();
    expect(svc.getBeamState(33)).toBe('CLEAR');
  });

  it('12. Telemetry update with irSensor2.detected=true triggers exit announcement', async () => {
    await svc.processTelemetryUpdate({
      irSensor1: { connected: true, raw: 1, detected: false },
      irSensor2: { connected: true, raw: 0, detected: true },
      timestamp: Date.now()
    });

    expect(speakSpy).toHaveBeenCalledOnce();
    expect(speakSpy).toHaveBeenCalledWith(EXIT_ANNOUNCEMENT_TEXT, expect.any(Object));
    expect(svc.getBeamState(27)).toBe('BROKEN');
  });

  it('13. Deduplicates repeated eventIds (Firebase reconnect replay prevention)', async () => {
    const event = makeEvent({ eventId: 'evt_dup_1', eventType: 'ENTERED', pin: 33 });

    await svc.processIncomingEvent(event);
    expect(speakSpy).toHaveBeenCalledTimes(1);

    // Same eventId again
    await svc.processIncomingEvent(event);
    expect(speakSpy).toHaveBeenCalledTimes(1);
  });

  it('14. Ignores events older than session start or older than 15s', async () => {
    // Pre-session event
    await svc.processIncomingEvent(
      makeEvent({ eventId: 'evt_old', timestamp: Date.now() - 60_000 })
    );
    expect(speakSpy).not.toHaveBeenCalled();

    // Stale event (>15s)
    await svc.processIncomingEvent(
      makeEvent({ eventId: 'evt_stale', timestamp: Date.now() - 20_000 })
    );
    expect(speakSpy).not.toHaveBeenCalled();
  });

  it('15. Cross-tab gate event claim prevents a second tab instance from announcing the same event', async () => {
    const store = new Map<string, string>();
    (globalThis as any).window = {
      localStorage: {
        getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
        setItem: (k: string, v: string) => store.set(k, v),
        removeItem: (k: string) => store.delete(k),
        key: (i: number) => Array.from(store.keys())[i] ?? null,
        get length() { return store.size; }
      }
    };

    const tab1 = new EntranceVoiceSyncService();
    const tab2 = new EntranceVoiceSyncService();

    const event = makeEvent({ eventId: 'evt_shared_gate_1', pin: 33, eventType: 'ENTERED' });

    await tab1.processIncomingEvent(event);
    await tab2.processIncomingEvent(event);

    expect(speakSpy).toHaveBeenCalledTimes(1);
    tab1.destroy();
    tab2.destroy();
  });
});
