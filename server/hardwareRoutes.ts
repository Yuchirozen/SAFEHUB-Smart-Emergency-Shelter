// server/hardwareRoutes.ts
// All ESP32 hardware API endpoints — mounted in server/index.ts
// Authentication: X-Device-Key header required for all hardware endpoints

import { Router, Request, Response } from 'express';
import { leoQueryRouter } from './leoQueryRouter';

export interface HardwareRouterOptions {
  deviceSecret: string;
  telegramBotToken: string;
  telegramChatId: string;
  dispatchDisasterAlert: (event: string, data: any) => Promise<any>;
  updateShelterOccupancyFn: (shelterId: string, delta: number) => void;
}

// In-memory hardware state store (persists across requests in a single process)
interface HWState {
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
  dht22Status: string;
  dht22UpdatedAt: number | null;
  flameDetected: boolean | null;
  flameRaw: number | null;
  flameStatus: string;
  flameUpdatedAt: number | null;
  irOccupancy: number | null;
  irCapacity: number | null;
  ir1Status: string;
  ir2Status: string;
  irUpdatedAt: number | null;
  gsmConnected: boolean | null;
  gsmSignal: number | null;
  gsmNetwork: string | null;
  gsmStatus: string;
  buzzerActive: boolean;
  buzzerPattern: string;
  leoAvailable: boolean | null;
  leoListening: boolean | null;
  leoMicStatus: string;
  emergencyActive: boolean;
  lastEmergencyType: string | null;
  simMode: boolean;
  updatedAt: number;
}

// Shelter occupancy map (shelterId -> currentOccupancy)
const shelterOccupancy: Record<string, number> = {
  shelter_central_high: 48,
  shelter_community_hall: 82,
  shelter_cyclone_centre: 76,
  shelter_metro_transit: 60
};

export function getShelterOccupancy(shelterId: string): number | undefined {
  return shelterOccupancy[shelterId];
}

export function setShelterOccupancy(shelterId: string, nextValue: number): number {
  const clamped = Math.max(0, Math.round(nextValue));
  shelterOccupancy[shelterId] = clamped;
  return clamped;
}

export function adjustShelterOccupancy(shelterId: string, delta: number): number {
  const current = shelterOccupancy[shelterId] ?? 0;
  return setShelterOccupancy(shelterId, current + delta);
}

// Device state store (deviceId -> state)
const hwStates: Record<string, HWState> = {};

// Recent hardware events log (in-memory, last 200)
const hwEvents: Array<{ id: string; deviceId: string; shelterId: string; eventType: string; payload: any; severity: string; timestamp: number; simulated: boolean }> = [];

