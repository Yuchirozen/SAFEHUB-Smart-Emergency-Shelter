// server/ollamaService.ts
// Local Ollama AI Service for LEO (uses qwen2.5:3b at http://localhost:11434)
// Strictly local & free: zero calls to xAI, OpenAI, Twilio, or any paid LLM API.

import type { Response } from 'express';
import type { LiveSafehubSnapshot } from './safehubDataService';

export interface OllamaHealthStatus {
  connected: boolean;
  modelAvailable: boolean;
  baseUrl: string;
  model: string;
  availableModels: string[];
  error?: string;
}

export interface OllamaChatTurn {
  role: 'user' | 'assistant';
  content: string;
}

export function getOllamaConfig() {
  return {
    baseUrl: (process.env.OLLAMA_BASE_URL || 'http://localhost:11434').trim().replace(/\/+$/, ''),
    model: (process.env.OLLAMA_MODEL || 'qwen2.5:3b').trim()
  };
}

/**
 * Checks whether local Ollama is running and the configured model (qwen2.5:3b) is available.
 */
export async function checkOllamaHealth(): Promise<OllamaHealthStatus> {
  const { baseUrl, model } = getOllamaConfig();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);

  try {
    const res = await fetch(`${baseUrl}/api/tags`, { signal: controller.signal });
    clearTimeout(timer);

    if (!res.ok) {
      return {
        connected: false,
        modelAvailable: false,
        baseUrl,
        model,
        availableModels: [],
        error: `Ollama HTTP ${res.status} ${res.statusText}`
      };
    }

    const data = await res.json();
    const modelsList: string[] = Array.isArray(data?.models)
      ? data.models.map((m: any) => String(m.name || m.model || '')).filter(Boolean)
      : [];

    const modelAvailable = modelsList.some(
      (m) => m === model || m.startsWith(`${model}:`) || m.split(':')[0] === model.split(':')[0] && m === model
    );

    return {
      connected: true,
      modelAvailable,
      baseUrl,
      model,
      availableModels: modelsList,
      error: modelAvailable ? undefined : `Model "${model}" not found in Ollama. Available: ${modelsList.join(', ') || 'none'}`
    };
  } catch (err: any) {
    clearTimeout(timer);
    return {
      connected: false,
      modelAvailable: false,
      baseUrl,
      model,
      availableModels: [],
      error: err.name === 'AbortError' ? 'Connection to local Ollama timed out' : err.message || 'Ollama unreachable'
    };
  }
}

/**
 * Builds a strictly grounded, compact system prompt from live read-only Firebase/Supabase data.
 * Filters verbose per-record details when the query targets a specific domain to minimize CPU prompt-eval latency.
 */
