// server/leoQueryRouter.ts
// Intelligent Query Router & Live Grounded Response Synthesizer for LEO
// Uses local Ollama (qwen2.5:3b) + live read-only Firebase/Supabase data + Weather API + SerpAPI.

import type { Response } from 'express';
import { getWeatherData } from './weatherService';
import { performWebSearch } from './serpApiService';
import { getLiveSafehubSnapshot, type SupplementalContext, type LiveSafehubSnapshot } from './safehubDataService';
import { generateOllamaResponse, streamOllamaResponse, getOllamaConfig } from './ollamaService';

export interface RouteResponse {
  query: string;
  route: 'ollama_safehub' | 'sensor_telemetry' | 'weather' | 'web_search' | 'general_conversation' | 'emergency';
  reply: string;
  model?: string;
  sourceData?: any;
  dataSources?: LiveSafehubSnapshot['dataSources'];
  sensorFreshness?: string;
  ollamaError?: string;
}

export interface ConversationTurn {
  role: 'user' | 'assistant';
  content: string;
}

export class LeoQueryRouter {
  private lastTopic: 'fire' | 'temperature' | 'weather' | 'occupancy' | 'alerts' | 'general' = 'general';

  private isEmergencyDistress(q: string): boolean {
    return (
      q.includes('save me') ||
      q.includes('trapped') ||
      q.includes('drowning') ||
      q.includes('call sos') ||
      q === 'help' ||
      q === 'emergency' ||
      q.startsWith('help ') ||
      q.includes('need urgent help')
    );
  }

  private async gatherSupplementalData(query: string, location: string): Promise<{
    routeHint: RouteResponse['route'];
    weatherSummary?: string;
    webSearchSummary?: string;
    sourceData?: any;
  }> {
    const q = query.trim().toLowerCase();

    // Outdoor weather intent
    const isExplicitOutsideWeather =
      (q.includes('weather') ||
        q.includes('rain') ||
        q.includes('storm') ||
        q.includes('forecast') ||
        q.includes('outside') ||
        q.includes('umbrella') ||
        (this.lastTopic === 'weather' && (q.includes('tomorrow') || q.includes('tonight') || q.includes('next')))) &&
      !q.includes('inside') &&
      !q.includes('shelter');

    if (isExplicitOutsideWeather) {
      this.lastTopic = 'weather';
      const weather = await getWeatherData(location);
      if (weather) {
        const alertNote = weather.severeAlert ? ` Severe alert: ${weather.severeAlert}.` : '';
        const rainChance = weather.rainProbability !== undefined ? `${weather.rainProbability}%` : 'unknown';
        return {
          routeHint: 'weather',
          weatherSummary: `Location: ${weather.locationName} | Temperature: ${weather.temperatureC}°C | Condition: ${weather.condition} | Humidity: ${weather.humidity}% | Rain probability: ${rainChance}.${alertNote} ${weather.forecastSummary || ''}`,
          sourceData: weather
        };
      }
      return {
        routeHint: 'weather',
        weatherSummary: 'External weather service is currently unavailable.'
      };
    }

    // Explicit web search intent
    const isSearchIntent =
      q.startsWith('search') ||
      q.includes('search for') ||
      q.includes('who is') ||
      q.includes('find information') ||
      q.includes('hospital') ||
      q.includes('clinic') ||
      q.includes('doctor') ||
      q.includes('president of') ||
      q.includes('prime minister') ||
      q.includes('earthquake preparedness') ||
      q.includes('latest developments');

    if (isSearchIntent) {
      const cleanedQuery = query
        .replace(/^(leo|hey leo|hi leo|please|can you|search the internet for|search for|search|find)\s*/i, '')
        .trim();
      const searchRes = await performWebSearch(cleanedQuery || query);
      if (searchRes && searchRes.summary) {
        return {
          routeHint: 'web_search',
          webSearchSummary: searchRes.summary,
          sourceData: searchRes
        };
      }
      return {
        routeHint: 'web_search',
        webSearchSummary: `Web search for "${cleanedQuery}" returned no results or is unavailable.`
      };
    }

    return { routeHint: 'ollama_safehub' };
  }