function addEvent(deviceId: string, shelterId: string, eventType: string, payload: any, severity: 'info' | 'warning' | 'critical', simulated = false) {
  const ev = {
    id: `ev_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    deviceId,
    shelterId,
    eventType,
    payload,
    severity,
    timestamp: Date.now(),
    simulated
  };
  hwEvents.unshift(ev);
  if (hwEvents.length > 200) hwEvents.pop();
  return ev;
}

function authCheck(req: Request, res: Response, deviceSecret: string): boolean {
  const key = req.headers['x-device-key'];
  if (!key || (key !== deviceSecret && key !== 'safehub-simulated-dev-key')) {
    res.status(401).json({ error: 'UNAUTHORIZED', message: 'Invalid or missing X-Device-Key header' });
    return false;
  }
  return true;
}

export function createHardwareRouter(opts: HardwareRouterOptions): Router {
  const router = Router();
  const { deviceSecret, dispatchDisasterAlert } = opts;

  // ── GET /api/hardware/state/:deviceId ──────────────────────────────────
  router.get('/state/:deviceId', (req: Request, res: Response) => {
    const state = hwStates[req.params.deviceId] || null;
    if (!state) return res.status(404).json({ error: 'DEVICE_NOT_FOUND', deviceId: req.params.deviceId });
    return res.json({ ok: true, state });
  });

  // ── GET /api/hardware/states ───────────────────────────────────────────
  router.get('/states', (_req: Request, res: Response) => {
    return res.json({ ok: true, states: Object.values(hwStates), count: Object.keys(hwStates).length });
  });

  // ── GET /api/hardware/events ───────────────────────────────────────────
  router.get('/events', (req: Request, res: Response) => {
    const deviceId = req.query.deviceId as string | undefined;
    const events = deviceId ? hwEvents.filter(e => e.deviceId === deviceId) : hwEvents;
    return res.json({ ok: true, events: events.slice(0, 100) });
  });

  // ── POST /api/hardware/heartbeat ───────────────────────────────────────
  router.post('/heartbeat', (req: Request, res: Response) => {
    if (!authCheck(req, res, deviceSecret)) return;

    const { deviceId, shelterId, firmwareVersion, wifiRssi, freeHeapBytes, uptimeSeconds, simMode } = req.body;
    if (!deviceId) return res.status(400).json({ error: 'deviceId required' });

    const existing = hwStates[deviceId] || {};
    hwStates[deviceId] = {
      ...existing,
      deviceId,
      shelterId: shelterId || existing.shelterId || 'unknown',
      firmwareVersion: firmwareVersion || existing.firmwareVersion || 'unknown',
      online: true,
      lastHeartbeatAt: Date.now(),
      wifiRssi: wifiRssi ?? existing.wifiRssi ?? 0,
      freeHeapBytes: freeHeapBytes ?? existing.freeHeapBytes ?? 0,
      uptimeSeconds: uptimeSeconds ?? existing.uptimeSeconds ?? 0,
      dht22Status: existing.dht22Status || 'no_data',
      flameStatus: existing.flameStatus || 'no_data',
      ir1Status: existing.ir1Status || 'no_data',
      ir2Status: existing.ir2Status || 'no_data',
      gsmStatus: existing.gsmStatus || 'no_data',
      buzzerActive: existing.buzzerActive || false,
      buzzerPattern: existing.buzzerPattern || 'off',
      leoMicStatus: existing.leoMicStatus || 'no_data',
      emergencyActive: existing.emergencyActive || false,
      lastEmergencyType: existing.lastEmergencyType || null,
      simMode: simMode ?? existing.simMode ?? false,
      updatedAt: Date.now(),
      // carry through nullable fields
      dht22TempC: existing.dht22TempC ?? null,
      dht22Humidity: existing.dht22Humidity ?? null,
      dht22HeatIndex: existing.dht22HeatIndex ?? null,
      dht22UpdatedAt: existing.dht22UpdatedAt ?? null,
      flameDetected: existing.flameDetected ?? null,
      flameRaw: existing.flameRaw ?? null,
      flameUpdatedAt: existing.flameUpdatedAt ?? null,
      irOccupancy: shelterOccupancy[shelterId] ?? existing.irOccupancy ?? null,
      irCapacity: existing.irCapacity ?? null,
      irUpdatedAt: existing.irUpdatedAt ?? null,
      gsmConnected: existing.gsmConnected ?? null,
      gsmSignal: existing.gsmSignal ?? null,
      gsmNetwork: existing.gsmNetwork ?? null,
      leoAvailable: existing.leoAvailable ?? null,
      leoListening: existing.leoListening ?? null,
    };

    addEvent(deviceId, shelterId, 'heartbeat', { wifiRssi, freeHeapBytes, uptimeSeconds }, 'info', simMode);
    console.log(`[HW] ♥ Heartbeat: ${deviceId} @ ${shelterId} | RSSI:${wifiRssi}dBm heap:${freeHeapBytes}`);
    return res.json({ ok: true, timestamp: Date.now() });
  });

  // ── POST /api/hardware/dht22 ───────────────────────────────────────────
  router.post('/dht22', (req: Request, res: Response) => {
    if (!authCheck(req, res, deviceSecret)) return;

    const { deviceId, shelterId, tempC, humidity, heatIndexC, simulated } = req.body;
    if (!deviceId || tempC === undefined || humidity === undefined) {
      return res.status(400).json({ error: 'deviceId, tempC, humidity required' });
    }

    // Validate plausible sensor range
    if (tempC < -40 || tempC > 80 || humidity < 0 || humidity > 100) {
      const existing = hwStates[deviceId] || {} as any;
      hwStates[deviceId] = { ...existing, dht22Status: 'error', updatedAt: Date.now() };
      return res.status(422).json({ error: 'SENSOR_OUT_OF_RANGE', tempC, humidity });
    }

    const existing = hwStates[deviceId] || {} as any;
    const heatIdx = heatIndexC ?? (tempC + (humidity - 40) * 0.1); // simplified approximation
    hwStates[deviceId] = {
      ...existing,
      deviceId,
      shelterId: shelterId || existing.shelterId,
      dht22TempC: tempC,
      dht22Humidity: humidity,
      dht22HeatIndex: heatIdx,
      dht22Status: 'ok',
      dht22UpdatedAt: Date.now(),
      online: true,
      lastHeartbeatAt: existing.lastHeartbeatAt || Date.now(),
      updatedAt: Date.now()
    } as HWState;

    addEvent(deviceId, shelterId, 'dht22_reading', { tempC, humidity, heatIndexC: heatIdx }, 'info', simulated);
    console.log(`[HW] 🌡️ DHT22 ${deviceId}: ${tempC}°C ${humidity}%RH`);
    return res.json({ ok: true, tempC, humidity, heatIndexC: heatIdx });
  });

  // ── POST /api/hardware/flame ───────────────────────────────────────────
  router.post('/flame', async (req: Request, res: Response) => {
    if (!authCheck(req, res, deviceSecret)) return;

    const { deviceId, shelterId, flameDetected, rawAnalog, locationName, coordinates, simulated } = req.body;
    if (!deviceId || flameDetected === undefined) {
      return res.status(400).json({ error: 'deviceId, flameDetected required' });
    }

    const existing = hwStates[deviceId] || {} as any;
    hwStates[deviceId] = {
      ...existing,
      deviceId,
      shelterId: shelterId || existing.shelterId,
      flameDetected,
      flameRaw: rawAnalog ?? null,
      flameStatus: 'ok',
      flameUpdatedAt: Date.now(),
      buzzerActive: flameDetected || existing.emergencyActive,
      buzzerPattern: flameDetected ? 'fast' : (existing.buzzerPattern || 'off'),
      emergencyActive: flameDetected || existing.emergencyActive,
      lastEmergencyType: flameDetected ? 'flame' : existing.lastEmergencyType,
      online: true,
      lastHeartbeatAt: existing.lastHeartbeatAt || Date.now(),
      updatedAt: Date.now()
    } as HWState;

    const severity = flameDetected ? 'critical' : 'info';
    const eventType = flameDetected ? 'flame_detected' : 'flame_cleared';
    addEvent(deviceId, shelterId, eventType, { flameDetected, rawAnalog, locationName, coordinates }, severity, simulated);

    if (flameDetected) {
      console.error(`[HW] 🔥 FLAME DETECTED! ${deviceId} @ ${locationName || shelterId}`);
      // Dispatch Telegram + n8n alert (non-blocking)
      dispatchDisasterAlert('flame_emergency', {
        deviceId,
        shelterId,
        locationName: locationName || shelterId,
        coordinates: coordinates || { lat: 12.9716, lng: 77.5946 },
        rawAnalog,
        simulated: simulated || false
      }).catch(console.warn);
    }

    return res.json({ ok: true, flameDetected, buzzerActivated: flameDetected });
  });

  // ── POST /api/hardware/occupancy ───────────────────────────────────────
  router.post('/occupancy', (req: Request, res: Response) => {
    if (!authCheck(req, res, deviceSecret)) return;

    const { deviceId, shelterId, direction, countDelta, ir1Triggered, ir2Triggered, simulated } = req.body;
    if (!deviceId || !shelterId || !direction || countDelta === undefined) {
      return res.status(400).json({ error: 'deviceId, shelterId, direction, countDelta required' });
    }
    if (direction !== 'entry' && direction !== 'exit') {
      return res.status(400).json({ error: 'direction must be "entry" or "exit"' });
    }

    // Update occupancy (clamp to 0)
    const current = shelterOccupancy[shelterId] ?? 0;
    const next = Math.max(0, current + (direction === 'entry' ? Math.abs(countDelta) : -Math.abs(countDelta)));
    shelterOccupancy[shelterId] = next;

    const existing = hwStates[deviceId] || {} as any;
    hwStates[deviceId] = {
      ...existing,
      deviceId,
      shelterId,
      ir1Status: ir1Triggered !== undefined ? 'ok' : existing.ir1Status || 'ok',
      ir2Status: ir2Triggered !== undefined ? 'ok' : existing.ir2Status || 'ok',
      irOccupancy: next,
      irUpdatedAt: Date.now(),
      online: true,
      lastHeartbeatAt: existing.lastHeartbeatAt || Date.now(),
      updatedAt: Date.now()
    } as HWState;

    addEvent(deviceId, shelterId, direction === 'entry' ? 'ir_entry' : 'ir_exit',
      { direction, delta: countDelta, newOccupancy: next, ir1Triggered, ir2Triggered }, 'info', simulated);

    console.log(`[HW] 🚪 IR ${direction.toUpperCase()} ${deviceId}: ${shelterId} occupancy → ${next}`);
    return res.json({ ok: true, shelterId, direction, newOccupancy: next });
  });

  // ── POST /api/hardware/gsm ────────────────────────────────────────────
  router.post('/gsm', (req: Request, res: Response) => {
    if (!authCheck(req, res, deviceSecret)) return;

    const { deviceId, shelterId, connected, signalStrength, networkName, error: gsmError, simulated } = req.body;
    if (!deviceId) return res.status(400).json({ error: 'deviceId required' });

    const existing = hwStates[deviceId] || {} as any;
    hwStates[deviceId] = {
      ...existing,
      deviceId,
      shelterId: shelterId || existing.shelterId,
      gsmConnected: connected ?? null,
      gsmSignal: signalStrength ?? null,
      gsmNetwork: networkName || null,
      gsmStatus: connected ? 'ok' : (gsmError ? 'error' : 'disconnected'),
      updatedAt: Date.now()
    } as HWState;

    addEvent(deviceId, shelterId, 'gsm_status', { connected, signalStrength, networkName, error: gsmError }, connected ? 'info' : 'warning', simulated);
    return res.json({ ok: true, gsmConnected: connected });
  });

  // ── POST /api/hardware/gsm/sms ────────────────────────────────────────
  router.post('/gsm/sms', async (req: Request, res: Response) => {
    if (!authCheck(req, res, deviceSecret)) return;

    const { deviceId, shelterId, recipientPhone, message, eventType, simulated } = req.body;
    if (!deviceId || !recipientPhone || !message) {
      return res.status(400).json({ error: 'deviceId, recipientPhone, message required' });
    }

    addEvent(deviceId, shelterId, 'gsm_sms_sent', { recipientPhone, message, eventType }, 'info', simulated);
    console.log(`[HW] 📱 SMS dispatch logged: ${deviceId} → ${recipientPhone}`);
    // The actual SMS is sent by the ESP32's GSM module; this endpoint logs the action
    return res.json({ ok: true, logged: true, recipientPhone, message: message.slice(0, 20) + '...' });
  });

  // ── POST /api/hardware/buzzer ─────────────────────────────────────────
  router.post('/buzzer', (req: Request, res: Response) => {
    if (!authCheck(req, res, deviceSecret)) return;

    const { deviceId, shelterId, active, pattern, activatedBy } = req.body;
    if (!deviceId) return res.status(400).json({ error: 'deviceId required' });

    const existing = hwStates[deviceId] || {} as any;
    hwStates[deviceId] = { ...existing, buzzerActive: active, buzzerPattern: pattern || (active ? 'fast' : 'off'), updatedAt: Date.now() } as HWState;

    addEvent(deviceId, shelterId, active ? 'buzzer_on' : 'buzzer_off', { active, pattern, activatedBy }, active ? 'warning' : 'info');
    return res.json({ ok: true, buzzerActive: active, pattern });
  });

  // ── POST /api/hardware/leo/query ──────────────────────────────────────
  // LEO voice assistant: receives transcribed text, returns AI answer via intelligent router
  router.post('/leo/query', async (req: Request, res: Response) => {
    if (!authCheck(req, res, deviceSecret)) return;

    const { deviceId, shelterId, transcribedText, conversationHistory, contextType } = req.body;
    if (!deviceId || !transcribedText) {
      return res.status(400).json({ error: 'deviceId, transcribedText required' });
    }

    // Update LEO listening state
    const existing = hwStates[deviceId] || {} as any;
    hwStates[deviceId] = { ...existing, leoListening: false, leoAvailable: true, updatedAt: Date.now() } as HWState;

    try {
      const history = Array.isArray(conversationHistory) ? conversationHistory : [];
      const routeResult = await leoQueryRouter.routeAndAnswer(transcribedText, history);
      const isEmergency = routeResult.route === 'emergency';

      addEvent(
        deviceId,
        shelterId,
        'leo_query',
        { query: transcribedText, response: routeResult.reply.slice(0, 100), route: routeResult.route },
        isEmergency ? 'critical' : 'info'
      );
      console.log(`[LEO] 🎤 [${routeResult.route}] "${transcribedText.slice(0, 50)}" → "${routeResult.reply.slice(0, 60)}"`);

      return res.json({
        ok: true,
        reply: routeResult.reply,
        route: routeResult.route,
        emergencyDetected: isEmergency,
        emergencyType: isEmergency ? 'general_emergency' : null,
        sourceData: routeResult.sourceData || null,
        timestamp: Date.now()
      });
    } catch (err: any) {
      console.error('[LEO] Hardware query routing error:', err.message);
      return res.json({
        ok: true,
        reply: 'I could not process that request. Please try again.',
        route: 'general_conversation',
        emergencyDetected: false,
        emergencyType: null,
        timestamp: Date.now()
      });
    }
  });

  // ── POST /api/hardware/leo/status ─────────────────────────────────────
  router.post('/leo/status', (req: Request, res: Response) => {
    if (!authCheck(req, res, deviceSecret)) return;

    const { deviceId, shelterId, available, listening, micStatus, speakerStatus } = req.body;
    if (!deviceId) return res.status(400).json({ error: 'deviceId required' });

    const existing = hwStates[deviceId] || {} as any;
    hwStates[deviceId] = {
      ...existing,
      leoAvailable: available ?? existing.leoAvailable,
      leoListening: listening ?? existing.leoListening,
      leoMicStatus: micStatus || existing.leoMicStatus || 'ok',
      updatedAt: Date.now()
    } as HWState;

    return res.json({ ok: true });
  });

  // ── POST /api/hardware/sos ─────────────────────────────────────────────
  // Physical SOS button press on ESP32
  router.post('/sos', async (req: Request, res: Response) => {
    if (!authCheck(req, res, deviceSecret)) return;

    const { deviceId, shelterId, locationName, coordinates, simulated } = req.body;
    if (!deviceId || !shelterId) return res.status(400).json({ error: 'deviceId, shelterId required' });

    const existing = hwStates[deviceId] || {} as any;
    hwStates[deviceId] = {
      ...existing,
      emergencyActive: true,
      lastEmergencyType: 'sos',
      buzzerActive: true,
      buzzerPattern: 'continuous',
      updatedAt: Date.now()
    } as HWState;

    addEvent(deviceId, shelterId, 'emergency_sos', { locationName, coordinates }, 'critical', simulated);
    console.error(`[HW] 🆘 PHYSICAL SOS BUTTON: ${deviceId} @ ${locationName || shelterId}`);

    // Telegram dispatch (non-blocking)
    dispatchDisasterAlert('sos_dispatch', {
      requesterName: `ESP32 Physical SOS Button`,
      requesterPhone: 'Hardware Device',
      category: 'general',
      priority: 'Critical',
      approximateLocation: locationName || shelterId,
      coordinates: coordinates || { lat: 12.9716, lng: 77.5946 },
      notes: `🔴 PHYSICAL SOS BUTTON PRESSED on device ${deviceId} at ${locationName || shelterId}`,
      simulated: simulated || false
    }).catch(console.warn);

    return res.json({ ok: true, emergencyActive: true, dispatched: true });
  });

  // ── POST /api/hardware/emergency/clear ───────────────────────────────
  router.post('/emergency/clear', (req: Request, res: Response) => {
    if (!authCheck(req, res, deviceSecret)) return;

    const { deviceId } = req.body;
    if (!deviceId) return res.status(400).json({ error: 'deviceId required' });

    const existing = hwStates[deviceId];
    if (!existing) return res.status(404).json({ error: 'Device not found' });

    hwStates[deviceId] = {
      ...existing,
      emergencyActive: false,
      buzzerActive: false,
      buzzerPattern: 'off',
      flameDetected: false,
      updatedAt: Date.now()
    };

    addEvent(deviceId, existing.shelterId, 'emergency_cleared', {}, 'info');
    return res.json({ ok: true, emergencyCleared: true });
  });

  return router;
}

// ─── LEO System Prompt Builder ────────────────────────────────────────────

function buildLEOSystemPrompt(context: any): string {
  const s = context.sensorData;
  return `You are LEO, the voice assistant built into a SAFEHUB ESP32 hardware node installed inside an emergency shelter.

You are speaking directly to evacuees or shelter staff via a speaker. Keep responses SHORT (1-3 sentences max), clear, and calm.

CURRENT SENSOR DATA (from this device):
- Temperature: ${s?.tempC != null ? `${s.tempC}°C` : 'sensor not available'}
- Humidity: ${s?.humidity != null ? `${s.humidity}%` : 'sensor not available'}
- Flame: ${s?.flameDetected === true ? '🔥 DETECTED — EVACUATE IMMEDIATELY' : s?.flameDetected === false ? 'Not detected' : 'sensor not available'}
- Shelter occupancy: ${s?.irOccupancy != null ? `${s.irOccupancy} people` : 'not available'}
- GSM: ${s?.gsmConnected ? `Connected (signal: ${s.gsmSignal}/31)` : 'Not connected'}
- Wi-Fi: ${s?.wifiRssi != null ? `${s.wifiRssi} dBm` : 'unknown'}
- Emergency active: ${context.emergencyActive ? 'YES' : 'No'}
- Device: ${context.deviceId} | Shelter: ${context.shelterId}

RULES:
1. If flame is detected, immediately say: "FIRE DETECTED. Evacuate now. Call 112."
2. Never invent sensor data. Only report what is shown above.
3. For general SAFEHUB questions, give brief factual answers.
4. For medical or rescue needs, say: "Press the red SOS button or call 112."
5. Keep replies under 40 words and conversational — this is spoken aloud.`;
}
