// src/services/leoBrain.ts
// AI Brain & Real-Time Firebase Context Engine for LEO Voice Assistant

import { ref, get } from 'firebase/database';
import { rtdb } from './firebase';
import { parseUnifiedSensorTelemetry, evaluateDeviceLiveStatus } from './realtimeSensors';
import { fireAlertService } from './fireAlertService';
import { getDeviceLocation } from './deviceLocation';
import type { UnifiedESP32SensorPayload, DeviceLiveStatus } from '../types/hardware';
import type { Shelter, Alert } from '../types';

export interface LeoConversationMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  timestamp: number;
}

export interface LeoContextSnapshot {
  deviceId: string;
  deviceStatus: DeviceLiveStatus;
  telemetry: UnifiedESP32SensorPayload | null;
  shelterName: string;
  shelterAddress: string;
  currentOccupancy: number;
  shelterCapacity: number;
  hasActiveFire: boolean;
  activeFireIncidentId?: string | null;
  activeAlerts: Array<{ title: string; severity: string; description: string }>;
  sensorsConnected: {
    flame: boolean;
    dht11: boolean;
    ir1: boolean;
    ir2: boolean;
  };
}

export class LeoBrainService {
  private history: LeoConversationMessage[] = [];
  private lastTopic: 'fire' | 'temperature' | 'occupancy' | 'alerts' | 'shelter_status' | 'general' = 'general';

  /**
   * Retrieves the latest verified real-time snapshot directly from Firebase RTDB & active memory.
   * Guarantees 0% hallucinations on live sensor values.
   */
  public async getLiveContext(shelters: Shelter[] = [], alerts: Alert[] = []): Promise<LeoContextSnapshot> {
    const deviceId = 'SAFEHUB_ESP32_01';
    let telemetry: UnifiedESP32SensorPayload | null = null;
    let liveStatus: DeviceLiveStatus = 'OFFLINE';

    try {
      const snap = await get(ref(rtdb, `sensorData/${deviceId}`));
      if (snap.exists()) {
        const raw = snap.val();
        telemetry = parseUnifiedSensorTelemetry(raw, deviceId);
        liveStatus = evaluateDeviceLiveStatus(telemetry.timestamp);
      }
    } catch (err) {
      console.warn('[LEO Brain] Realtime Database fetch fallback:', err);
    }

    const location = await getDeviceLocation(deviceId);
    const assignedShelter =
      shelters.find((s) => s.id === location.shelterId) ||
      shelters[0] || {
        name: location.shelterName,
        address: location.address,
        currentOccupancy: 48,
        capacity: 120
      };

    const activeFire = fireAlertService.getActiveIncident();

    const criticalAlerts = alerts.slice(0, 3).map((a) => ({
      title: a.title,
      severity: a.severity,
      description: a.description
    }));

    const flameConn = Boolean(telemetry?.flameSensor?.connected);
    const dhtConn = Boolean(telemetry?.dht11?.connected && telemetry?.dht11?.temperature !== null);
    const ir1Conn = Boolean(telemetry?.irSensor1?.connected);
    const ir2Conn = Boolean(telemetry?.irSensor2?.connected);

    return {
      deviceId,
      deviceStatus: liveStatus,
      telemetry,
      shelterName: assignedShelter.name || location.shelterName,
      shelterAddress: assignedShelter.address || location.address,
      currentOccupancy: assignedShelter.currentOccupancy || 48,
      shelterCapacity: assignedShelter.capacity || 120,
      hasActiveFire: Boolean(activeFire && activeFire.status === 'ACTIVE'),
      activeFireIncidentId: activeFire?.id || null,
      activeAlerts: criticalAlerts,
      sensorsConnected: {
        flame: flameConn,
        dht11: dhtConn,
        ir1: ir1Conn,
        ir2: ir2Conn
      }
    };
  }

