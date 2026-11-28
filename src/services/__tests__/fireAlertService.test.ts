import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const onValueMock = vi.fn(() => vi.fn());

vi.mock('../firebase', () => ({
  rtdb: {}
}));

vi.mock('firebase/database', () => ({
  ref: vi.fn((_db: any, path: string) => ({ path })),
  onValue: (...args: any[]) => onValueMock(...args),
  set: vi.fn().mockResolvedValue(undefined)
}));

vi.mock('../deviceLocation', () => ({
  getDeviceLocation: vi.fn().mockImplementation(async () => {
    // Simulate >50ms network delay that used to break the old 50ms setTimeout guard
    await new Promise((r) => setTimeout(r, 80));
    return {
      deviceId: 'SAFEHUB_ESP32_01',
      shelterId: 'shelter_central_high',
      shelterName: 'Government Central High School Shelter',
      address: '14 MG Road',
      latitude: 12.975,
      longitude: 77.598,
      updatedAt: Date.now()
    };
  })
}));

vi.mock('../db', () => ({
  createAlert: vi.fn().mockResolvedValue('alert_123')
}));

vi.mock('../../utils/emergencyAudio', () => ({
  emergencyAudio: {
    startFireAlarm: vi.fn(),
    stopFireAlarm: vi.fn(),
    playChime: vi.fn()
  }
}));

vi.mock('../voiceSynthesis', () => ({
  voiceSynthesis: {
    speak: vi.fn().mockResolvedValue(undefined)
  }
}));

import { FireAlertManager } from '../fireAlertService';
import { voiceSynthesis } from '../voiceSynthesis';
import type { UnifiedESP32SensorPayload } from '../../types/hardware';

function makeTelemetry(flameDetected: boolean): UnifiedESP32SensorPayload {
  return {
    deviceId: 'SAFEHUB_ESP32_01',
    deviceStatus: 'online',
    flameSensor: {
      connected: true,
      raw: flameDetected ? 0 : 1,
      detected: flameDetected,
      flameDetected,
      status: flameDetected ? 'FIRE_DETECTED' : 'SAFE'
    },
    dht11: { connected: true, temperature: 28, humidity: 50 },
    irSensor1: { connected: true, raw: 1, detected: false },
    irSensor2: { connected: true, raw: 1, detected: false },
    timestamp: Date.now()
  };
}

function createMockStorage() {
  const store = new Map<string, string>();
  return {
    getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
    setItem: (k: string, v: string) => store.set(k, v),
    removeItem: (k: string) => store.delete(k),
    clear: () => store.clear()
  };
}

describe('FireAlertManager (Deduplication, Async Mutex & Cross-Tab Lock)', () => {
  let fetchSpy: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    vi.clearAllMocks();
    const localStorage = createMockStorage();
    (globalThis as any).window = { localStorage };
    (globalThis as any).localStorage = localStorage;

    fetchSpy = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ ok: true, telegramMessageId: 999 })
    });
    (globalThis as any).fetch = fetchSpy;
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it('1. Concurrent triggerNewFireAlert calls (>50ms location lookup) produce only ONE spoken announcement and ONE API call', async () => {
    const manager = new FireAlertManager();
    const speakSpy = vi.mocked(voiceSynthesis.speak);

    const [inc1, inc2] = await Promise.all([
      manager.triggerNewFireAlert(makeTelemetry(true)),
      manager.triggerNewFireAlert(makeTelemetry(true))
    ]);

    expect(inc1.id).toBe(inc2.id);
    expect(speakSpy).toHaveBeenCalledTimes(1);
    expect(speakSpy).toHaveBeenCalledWith(
      expect.stringContaining('Emergency alert! Active flame detected'),
      expect.objectContaining({ priority: 'fire', dedupeKey: `fire_${inc1.id}` })
    );
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it('2. Repeated FIRE_DETECTED telemetry updates for the same incident do not repeat speech', async () => {
    const manager = new FireAlertManager();
    const speakSpy = vi.mocked(voiceSynthesis.speak);

    await manager.processSensorTelemetry(makeTelemetry(true));
    await manager.processSensorTelemetry(makeTelemetry(true));
    await manager.processSensorTelemetry(makeTelemetry(true));

    expect(speakSpy).toHaveBeenCalledTimes(1);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it('3. Cross-tab lock prevents a second open tab from speaking or dispatching a duplicate fire alert', async () => {
    const tab1 = new FireAlertManager();
    const tab2 = new FireAlertManager();
    const speakSpy = vi.mocked(voiceSynthesis.speak);

    await Promise.all([
      tab1.processSensorTelemetry(makeTelemetry(true)),
      tab2.processSensorTelemetry(makeTelemetry(true))
    ]);

    expect(speakSpy).toHaveBeenCalledTimes(1);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it('4. Resolving fire and immediately triggering a genuinely new fire incident announces both fire and resolution', async () => {
    const manager = new FireAlertManager();
    const speakSpy = vi.mocked(voiceSynthesis.speak);

    // First fire
    await manager.processSensorTelemetry(makeTelemetry(true));
    expect(speakSpy).toHaveBeenCalledTimes(1);

    // Fire cleared
    await manager.processSensorTelemetry(makeTelemetry(false));
    expect(speakSpy).toHaveBeenCalledTimes(2); // 1 fire + 1 resolved

    // New fire immediately after resolution (without clearing localStorage) -> must still announce
    await manager.processSensorTelemetry(makeTelemetry(true));
    expect(speakSpy).toHaveBeenCalledTimes(3);

    // Resolve the second fire immediately -> must also announce resolution
    await manager.processSensorTelemetry(makeTelemetry(false));
    expect(speakSpy).toHaveBeenCalledTimes(4);
  });

  it('5. Calling init() multiple times attaches only ONE sensorData RTDB listener', () => {
    const manager = new FireAlertManager();
    manager.init();
    manager.init();
    manager.init();

    const sensorCalls = onValueMock.mock.calls.filter(
      (call) => call[0]?.path === 'sensorData/SAFEHUB_ESP32_01'
    );
    expect(sensorCalls.length).toBe(1);
    manager.destroy();
  });
});
