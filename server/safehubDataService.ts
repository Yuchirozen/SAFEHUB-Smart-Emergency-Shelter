// server/safehubDataService.ts
// Controlled, strictly READ-ONLY backend data aggregation service for LEO.
// Fetches live Firebase RTDB sensor telemetry, Supabase/Firestore shelter & alert records,
// and computes explicit staleness / availability metadata so LEO never fabricates facts.

export interface SensorReadingSnapshot {
  deviceId: string;
  available: boolean;
  freshness: 'LIVE' | 'STALE' | 'ESTIMATED_CLOCK' | 'UNAVAILABLE';
  freshnessNote: string;
  timestampMs: number | null;
  timestampIso: string | null;
  timestampEstimated: boolean;
  deviceStatus: string;
  dht11: {
    connected: boolean;
    temperatureC: number | null;
    humidityPct: number | null;
  };
  flameSensor: {
    connected: boolean;
    detected: boolean;
    status: string;
    raw: number | null;
  };
  irSensor1: {
    connected: boolean;
    detected: boolean;
    raw: number | null;
  };
  irSensor2: {
    connected: boolean;
    detected: boolean;
    raw: number | null;
  };
  activeFireIncident: {
    id: string;
    status: string;
    detectedAt: number | null;
    detectedAtIso: string | null;
    resolvedAt: number | null;
    resolvedAtIso: string | null;
    shelterName: string | null;
    address: string | null;
    telegramSent: boolean;
    inAppBroadcast: boolean;
    notes: string | null;
  } | null;
}

export interface ShelterRecord {
  id: string;
  name: string;
  address: string;
  capacity: number;
  currentOccupancy: number;
  availableSpots: number;
  occupancyPct: number;
  status: string;
  medicalAvailable: boolean;
  contactPhone?: string;
  facilities: string[];
  resources?: Record<string, any> | null;
}

export interface AlertRecord {
  id: string;
  title: string;
  category: string;
  severity: string;
  description: string;
  affectedArea?: string;
  createdAt?: number | null;
  createdAtIso?: string | null;
}

export interface LiveSafehubSnapshot {
  fetchedAtMs: number;
  fetchedAtIso: string;
  dataSources: {
    firebaseRtdb: 'ok' | 'unavailable';
    supabase: 'ok' | 'unavailable';
    firestore: 'ok' | 'unprovisioned' | 'unavailable';
  };
  sensors: SensorReadingSnapshot;
  shelters: ShelterRecord[];
  alerts: AlertRecord[];
  shelterSummary: {
    totalShelters: number;
    availableShelters: number;
    fullShelters: number;
    totalCapacity: number;
    totalOccupancy: number;
    totalAvailableSpots: number;
  };
}

export interface SupplementalContext {
  shelters?: any[];
  alerts?: any[];
}

const DEFAULT_RTDB_URL =
  'https://smarthub-c8309-default-rtdb.asia-southeast1.firebasedatabase.app';

function toIsoOrNull(ts: unknown): string | null {
  if (typeof ts !== 'number' || !Number.isFinite(ts) || ts <= 0) return null;
  try {
    return new Date(ts).toISOString();
  } catch {
    return null;
  }
}

async function fetchWithTimeout(url: string, init?: RequestInit, timeoutMs = 4500): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Reads live ESP32 sensor telemetry from Firebase Realtime Database (read-only GET).
 */