export function buildLeoSystemPrompt(
  snapshot: LiveSafehubSnapshot,
  extraContext?: { weatherSummary?: string; webSearchSummary?: string },
  query?: string
): string {
  const s = snapshot.sensors;
  const q = (query || '').toLowerCase();

  const wantsSensors =
    !q ||
    /\b(temp|temperature|humidity|humid|flame|fire|sensor|sensors|dht11|ir|smoke|reading|readings|telemetry|esp32|incident|alert|alerts)\b/.test(
      q
    );
  const wantsShelters =
    !q ||
    /\b(shelter|shelters|capacity|occupancy|occupied|people|full|available|compare|resource|resources|medical|camp|facility|facilities|where)\b/.test(
      q
    );

  const shelterLines = !wantsShelters
    ? '(Omitted for sensor query; see shelter summary above.)'
    : snapshot.shelters.length > 0
    ? snapshot.shelters
        .map((sh, i) => {
          const facilitiesStr = sh.facilities.length > 0 ? sh.facilities.join(', ') : 'None';
          const resourcesStr = sh.resources ? ` | Resources: ${JSON.stringify(sh.resources)}` : '';
          return `${i + 1}. ${sh.name} | ${sh.address} | Occupancy: ${sh.currentOccupancy} / ${sh.capacity} (${sh.occupancyPct}% full, ${sh.availableSpots} free) | Status: ${sh.status.toUpperCase()} | Medical: ${sh.medicalAvailable ? 'YES' : 'NO'} | Facilities: ${facilitiesStr}${resourcesStr}`;
        })
        .join('\n')
    : 'UNAVAILABLE: No shelter records returned.';

  const alertLines =
    snapshot.alerts.length > 0
      ? snapshot.alerts
          .slice(0, 5)
          .map(
            (a, i) =>
              `${i + 1}. [${a.severity.toUpperCase()}] ${a.title} (${a.category}, ${a.affectedArea || 'Unspecified'}, ${a.createdAtIso || 'No timestamp'}): ${a.description}`
          )
          .join('\n')
      : 'None.';

  const fireIncidentBlock = s.activeFireIncident
    ? `Latest Fire Incident: ${s.activeFireIncident.id} | Status: ${s.activeFireIncident.status} | Shelter: ${s.activeFireIncident.shelterName || 'Unknown'} | Detected: ${s.activeFireIncident.detectedAtIso || 'N/A'} | Resolved: ${s.activeFireIncident.resolvedAtIso || 'Unresolved'} | Telegram Confirmed: ${s.activeFireIncident.telegramSent ? 'YES' : 'NO'} | In-App Confirmed: ${s.activeFireIncident.inAppBroadcast ? 'YES' : 'NO'}`
    : 'No fire incident record in RTDB.';

  const sensorBlock = wantsSensors
    ? `- Node: ${s.deviceId} (${s.available ? 'ONLINE' : 'UNAVAILABLE'}, ${s.deviceStatus})
- Reading Freshness: ${s.freshness} — ${s.freshnessNote}
- Timestamp: ${s.timestampIso || 'Unavailable'} (Estimated: ${s.timestampEstimated ? 'YES' : 'NO'})
- DHT11: ${s.dht11.connected ? 'CONNECTED' : 'DISCONNECTED/UNAVAILABLE'} | Temp: ${s.dht11.temperatureC !== null ? `${s.dht11.temperatureC} °C` : 'UNAVAILABLE'} | Humidity: ${s.dht11.humidityPct !== null ? `${s.dht11.humidityPct}%` : 'UNAVAILABLE'}
- Flame: ${s.flameSensor.connected ? 'CONNECTED' : 'DISCONNECTED/UNAVAILABLE'} | Detected: ${s.flameSensor.detected ? 'YES (ACTIVE FIRE)' : 'NO'} (${s.flameSensor.status})
- IR1 Entrance: ${s.irSensor1.connected ? (s.irSensor1.detected ? 'TRIGGERED' : 'IDLE') : 'DISCONNECTED'} | IR2 Exit: ${s.irSensor2.connected ? (s.irSensor2.detected ? 'TRIGGERED' : 'IDLE') : 'DISCONNECTED'}
- ${fireIncidentBlock}`
    : `- Reading Freshness: ${s.freshness} | Flame: ${s.flameSensor.detected ? 'YES (ACTIVE FIRE)' : 'SAFE'} | Temp: ${s.dht11.temperatureC !== null ? `${s.dht11.temperatureC} °C` : 'UNAVAILABLE'}`;

  const extraSection = [
    extraContext?.weatherSummary ? `WEATHER:\n${extraContext.weatherSummary}` : '',
    extraContext?.webSearchSummary ? `WEB SEARCH:\n${extraContext.webSearchSummary}` : ''
  ]
    .filter(Boolean)
    .join('\n\n');

  return `You are Leo, the SAFEHUB emergency shelter AI assistant on Ollama (${getOllamaConfig().model}). Data retrieved at ${snapshot.fetchedAtIso}.

RULES:
1. NEVER fabricate sensor readings, shelter counts, occupancy, capacities, resources, alerts, or timestamps.
2. Only use facts from VERIFIED LIVE DATA below or conversation history. If missing/disconnected, say it is unavailable.
3. Mention sensor freshness (${s.freshness}) when reporting ESP32 readings.
4. Separate database facts from general advice. Never claim an alert or Telegram was sent unless confirmed YES.
5. Be concise and clear (2-4 sentences for simple questions; brief bullets for comparisons).

SOURCES: RTDB=${snapshot.dataSources.firebaseRtdb}, Supabase=${snapshot.dataSources.supabase}, Firestore=${snapshot.dataSources.firestore}

=== ESP32 SENSORS ===
${sensorBlock}

=== SHELTER SUMMARY ===
Total: ${snapshot.shelterSummary.totalShelters} | With Space: ${snapshot.shelterSummary.availableShelters} | Full: ${snapshot.shelterSummary.fullShelters} | Combined Occupancy: ${snapshot.shelterSummary.totalOccupancy} / ${snapshot.shelterSummary.totalCapacity} (${snapshot.shelterSummary.totalAvailableSpots} free)

=== SHELTERS ===
${shelterLines}

=== ALERTS ===
${alertLines}${extraSection ? `\n\n${extraSection}` : ''}`;
}

/**
 * Generates a single non-streaming response from local Ollama (qwen2.5:3b).
 */
