import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { buildLeoSystemPrompt } from '../ollamaService';
import type { LiveSafehubSnapshot } from '../safehubDataService';

const baseSnapshot: LiveSafehubSnapshot = {
  fetchedAtMs: 1795775377586,
  fetchedAtIso: '2026-11-27T10:29:37.586Z',
  dataSources: {
    firebaseRtdb: 'ok',
    supabase: 'ok',
    firestore: 'unprovisioned'
  },
  sensors: {
    deviceId: 'SAFEHUB_ESP32_01',
    available: true,
    freshness: 'ESTIMATED_CLOCK',
    freshnessNote: 'Hardware clock is estimated (reported timestamp 2026-11-27T08:46:10.000Z).',
    timestampMs: 1795769170000,
    timestampIso: '2026-11-27T08:46:10.000Z',
    timestampEstimated: true,
    deviceStatus: 'online',
    dht11: { connected: true, temperatureC: 26, humidityPct: 75.3 },
    flameSensor: { connected: true, detected: false, status: 'SAFE', raw: 1 },
    irSensor1: { connected: true, detected: false, raw: 1 },
    irSensor2: { connected: true, detected: false, raw: 1 },
    activeFireIncident: null
  },
  shelters: [
    {
      id: 'shelter_blr_01',
      name: 'Kanteerava Indoor Stadium Relief Centre',
      address: 'Kasturba Road, Bengaluru',
      capacity: 650,
      currentOccupancy: 312,
      availableSpots: 338,
      occupancyPct: 48,
      status: 'available',
      medicalAvailable: true,
      contactPhone: '+91 80 2221 4455',
      facilities: ['medical', 'food', 'water'],
      resources: null
    }
  ],
  alerts: [],
  shelterSummary: {
    totalShelters: 1,
    availableShelters: 1,
    fullShelters: 0,
    totalCapacity: 650,
    totalOccupancy: 312,
    totalAvailableSpots: 338
  }
};

describe('Ollama + SAFEHUB Grounding Integration', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('includes live shelter data, sensor readings, freshness label, and anti-fabrication rules in system prompt', () => {
    const prompt = buildLeoSystemPrompt(baseSnapshot);

    expect(prompt).toContain('NEVER fabricate');
    expect(prompt).toContain('ESTIMATED_CLOCK');
    expect(prompt).toContain('26 °C');
    expect(prompt).toContain('75.3%');
    expect(prompt).toContain('Kanteerava Indoor Stadium Relief Centre');
    expect(prompt).toContain('312 / 650');
  });

  it('marks unavailable/stale sensors clearly when sensor node is disconnected', () => {
    const staleSnapshot: LiveSafehubSnapshot = {
      ...baseSnapshot,
      sensors: {
        ...baseSnapshot.sensors,
        available: false,
        freshness: 'UNAVAILABLE',
        freshnessNote: 'ESP32 telemetry unavailable.',
        dht11: { connected: false, temperatureC: null, humidityPct: null },
        flameSensor: { connected: false, detected: false, status: 'UNKNOWN', raw: null }
      }
    };

    const prompt = buildLeoSystemPrompt(staleSnapshot);
    expect(prompt).toContain('Reading Freshness: UNAVAILABLE');
    expect(prompt).toContain('DISCONNECTED/UNAVAILABLE');
  });
});