export async function fetchLiveRtdbSensors(deviceId = 'SAFEHUB_ESP32_01'): Promise<{
  ok: boolean;
  sensors: SensorReadingSnapshot;
}> {
  const rtdbUrl = (process.env.FIREBASE_RTDB_URL || DEFAULT_RTDB_URL).replace(/\/+$/, '');
  const emptySnapshot: SensorReadingSnapshot = {
    deviceId,
    available: false,
    freshness: 'UNAVAILABLE',
    freshnessNote: 'Unable to reach Firebase Realtime Database sensor node.',
    timestampMs: null,
    timestampIso: null,
    timestampEstimated: false,
    deviceStatus: 'offline',
    dht11: { connected: false, temperatureC: null, humidityPct: null },
    flameSensor: { connected: false, detected: false, status: 'UNKNOWN', raw: null },
    irSensor1: { connected: false, detected: false, raw: null },
    irSensor2: { connected: false, detected: false, raw: null },
    activeFireIncident: null
  };

  try {
    const res = await fetchWithTimeout(`${rtdbUrl}/sensorData/${deviceId}.json`);
    if (!res.ok) {
      return { ok: false, sensors: emptySnapshot };
    }
    const raw = await res.json();
    if (!raw || typeof raw !== 'object') {
      return {
        ok: true,
        sensors: {
          ...emptySnapshot,
          freshnessNote: 'Firebase RTDB returned no sensor payload for this device.'
        }
      };
    }

    const now = Date.now();
    const ts = typeof raw.timestamp === 'number' ? raw.timestamp : null;
    const tsEstimated = Boolean(raw.timestampEstimated);
    let freshness: SensorReadingSnapshot['freshness'] = 'UNAVAILABLE';
    let freshnessNote = 'No timestamp reported by hardware node.';

    if (ts !== null) {
      const ageMs = now - ts;
      if (tsEstimated) {
        freshness = 'ESTIMATED_CLOCK';
        freshnessNote = `Hardware clock is estimated (reported timestamp ${toIsoOrNull(ts)}).`;
      } else if (ageMs < -120_000) {
        freshness = 'ESTIMATED_CLOCK';
        freshnessNote = `Reported timestamp is ahead of server clock (${toIsoOrNull(ts)}).`;
      } else if (ageMs <= 120_000) {
        freshness = 'LIVE';
        freshnessNote = `Live reading (${Math.max(0, Math.round(ageMs / 1000))}s ago).`;
      } else {
        freshness = 'STALE';
        const mins = Math.round(ageMs / 60_000);
        freshnessNote = `STALE reading: last updated ${mins} minute(s) ago at ${toIsoOrNull(ts)}.`;
      }
    }

    const dhtRaw = raw.dht11 || {};
    const temp =
      typeof dhtRaw.temperature === 'number'
        ? dhtRaw.temperature
        : typeof raw.temperature === 'number'
        ? raw.temperature
        : null;
    const hum =
      typeof dhtRaw.humidity === 'number'
        ? dhtRaw.humidity
        : typeof raw.humidity === 'number'
        ? raw.humidity
        : null;

    const flameRaw = raw.flameSensor || {};
    const flameDetected = Boolean(
      flameRaw.detected ||
        flameRaw.flameDetected ||
        (typeof flameRaw.status === 'string' && flameRaw.status.toUpperCase().includes('FIRE'))
    );

    const inc = raw.activeFireIncident;
    const activeFireIncident =
      inc && typeof inc === 'object'
        ? {
            id: String(inc.id || 'unknown'),
            status: String(inc.status || 'UNKNOWN'),
            detectedAt: typeof inc.detectedAt === 'number' ? inc.detectedAt : null,
            detectedAtIso: toIsoOrNull(inc.detectedAt),
            resolvedAt: typeof inc.resolvedAt === 'number' ? inc.resolvedAt : null,
            resolvedAtIso: toIsoOrNull(inc.resolvedAt),
            shelterName: inc.deviceLocation?.shelterName || null,
            address: inc.deviceLocation?.address || null,
            telegramSent: Boolean(inc.notifications?.telegram?.sent),
            inAppBroadcast: Boolean(inc.notifications?.inApp?.broadcast),
            notes: inc.notes || null
          }
        : null;

    return {
      ok: true,
      sensors: {
        deviceId,
        available: true,
        freshness,
        freshnessNote,
        timestampMs: ts,
        timestampIso: toIsoOrNull(ts),
        timestampEstimated: tsEstimated,
        deviceStatus: String(raw.deviceStatus || (freshness === 'STALE' ? 'stale' : 'online')),
        dht11: {
          connected: Boolean(dhtRaw.connected ?? (temp !== null)),
          temperatureC: temp,
          humidityPct: hum
        },
        flameSensor: {
          connected: Boolean(flameRaw.connected ?? true),
          detected: flameDetected,
          status: String(flameRaw.status || (flameDetected ? 'FIRE_DETECTED' : 'SAFE')),
          raw: typeof flameRaw.raw === 'number' ? flameRaw.raw : null
        },
        irSensor1: {
          connected: Boolean(raw.irSensor1?.connected ?? false),
          detected: Boolean(raw.irSensor1?.detected ?? false),
          raw: typeof raw.irSensor1?.raw === 'number' ? raw.irSensor1.raw : null
        },
        irSensor2: {
          connected: Boolean(raw.irSensor2?.connected ?? false),
          detected: Boolean(raw.irSensor2?.detected ?? false),
          raw: typeof raw.irSensor2?.raw === 'number' ? raw.irSensor2.raw : null
        },
        activeFireIncident
      }
    };
  } catch (err: any) {
    console.warn('[SafehubDataService] RTDB read failed:', err.message);
    return { ok: false, sensors: emptySnapshot };
  }
}

/**
 * Reads shelters, alerts, and resources from Supabase REST API (read-only).
 */