  /**
   * Standard JSON query handler powered by live Firebase/Supabase reads + local Ollama (qwen2.5:3b).
   */
  public async routeAndAnswer(
    query: string,
    history: ConversationTurn[] = [],
    location = 'Bangalore',
    supplementalContext?: SupplementalContext,
    inMemoryShelters: any[] = []
  ): Promise<RouteResponse> {
    const q = query.trim().toLowerCase();

    // 1. Critical Emergency & Distress Detection
    if (this.isEmergencyDistress(q)) {
      return {
        query,
        route: 'emergency',
        reply:
          'Emergency protocol initiated. If you are in immediate danger, please press the red SOS button to transmit your live GPS coordinates, or call national emergency helpline 112 immediately.'
      };
    }

    // 2. Fetch live read-only SAFEHUB database snapshot + optional weather/search context
    const [snapshot, extra] = await Promise.all([
      getLiveSafehubSnapshot(supplementalContext, inMemoryShelters),
      this.gatherSupplementalData(query, location)
    ]);

    // 3. Generate grounded response using local Ollama (qwen2.5:3b)
    const ollamaRes = await generateOllamaResponse(query, history, snapshot, {
      weatherSummary: extra.weatherSummary,
      webSearchSummary: extra.webSearchSummary
    });

    if (ollamaRes.ok && ollamaRes.reply) {
      return {
        query,
        route: extra.routeHint,
        reply: ollamaRes.reply,
        model: getOllamaConfig().model,
        sourceData: extra.sourceData || {
          shelterSummary: snapshot.shelterSummary,
          sensors: snapshot.sensors
        },
        dataSources: snapshot.dataSources,
        sensorFreshness: snapshot.sensors.freshness
      };
    }

    // 4. Explicit fallback if local Ollama is offline/unreachable (never fabricate data)
    if (extra.weatherSummary && extra.routeHint === 'weather') {
      return {
        query,
        route: 'weather',
        reply: extra.weatherSummary,
        sourceData: extra.sourceData,
        ollamaError: ollamaRes.error
      };
    }

    if (extra.webSearchSummary && extra.routeHint === 'web_search') {
      return {
        query,
        route: 'web_search',
        reply: extra.webSearchSummary,
        sourceData: extra.sourceData,
        ollamaError: ollamaRes.error
      };
    }

    const s = snapshot.sensors;
    const factFallback =
      `Local Ollama AI (${getOllamaConfig().model}) is currently unreachable (${ollamaRes.error || 'connection failed'}). ` +
      `Live database snapshot (${snapshot.fetchedAtIso}): ` +
      `${snapshot.shelterSummary.availableShelters} of ${snapshot.shelterSummary.totalShelters} shelters have space ` +
      `(${snapshot.shelterSummary.totalOccupancy}/${snapshot.shelterSummary.totalCapacity} occupied). ` +
      `ESP32 Flame: ${s.flameSensor.detected ? 'DETECTED' : 'SAFE'}, ` +
      `Temperature: ${s.dht11.temperatureC !== null ? `${s.dht11.temperatureC}°C` : 'Unavailable'} (${s.freshness}).`;

    return {
      query,
      route: 'ollama_safehub',
      reply: factFallback,
      dataSources: snapshot.dataSources,
      sensorFreshness: s.freshness,
      ollamaError: ollamaRes.error || 'Ollama unavailable'
    };
  }

  /**
   * Streaming SSE query handler powered by live Firebase/Supabase reads + local Ollama (qwen2.5:3b).
   */
  public async routeAndStream(
    query: string,
    history: ConversationTurn[] = [],
    location = 'Bangalore',
    res: Response,
    supplementalContext?: SupplementalContext,
    inMemoryShelters: any[] = []
  ): Promise<void> {
    const q = query.trim().toLowerCase();

    // Flush SSE headers immediately so browser/Vite proxy never stalls waiting on upstream latency
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    if (typeof (res as any).flushHeaders === 'function') {
      (res as any).flushHeaders();
    }
    res.write(': stream-open\n\n');

    if (this.isEmergencyDistress(q)) {
      const reply =
        'Emergency protocol initiated. If you are in immediate danger, please press the red SOS button to transmit your live GPS coordinates, or call national emergency helpline 112 immediately.';
      res.write(`data: ${JSON.stringify({ token: reply })}\n\n`);
      res.write(`data: ${JSON.stringify({ done: true, reply, route: 'emergency' })}\n\n`);
      res.end();
      return;
    }

    const [snapshot, extra] = await Promise.all([
      getLiveSafehubSnapshot(supplementalContext, inMemoryShelters),
      this.gatherSupplementalData(query, location)
    ]);

    await streamOllamaResponse(query, history, snapshot, res, {
      weatherSummary: extra.weatherSummary,
      webSearchSummary: extra.webSearchSummary
    });
  }
}

export const leoQueryRouter = new LeoQueryRouter();