export async function generateOllamaResponse(
  query: string,
  history: OllamaChatTurn[],
  snapshot: LiveSafehubSnapshot,
  extraContext?: { weatherSummary?: string; webSearchSummary?: string }
): Promise<{ ok: boolean; reply?: string; error?: string }> {
  const { baseUrl, model } = getOllamaConfig();
  const systemPrompt = buildLeoSystemPrompt(snapshot, extraContext, query);

  const messages = [
    { role: 'system', content: systemPrompt },
    ...history.slice(-10).map((m) => ({ role: m.role, content: m.content })),
    { role: 'user', content: query }
  ];

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 120000);

  try {
    const res = await fetch(`${baseUrl}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model,
        messages,
        stream: false,
        keep_alive: '30m',
        options: {
          temperature: 0.2,
          top_p: 0.9,
          num_ctx: 4096,
          num_predict: 300
        }
      }),
      signal: controller.signal
    });

    clearTimeout(timer);

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      return { ok: false, error: `Ollama returned HTTP ${res.status}: ${errText || res.statusText}` };
    }

    const data = await res.json();
    const reply = data?.message?.content?.trim();
    if (!reply) {
      return { ok: false, error: 'Ollama returned an empty response.' };
    }

    return { ok: true, reply };
  } catch (err: any) {
    clearTimeout(timer);
    return {
      ok: false,
      error: err.name === 'AbortError' ? 'Ollama response timed out' : err.message || 'Failed to connect to Ollama'
    };
  }
}

/**
 * Streams tokens from local Ollama (/api/chat stream: true) over Server-Sent Events (SSE).
 */
export async function streamOllamaResponse(
  query: string,
  history: OllamaChatTurn[],
  snapshot: LiveSafehubSnapshot,
  res: Response,
  extraContext?: { weatherSummary?: string; webSearchSummary?: string }
): Promise<void> {
  const { baseUrl, model } = getOllamaConfig();
  const systemPrompt = buildLeoSystemPrompt(snapshot, extraContext, query);

  const messages = [
    { role: 'system', content: systemPrompt },
    ...history.slice(-10).map((m) => ({ role: m.role, content: m.content })),
    { role: 'user', content: query }
  ];

  if (!res.headersSent) {
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    if (typeof (res as any).flushHeaders === 'function') {
      (res as any).flushHeaders();
    }
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 120000);
  const heartbeat = setInterval(() => {
    if (!res.writableEnded) {
      res.write(': ping\n\n');
    }
  }, 4000);

  // Abort Ollama stream if client disconnects
  res.on('close', () => {
    clearTimeout(timer);
    clearInterval(heartbeat);
    controller.abort();
  });

  try {
    const ollamaRes = await fetch(`${baseUrl}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model,
        messages,
        stream: true,
        keep_alive: '30m',
        options: {
          temperature: 0.2,
          top_p: 0.9,
          num_ctx: 4096,
          num_predict: 300
        }
      }),
      signal: controller.signal
    });

    clearTimeout(timer);
    clearInterval(heartbeat);

    if (!ollamaRes.ok || !ollamaRes.body) {
      const errText = await ollamaRes.text().catch(() => '');
      res.write(
        `data: ${JSON.stringify({
          error: true,
          message: `Ollama error (${ollamaRes.status}): ${errText || ollamaRes.statusText}`
        })}\n\n`
      );
      res.end();
      return;
    }

    const reader = ollamaRes.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let fullReply = '';

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;

      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() || '';

      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        try {
          const parsed = JSON.parse(trimmed);
          const token = parsed?.message?.content;
          if (typeof token === 'string' && token.length > 0) {
            fullReply += token;
            res.write(`data: ${JSON.stringify({ token })}\n\n`);
          }
          if (parsed?.done) {
            res.write(
              `data: ${JSON.stringify({
                done: true,
                reply: fullReply.trim(),
                model,
                fetchedAtIso: snapshot.fetchedAtIso,
                dataSources: snapshot.dataSources,
                sensorFreshness: snapshot.sensors.freshness
              })}\n\n`
            );
          }
        } catch {
          // Ignore partial NDJSON line
        }
      }
    }

    if (!res.writableEnded) {
      res.end();
    }
  } catch (err: any) {
    clearTimeout(timer);
    clearInterval(heartbeat);
    if (!res.writableEnded) {
      res.write(
        `data: ${JSON.stringify({
          error: true,
          message:
            err.name === 'AbortError'
              ? 'Local Ollama stream timed out.'
              : `Cannot connect to local Ollama at ${baseUrl}: ${err.message}`
        })}\n\n`
      );
      res.end();
    }
  }
}