async function fetchSupabaseData(): Promise<{
  ok: boolean;
  shelters: ShelterRecord[];
  alerts: AlertRecord[];
}> {
  const sbUrl = (process.env.VITE_SUPABASE_URL || '').trim().replace(/\/+$/, '');
  const sbKey = (process.env.VITE_SUPABASE_ANON_KEY || '').trim();
  if (!sbUrl || !sbKey) {
    return { ok: false, shelters: [], alerts: [] };
  }

  const headers = {
    apikey: sbKey,
    Authorization: `Bearer ${sbKey}`
  };

  let ok = false;
  const shelters: ShelterRecord[] = [];
  const alerts: AlertRecord[] = [];

  const [sheltersResult, alertsResult] = await Promise.allSettled([
    fetchWithTimeout(`${sbUrl}/rest/v1/shelters?select=*`, { headers }),
    fetchWithTimeout(`${sbUrl}/rest/v1/alerts?select=*&order=created_at.desc&limit=20`, { headers })
  ]);

  if (sheltersResult.status === 'fulfilled') {
    const sRes = sheltersResult.value;
    if (sRes.ok) {
      ok = true;
      try {
        const rows = await sRes.json();
        if (Array.isArray(rows)) {
          for (const r of rows) {
            const cap = Number(r.capacity ?? 0);
            const occ = Number(r.current_occupancy ?? r.currentOccupancy ?? 0);
            const availableSpots = Math.max(0, cap - occ);
            const occupancyPct = cap > 0 ? Math.round((occ / cap) * 100) : 0;
            shelters.push({
              id: String(r.id),
              name: String(r.name || 'Unnamed Shelter'),
              address: String(r.address || 'Address unavailable'),
              capacity: cap,
              currentOccupancy: occ,
              availableSpots,
              occupancyPct,
              status: String(r.status || (availableSpots === 0 && cap > 0 ? 'full' : 'available')),
              medicalAvailable: Boolean(r.medical_available ?? r.medicalAvailable),
              contactPhone: r.contact_phone || r.contactPhone || undefined,
              facilities: Array.isArray(r.facilities) ? r.facilities : [],
              resources: r.resources || null
            });
          }
        }
      } catch (err: any) {
        console.warn('[SafehubDataService] Supabase shelters parse error:', err.message);
      }
    }
  } else {
    console.warn('[SafehubDataService] Supabase shelters read error:', sheltersResult.reason?.message || sheltersResult.reason);
  }

  if (alertsResult.status === 'fulfilled') {
    const aRes = alertsResult.value;
    if (aRes.ok) {
      ok = true;
      try {
        const rows = await aRes.json();
        if (Array.isArray(rows)) {
          for (const a of rows) {
            const createdAt = typeof a.created_at === 'number' ? a.created_at : null;
            alerts.push({
              id: String(a.id),
              title: String(a.title || 'Alert'),
              category: String(a.category || 'general'),
              severity: String(a.severity || 'Info'),
              description: String(a.description || ''),
              affectedArea: a.affected_area || a.affectedArea || undefined,
              createdAt,
              createdAtIso: toIsoOrNull(createdAt)
            });
          }
        }
      } catch {
        // Ignore parse error
      }
    }
  }

  return { ok, shelters, alerts };
}

let cachedFirestoreStatus: { status: 'ok' | 'unprovisioned' | 'unavailable'; checkedAt: number } | null = null;
const FIRESTORE_UNPROVISIONED_TTL_MS = 10 * 60 * 1000;

/**
 * Attempts read-only Firestore REST fetch if Firestore database exists for the Firebase project.
 * Skips repeated network requests when Firestore is already confirmed unprovisioned (404).
 */
async function fetchFirestoreStatus(): Promise<'ok' | 'unprovisioned' | 'unavailable'> {
  if (
    cachedFirestoreStatus &&
    cachedFirestoreStatus.status === 'unprovisioned' &&
    Date.now() - cachedFirestoreStatus.checkedAt < FIRESTORE_UNPROVISIONED_TTL_MS
  ) {
    return 'unprovisioned';
  }

  const projectId = (process.env.VITE_FIREBASE_PROJECT_ID || 'smarthub-c8309').trim();
  if (!projectId) return 'unavailable';
  try {
    const res = await fetchWithTimeout(
      `https://firestore.googleapis.com/v1/projects/${projectId}/databases/(default)/documents/shelters?pageSize=1`,
      undefined,
      2500
    );
    const status: 'ok' | 'unprovisioned' | 'unavailable' = res.ok
      ? 'ok'
      : res.status === 404
      ? 'unprovisioned'
      : 'unavailable';
    cachedFirestoreStatus = { status, checkedAt: Date.now() };
    return status;
  } catch {
    return 'unavailable';
  }
}