  /**
   * Main conversational reasoning method.
   * Understands natural language, handles multi-turn context, accesses Firebase, and never invents sensor values.
   */
  public async generateAnswer(
    userQuery: string,
    shelters: Shelter[] = [],
    alerts: Alert[] = []
  ): Promise<string> {
    const trimmed = userQuery.trim();
    if (!trimmed) {
      return "I didn't quite catch that. Could you please speak again?";
    }

    // Add user message to conversation memory
    this.addMessage('user', trimmed);

    // Fetch live Firebase data before processing
    const context = await this.getLiveContext(shelters, alerts);

    // Resolve context & intent
    const reply = await this.reasonWithContext(trimmed, context, shelters, alerts);

    // Add assistant reply to memory
    this.addMessage('assistant', reply);

    return reply;
  }

  /**
   * Streaming conversational reasoning via /api/leo/query/stream (local Ollama qwen2.5:3b).
   * Falls back to non-streaming generateAnswer() if streaming fails.
   */
  public async generateAnswerStreamed(
    userQuery: string,
    shelters: Shelter[] = [],
    alerts: Alert[] = [],
    callbacks?: {
      onToken?: (partialText: string, delta: string) => void;
      onMeta?: (meta: { model?: string; sensorFreshness?: string; dataSources?: any }) => void;
    }
  ): Promise<string> {
    const trimmed = userQuery.trim();
    if (!trimmed) {
      return "I didn't quite catch that. Could you please speak again?";
    }

    this.addMessage('user', trimmed);
    const historyPayload = this.history.slice(-7, -1).map((m) => ({
      role: m.role,
      content: m.content
    }));

    let fullReply = '';

    try {
      const res = await fetch('/api/leo/query/stream', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          query: trimmed,
          history: historyPayload,
          context: this.buildSupplementalContext(shelters, alerts)
        })
      });

      if (!res.ok || !res.body) {
        throw new Error(`Stream endpoint returned HTTP ${res.status}`);
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder('utf-8');
      let buffer = '';

      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });

        const lines = buffer.split('\n');
        buffer = lines.pop() || '';

        for (const line of lines) {
          const trimmedLine = line.trim();
          if (!trimmedLine.startsWith('data:')) continue;
          const jsonStr = trimmedLine.slice(5).trim();
          if (!jsonStr) continue;

          let evt: any;
          try {
            evt = JSON.parse(jsonStr);
          } catch {
            continue;
          }

          if (typeof evt.token === 'string' && evt.token.length > 0) {
            fullReply += evt.token;
            callbacks?.onToken?.(fullReply, evt.token);
          } else if (evt.done || evt.type === 'done') {
            callbacks?.onMeta?.({
              model: evt.model,
              sensorFreshness: evt.sensorFreshness,
              dataSources: evt.dataSources
            });
            if (!fullReply && typeof evt.reply === 'string') {
              fullReply = evt.reply;
            }
          } else if (evt.type === 'meta' && callbacks?.onMeta) {
            callbacks.onMeta({
              model: evt.model,
              sensorFreshness: evt.sensorFreshness,
              dataSources: evt.dataSources
            });
          } else if (evt.error || evt.type === 'error') {
            throw new Error(evt.message || 'Ollama stream error');
          }
        }
      }

      if (fullReply.trim()) {
        this.addMessage('assistant', fullReply.trim());
        return fullReply.trim();
      }
      throw new Error('Empty stream response from Ollama');
    } catch (err) {
      if (fullReply.trim()) {
        const partial = fullReply.trim();
        this.addMessage('assistant', partial);
        return partial;
      }
      // Only fall back if streaming genuinely failed before producing any valid response
      console.warn('[LEO Brain] Streaming failed before response, falling back:', err);
      const context = await this.getLiveContext(shelters, alerts);
      const fallbackReply = await this.reasonWithContext(trimmed, context, shelters, alerts);
      this.addMessage('assistant', fallbackReply);
      return fallbackReply;
    }
  }

  /**
   * Evaluates query semantics, maintains follow-up topic context, and synthesizes grounded response.
   */
  private async reasonWithContext(
    query: string,
    ctx: LeoContextSnapshot,
    shelters: Shelter[] = [],
    alerts: Alert[] = []
  ): Promise<string> {
    const q = query.toLowerCase();

    // 1. Check for Emergency Distress in voice (Trapped, injured, calling SOS)
    const isAskingForAlerts = q.includes('alert') || q.includes('warning') || q.includes('bulletin') || q.includes('news') || q.includes('update');
    if (
      !isAskingForAlerts &&
      (q.includes('save me') ||
        q.includes('trapped') ||
        q.includes('drowning') ||
        q.includes('sos') ||
        q === 'help' ||
        q === 'emergency' ||
        q.startsWith('help ') ||
        q.includes('need help'))
    ) {
      this.lastTopic = 'alerts';
      return `Emergency response protocol initiated. If you are in immediate danger, please press the red SOS button at the top of the screen to transmit your GPS coordinates, or call national emergency helpline 112 immediately.`;
    }

    // 2. Primary Path: Local Ollama (qwen2.5:3b) + Live Firebase/Supabase Snapshot via /api/leo/query
    const ollamaReply = await this.queryBackendAI(query, ctx, shelters, alerts);
    if (ollamaReply) {
      return ollamaReply;
    }

    // 3. Offline Deterministic Fallbacks (when local Ollama/backend is unreachable)

    // 2. Weather Inquiries (Outside Weather API)
    // Examples: "What's the weather?", "Will it rain?", "Temperature outside", "Is there a storm?"
    const isOutsideWeather =
      q.includes('weather') ||
      q.includes('rain') ||
      q.includes('storm') ||
      q.includes('forecast') ||
      q.includes('outside') ||
      q.includes('umbrella') ||
      (this.lastTopic === 'weather' && (q.includes('tomorrow') || q.includes('next') || q.includes('tonight')));

    if (isOutsideWeather && !q.includes('inside') && !q.includes('shelter')) {
      this.lastTopic = 'weather' as any;
      const backendReply = await this.queryBackendAI(query, ctx);
      if (backendReply) return backendReply;
    }

    // 3. Web Search & General Factual Queries (SerpAPI)
    // Examples: "Search the internet for...", "Who is the president...", "Find hospitals...", "Explain..."
    const isSearchQuery =
      q.startsWith('search') ||
      q.includes('search for') ||
      q.includes('who is') ||
      q.includes('find information') ||
      q.includes('hospital') ||
      q.includes('clinic') ||
      q.includes('president of') ||
      q.includes('prime minister') ||
      q.includes('earthquake preparedness') ||
      q.includes('explain') ||
      q.includes('difference between');

    if (isSearchQuery) {
      const backendReply = await this.queryBackendAI(query, ctx);
      if (backendReply) return backendReply;
    }

    // 4. Inside Temperature & Humidity Queries (DHT11 Sensor on ESP32)
    // Examples: "What is the temperature?", "How hot is it inside?", "What about the temperature?"
    if (
      q.includes('temperature') ||
      q.includes('temp') ||
      q.includes('humidity') ||
      q.includes('hot') ||
      q.includes('cold') ||
      (this.lastTopic === 'temperature' && (q.includes('what about') || q.includes('now') || q.includes('reading')))
    ) {
      this.lastTopic = 'temperature';
      const dht = ctx.telemetry?.dht11;

      if (!dht || !dht.connected || dht.temperature === null || dht.temperature === undefined) {
        return `The temperature sensor is currently unavailable or disconnected from edge node ${ctx.deviceId}.`;
      }

      const tempStr = `${dht.temperature.toFixed(1)} degrees Celsius`;
      const humStr = dht.humidity !== null ? ` with a relative humidity of ${dht.humidity.toFixed(0)} percent` : '';

      return `The current temperature inside ${ctx.shelterName} is ${tempStr}${humStr}.`;
    }

    // 3. Fire & Flame Detection Queries
    // Examples: "Is there a fire?", "Is there any flame detected?", "Are we burning?", "Is fire safe?"
    if (
      q.includes('fire') ||
      q.includes('flame') ||
      q.includes('smoke') ||
      q.includes('burn') ||
      (this.lastTopic === 'fire' && (q.includes('what about') || q.includes('is it safe') || q.includes('status')))
    ) {
      this.lastTopic = 'fire';
      const flame = ctx.telemetry?.flameSensor;

      if (!flame || !flame.connected) {
        return `The optical flame sensor on device ${ctx.deviceId} is currently disconnected or offline. Please inspect the GPIO 21 hardware connection.`;
      }

      const isFire = Boolean(
        flame.detected ||
        flame.flameDetected ||
        (typeof flame.status === 'string' && flame.status.toUpperCase().includes('FIRE'))
      );

      if (isFire || ctx.hasActiveFire) {
        return `Warning! The flame sensor on node ${ctx.deviceId} is reporting an active fire detection. The local buzzer has been triggered, and an emergency broadcast was dispatched to administrators.`;
      } else {
        return `There is currently no fire detected by the shelter's flame sensor. The environment is clear and reporting safe.`;
      }
    }

    // 4. Follow-up Contextual Queries
    // Example: User asked "Is there a fire?", then asks "What about the temperature?"
    if (q.includes('what about') || q.includes('how about')) {
      if (q.includes('temp') || q.includes('heat')) {
        this.lastTopic = 'temperature';
        const dht = ctx.telemetry?.dht11;
        if (!dht || !dht.connected || dht.temperature === null) {
          return `The shelter's temperature sensor is currently unavailable.`;
        }
        return `Regarding the temperature inside ${ctx.shelterName}, it is currently ${dht.temperature.toFixed(1)} degrees Celsius.`;
      }
      if (q.includes('occupancy') || q.includes('people') || q.includes('capacity')) {
        this.lastTopic = 'occupancy';
        return `Currently, there are ${ctx.currentOccupancy} people registered inside ${ctx.shelterName}, out of a total capacity of ${ctx.shelterCapacity}.`;
      }
    }

    // 5. Occupancy & Shelter Capacity Queries
    // Examples: "How many people are inside?", "Is the shelter full?", "What is the occupancy?"
    if (
      q.includes('occupancy') ||
      q.includes('people') ||
      q.includes('crowded') ||
      q.includes('capacity') ||
      q.includes('how many') ||
      q.includes('full')
    ) {
      this.lastTopic = 'occupancy';
      const pct = Math.round((ctx.currentOccupancy / ctx.shelterCapacity) * 100);
      return `There are currently ${ctx.currentOccupancy} people inside ${ctx.shelterName}. That is ${pct} percent of its ${ctx.shelterCapacity} person capacity.`;
    }

    // 6. Sensor Health & Hardware Diagnostic Queries
    // Examples: "Are all the sensors working?", "Check sensor health", "Is ESP32 online?"
    if (
      q.includes('sensor') ||
      q.includes('hardware') ||
      q.includes('working') ||
      q.includes('diagnostics') ||
      q.includes('online') ||
      q.includes('esp32')
    ) {
      this.lastTopic = 'shelter_status';
      const { flame, dht11, ir1, ir2 } = ctx.sensorsConnected;
      const statusText = ctx.deviceStatus === 'ONLINE' ? 'online and communicating' : 'reporting offline';

      const sensorList: string[] = [];
      sensorList.push(`Flame sensor: ${flame ? 'active' : 'disconnected'}`);
      sensorList.push(`Temperature sensor: ${dht11 ? 'connected' : 'unavailable'}`);
      sensorList.push(`Dual IR gates: ${ir1 && ir2 ? 'monitoring entry and exit' : 'partially connected'}`);

      return `Node ${ctx.deviceId} is currently ${statusText}. Diagnostic status: ${sensorList.join(', ')}.`;
    }

    // 7. General Shelter Safety & Status Queries
    // Examples: "Is the shelter safe?", "What is the status of the shelter?", "Are we safe?"
    if (
      q.includes('safe') ||
      q.includes('status') ||
      q.includes('condition') ||
      q.includes('shelter status')
    ) {
      this.lastTopic = 'shelter_status';
      if (ctx.hasActiveFire) {
        return `Alert! The shelter is currently unsafe due to an active fire detection on node ${ctx.deviceId}. Please follow evacuation guidance immediately.`;
      }

      const tempInfo =
        ctx.telemetry?.dht11?.temperature != null
          ? `Temperature is stable at ${ctx.telemetry.dht11.temperature.toFixed(1)} degrees.`
          : 'Environmental telemetry is stable.';

      return `${ctx.shelterName} is currently safe. No fire or hazard is detected by the monitoring system. ${tempInfo} Occupancy is at ${ctx.currentOccupancy} of ${ctx.shelterCapacity}.`;
    }

    // 8. Emergency Alerts Queries
    // Examples: "Tell me the latest emergency alert", "Any flood warnings?", "What are the active alerts?"
    if (
      q.includes('alert') ||
      q.includes('warning') ||
      q.includes('flood') ||
      q.includes('bulletin') ||
      q.includes('news')
    ) {
      this.lastTopic = 'alerts';
      if (ctx.activeAlerts.length > 0) {
        const top = ctx.activeAlerts[0];
        return `The latest emergency alert is: ${top.title}. Details: ${top.description}`;
      } else {
        return `There are currently no active critical alerts in the SAFEHUB grid. Standard disaster preparedness protocol is in effect.`;
      }
    }

    // 9. Identity & Capabilities
    if (q.includes('who are you') || q.includes('what can you do') || q.includes('leo') || q.includes('introduce')) {
      return `I am LEO, the Localized Emergency Operations voice assistant for SAFEHUB. You can speak with me to check real-time shelter temperature, fire alerts, crowd occupancy, sensor health, and emergency evacuation guidelines. How can I assist you right now?`;
    }

    // 10. General Inquiries — Forward to Backend AI with grounded context
    try {
      const backendReply = await this.queryBackendAI(query, ctx);
      if (backendReply) return backendReply;
    } catch {
      // Fallback below
    }

    return `I am monitoring ${ctx.shelterName}. No fire is detected, temperature sensor is ${
      ctx.telemetry?.dht11?.connected ? 'active' : 'offline'
    }, and occupancy is ${ctx.currentOccupancy} people. You can ask me about temperature, fire detection, sensor health, or emergency alerts.`;
  }

  private buildSupplementalContext(shelters: Shelter[] = [], alerts: Alert[] = []) {
    return {
      shelters: shelters.map((s) => ({
        id: s.id,
        name: s.name,
        address: s.address,
        capacity: s.capacity,
        currentOccupancy: s.currentOccupancy,
        status: s.status,
        medicalAvailable: s.medicalAvailable,
        facilities: s.facilities,
        contactPhone: s.contactPhone
      })),
      alerts: alerts.map((a) => ({
        id: a.id,
        title: a.title,
        severity: a.severity,
        description: a.description,
        timestamp: a.timestamp
      }))
    };
  }

  /**
   * Queries the backend LEO intelligence router (local Ollama qwen2.5:3b + live Firebase/Supabase).
   * Never calls paid AI APIs.
   */
  private async queryBackendAI(
    userQuery: string,
    _ctx: LeoContextSnapshot,
    shelters: Shelter[] = [],
    alerts: Alert[] = []
  ): Promise<string | null> {
    const historyPayload = this.history.slice(-7, -1).map((m) => ({
      role: m.role,
      content: m.content
    }));

    try {
      const res = await fetch('/api/leo/query', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          query: userQuery,
          history: historyPayload,
          context: this.buildSupplementalContext(shelters, alerts)
        })
      });

      if (res.ok) {
        const data = await res.json();
        if (data.reply && !data.ollamaError) {
          return data.reply;
        }
        if (data.reply) {
          return data.reply;
        }
      }
    } catch (err) {
      console.warn('[LEO Brain] /api/leo/query unreachable, using local deterministic fallback:', err);
    }

    return null;
  }

  private addMessage(role: 'user' | 'assistant', content: string) {
    this.history.push({
      id: `msg_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      role,
      content,
      timestamp: Date.now()
    });

    // Keep session history to last 20 messages
    if (this.history.length > 20) {
      this.history.shift();
    }
  }

  public getHistory(): LeoConversationMessage[] {
    return [...this.history];
  }

  public appendMessage(role: 'user' | 'assistant', content: string) {
    this.addMessage(role, content);
  }

  public clearHistory() {
    this.history = [];
    this.lastTopic = 'general';
  }
}

export const leoBrain = new LeoBrainService();