function normalizeSupplementalShelters(rawList: any[]): ShelterRecord[] {
  return rawList
    .filter((s) => s && s.name)
    .map((s) => {
      const cap = Number(s.capacity ?? 0);
      const occ = Number(s.currentOccupancy ?? s.current_occupancy ?? 0);
      const availableSpots = Math.max(0, cap - occ);
      const occupancyPct = cap > 0 ? Math.round((occ / cap) * 100) : 0;
      return {
        id: String(s.id || s.name),
        name: String(s.name),
        address: String(s.address || 'Address unavailable'),
        capacity: cap,
        currentOccupancy: occ,
        availableSpots,
        occupancyPct,
        status: String(s.status || (availableSpots === 0 && cap > 0 ? 'full' : 'available')),
        medicalAvailable: Boolean(s.medicalAvailable ?? s.medical_available),
        contactPhone: s.contactPhone || s.contact_phone || undefined,
        facilities: Array.isArray(s.facilities) ? s.facilities : [],
        resources: s.resources || null
      };
    });
}

function normalizeSupplementalAlerts(rawList: any[]): AlertRecord[] {
  return rawList
    .filter((a) => a && a.title)
    .map((a) => ({
      id: String(a.id || a.title),
      title: String(a.title),
      category: String(a.category || 'general'),
      severity: String(a.severity || 'Info'),
      description: String(a.description || ''),
      affectedArea: a.affectedArea || a.affected_area || undefined,
      createdAt: typeof a.createdAt === 'number' ? a.createdAt : null,
      createdAtIso: toIsoOrNull(a.createdAt)
    }));
}

/**
 * Fetches a fresh, live read-only snapshot of all SAFEHUB data sources.
 */
export async function getLiveSafehubSnapshot(
  supplemental?: SupplementalContext,
  inMemoryShelters: any[] = []
): Promise<LiveSafehubSnapshot> {
  const [rtdbRes, sbRes, fsStatus] = await Promise.all([
    fetchLiveRtdbSensors('SAFEHUB_ESP32_01'),
    fetchSupabaseData(),
    fetchFirestoreStatus()
  ]);

  // Merge shelters: Supabase (live DB) + inMemory backend shelters + supplemental frontend shelters
  const shelterMap = new Map<string, ShelterRecord>();
  if (supplemental?.shelters?.length) {
    for (const s of normalizeSupplementalShelters(supplemental.shelters)) {
      shelterMap.set(s.id, s);
    }
  }
  if (inMemoryShelters.length) {
    for (const s of normalizeSupplementalShelters(inMemoryShelters)) {
      shelterMap.set(s.id, s);
    }
  }
  for (const s of sbRes.shelters) {
    shelterMap.set(s.id, s);
  }

  const shelters = Array.from(shelterMap.values());

  // Merge alerts
  const alertMap = new Map<string, AlertRecord>();
  if (supplemental?.alerts?.length) {
    for (const a of normalizeSupplementalAlerts(supplemental.alerts)) {
      alertMap.set(a.id, a);
    }
  }
  for (const a of sbRes.alerts) {
    alertMap.set(a.id, a);
  }
  const alerts = Array.from(alertMap.values()).sort(
    (a, b) => (b.createdAt || 0) - (a.createdAt || 0)
  );

  const totalShelters = shelters.length;
  const fullShelters = shelters.filter(
    (s) => s.status.toLowerCase() === 'full' || (s.capacity > 0 && s.currentOccupancy >= s.capacity)
  ).length;
  const availableShelters = shelters.filter(
    (s) => s.status.toLowerCase() !== 'full' && s.availableSpots > 0
  ).length;
  const totalCapacity = shelters.reduce((sum, s) => sum + s.capacity, 0);
  const totalOccupancy = shelters.reduce((sum, s) => sum + s.currentOccupancy, 0);

  return {
    fetchedAtMs: Date.now(),
    fetchedAtIso: new Date().toISOString(),
    dataSources: {
      firebaseRtdb: rtdbRes.ok ? 'ok' : 'unavailable',
      supabase: sbRes.ok ? 'ok' : 'unavailable',
      firestore: fsStatus
    },
    sensors: rtdbRes.sensors,
    shelters,
    alerts,
    shelterSummary: {
      totalShelters,
      availableShelters,
      fullShelters,
      totalCapacity,
      totalOccupancy,
      totalAvailableSpots: Math.max(0, totalCapacity - totalOccupancy)
    }
  };
}
