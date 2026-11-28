// server/elevenLabsService.ts
// ElevenLabs Voice AI Integration Service for LEO Assistant
// Provides streaming TTS, caching, voice discovery, and fallback resilience.

import crypto from 'crypto';
import type { Response } from 'express';

export interface ElevenLabsVoiceSettings {
  stability: number;
  similarity_boost: number;
  style?: number;
  use_speaker_boost?: boolean;
}

export interface ElevenLabsVoiceInfo {
  voice_id: string;
  name: string;
  category?: string;
  labels?: Record<string, string>;
  description?: string;
  preview_url?: string;
}

export interface CachedAudioEntry {
  buffer: Buffer;
  contentType: string;
  createdAt: number;
}

export class ElevenLabsService {
  private static readonly BASE_URL = 'https://api.elevenlabs.io';
  // Default Voice: "Eric - Smooth, Trustworthy" (Natural, conversational, clear & calm for emergency shelters)
  public static readonly DEFAULT_VOICE_ID = 'cjVigY5qzO86Huf0OWal';
  // Preferred Model: Turbo v2.5 for lowest latency & high conversational clarity
  public static readonly DEFAULT_MODEL_ID = 'eleven_turbo_v2_5';

  // In-memory audio cache for frequent announcements (e.g. entrance alerts, evacuation warnings)
  private cache: Map<string, CachedAudioEntry> = new Map();
  private inFlightStreams: Map<string, Promise<Buffer | null>> = new Map();
  private readonly MAX_CACHE_SIZE = 50;
  private readonly CACHE_TTL_MS = 1000 * 60 * 30; // 30 minutes

  private getApiKey(): string {
    return (process.env.ELEVENLABS_API_KEY || '').trim();
  }

  public getVoiceId(): string {
    return (process.env.ELEVENLABS_VOICE_ID || ElevenLabsService.DEFAULT_VOICE_ID).trim();
  }

  /**
   * Validates whether a secret API key is configured.
   * Note: ElevenLabs secret keys start with 'sk_'. Key IDs (64-char hex) are rejected by ElevenLabs API.
   */
  public isConfigured(): boolean {
    const key = this.getApiKey();
    return Boolean(key && key.length > 10);
  }

  public validateKeyFormat(): { valid: boolean; reason?: string } {
    const key = this.getApiKey();
    if (!key) {
      return { valid: false, reason: 'ELEVENLABS_API_KEY is not set in backend .env' };
    }
    if (!key.startsWith('sk_') && /^[a-f0-9]{64}$/i.test(key)) {
      return {
        valid: false,
        reason: "API key ID provided instead of Secret API Key. ElevenLabs secret keys start with 'sk_'."
      };
    }
    return { valid: true };
  }

  /**
   * Generates a stable cache key for audio clips based on voiceId, model, and sanitized text.
   */
  private getCacheKey(text: string, voiceId: string, modelId: string): string {
    const hash = crypto.createHash('md5').update(`${voiceId}:${modelId}:${text}`).digest('hex');
    return hash;
  }

  /**
   * Sanitize text by removing markdown headers, bolding, links, and code blocks for clean vocalization.
   */
  public cleanTextForSpeech(rawText: string): string {
    if (!rawText) return '';
    return rawText
      .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1') // [link text](url) -> link text
      .replace(/```[\s\S]*?```/g, '')          // multiline fenced code blocks
      .replace(/`([^`]+)`/g, '$1')             // inline code -> keep inner text
      .replace(/[#*_~>]/g, '')                 // markdown symbols
      .replace(/https?:\/\/\S+/g, '')          // bare urls
      .replace(/\s+/g, ' ')                    // normalize whitespace
      .trim();
  }

  /**
   * Queries ElevenLabs User Subscription & Usage
   */
  public async getAccountDetails(): Promise<{ ok: boolean; data?: any; error?: string }> {
    const key = this.getApiKey();
    if (!key) {
      return { ok: false, error: 'NO_API_KEY' };
    }

    try {
      const res = await fetch(`${ElevenLabsService.BASE_URL}/v1/user`, {
        method: 'GET',
        headers: {
          'xi-api-key': key
        }
      });

      if (!res.ok) {
        const errJson = await res.json().catch(() => ({}));
        return {
          ok: false,
          error: errJson.detail?.message || `HTTP ${res.status} ${res.statusText}`
        };
      }

      const data = await res.json();
      return { ok: true, data };
    } catch (err: any) {
      return { ok: false, error: err.message || 'Network request failed' };
    }
  }

  /**
   * Retrieves available voices from user's account
   */
  public async getVoices(): Promise<{ ok: boolean; voices?: ElevenLabsVoiceInfo[]; error?: string }> {
    const key = this.getApiKey();
    if (!key) {
      return { ok: false, error: 'NO_API_KEY' };
    }

    try {
      const res = await fetch(`${ElevenLabsService.BASE_URL}/v1/voices`, {
        method: 'GET',
        headers: { 'xi-api-key': key }
      });

      if (!res.ok) {
        const errJson = await res.json().catch(() => ({}));
        return { ok: false, error: errJson.detail?.message || `HTTP ${res.status}` };
      }

      const data = await res.json();
      return { ok: true, voices: data.voices || [] };
    } catch (err: any) {
      return { ok: false, error: err.message };
    }
  }

  /**
   * Synthesizes speech and streams audio directly to the Express HTTP Response.
   * Leverages optimize_streaming_latency=3 for sub-300ms initial audio playback.
   */
  public async streamSpeechToResponse(
    text: string,
    res: Response,
    options?: {
      voiceId?: string;
      modelId?: string;
      voiceSettings?: ElevenLabsVoiceSettings;
    }
  ): Promise<void> {
    const key = this.getApiKey();
    if (!key) {
      res.status(401).json({
        ok: false,
        error: 'NO_API_KEY',
        message: 'ElevenLabs API key is not configured on server'
      });
      return;
    }

    const clean = this.cleanTextForSpeech(text);
    if (!clean) {
      res.status(400).json({ ok: false, error: 'EMPTY_TEXT', message: 'No pronounceable text provided' });
      return;
    }

    const voiceId = options?.voiceId || this.getVoiceId();
    const modelId = options?.modelId || ElevenLabsService.DEFAULT_MODEL_ID;
    const cacheKey = this.getCacheKey(clean, voiceId, modelId);

    // 1. Check in-memory audio cache
    const cached = this.cache.get(cacheKey);
    if (cached && Date.now() - cached.createdAt < this.CACHE_TTL_MS) {
      res.setHeader('Content-Type', cached.contentType);
      res.setHeader('Content-Length', cached.buffer.length);
      res.setHeader('X-Leo-Voice-Cache', 'HIT');
      res.setHeader('X-Leo-Voice-Id', voiceId);
      res.send(cached.buffer);
      return;
    }

    // 1b. If an identical TTS request is already in flight, await it instead of hitting ElevenLabs concurrency limits
    const existingInFlight = this.inFlightStreams.get(cacheKey);
    if (existingInFlight) {
      const sharedBuffer = await existingInFlight;
      if (sharedBuffer) {
        res.setHeader('Content-Type', 'audio/mpeg');
        res.setHeader('Content-Length', sharedBuffer.length);
        res.setHeader('X-Leo-Voice-Cache', 'COALESCED');
        res.setHeader('X-Leo-Voice-Id', voiceId);
        res.send(sharedBuffer);
        return;
      }
    }

    let resolveInFlight: ((buf: Buffer | null) => void) | null = null;
    const inFlightPromise = new Promise<Buffer | null>((resolve) => {
      resolveInFlight = resolve;
    });
    this.inFlightStreams.set(cacheKey, inFlightPromise);

    // 2. Stream from ElevenLabs API
    const settings: ElevenLabsVoiceSettings = options?.voiceSettings || {
      stability: 0.5,
      similarity_boost: 0.8,
      style: 0.0,
      use_speaker_boost: true
    };

    const url = `${ElevenLabsService.BASE_URL}/v1/text-to-speech/${voiceId}/stream?optimize_streaming_latency=3&output_format=mp3_44100_128`;

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 12000); // 12s timeout

    try {
      const response = await fetch(url, {
        method: 'POST',
        headers: {
          'xi-api-key': key,
          'Content-Type': 'application/json',
          'Accept': 'audio/mpeg'
        },
        body: JSON.stringify({
          text: clean,
          model_id: modelId,
          voice_settings: settings
        }),
        signal: controller.signal
      });

      clearTimeout(timeout);

      if (!response.ok) {
        const errorJson = await response.json().catch(() => ({}));
        const message = errorJson.detail?.message || `ElevenLabs HTTP ${response.status}`;
        console.warn('[ElevenLabs Stream Error]', response.status, message);
        resolveInFlight?.(null);
        this.inFlightStreams.delete(cacheKey);
        res.status(response.status).json({
          ok: false,
          error: 'ELEVENLABS_API_ERROR',
          status: response.status,
          message
        });
        return;
      }

      if (!response.body) {
        resolveInFlight?.(null);
        this.inFlightStreams.delete(cacheKey);
        res.status(500).json({ ok: false, error: 'NO_RESPONSE_BODY', message: 'Empty stream from ElevenLabs' });
        return;
      }

      // Set headers for audio streaming
      res.setHeader('Content-Type', 'audio/mpeg');
      res.setHeader('Transfer-Encoding', 'chunked');
      res.setHeader('X-Leo-Voice-Cache', 'MISS');
      res.setHeader('X-Leo-Voice-Id', voiceId);

      // Collect chunks to asynchronously cache for future replay if under 1MB
      const collectedChunks: Buffer[] = [];
      let totalBytes = 0;

      const reader = response.body.getReader();
      let doneReading = false;

      while (!doneReading) {
        const { done, value } = await reader.read();
        if (done) {
          doneReading = true;
          break;
        }
        if (value) {
          const chunk = Buffer.from(value);
          if (!res.writableEnded) {
            res.write(chunk);
          }
          if (totalBytes < 1024 * 1024) {
            collectedChunks.push(chunk);
            totalBytes += chunk.length;
          }
        }
      }

      res.end();

      // Store in LRU cache and resolve any coalesced callers
      let fullBuffer: Buffer | null = null;
      if (collectedChunks.length > 0 && totalBytes <= 1024 * 1024) {
        fullBuffer = Buffer.concat(collectedChunks);
        this.addToCache(cacheKey, fullBuffer, 'audio/mpeg');
      }
      resolveInFlight?.(fullBuffer);
      this.inFlightStreams.delete(cacheKey);
    } catch (err: any) {
      clearTimeout(timeout);
      resolveInFlight?.(null);
      this.inFlightStreams.delete(cacheKey);
      console.error('[ElevenLabs Exception]', err.message);
      if (!res.headersSent) {
        res.status(500).json({
          ok: false,
          error: 'STREAM_FAILED',
          message: err.message || 'Failed to stream audio from ElevenLabs'
        });
      } else {
        res.end();
      }
    }
  }

  /**
   * Synthesizes speech and returns a complete audio buffer (suitable for caching or non-streaming requests).
   */
  public async generateSpeechBuffer(
    text: string,
    voiceIdOverride?: string
  ): Promise<{ ok: boolean; buffer?: Buffer; contentType?: string; error?: string }> {
    const key = this.getApiKey();
    if (!key) {
      return { ok: false, error: 'NO_API_KEY' };
    }

    const clean = this.cleanTextForSpeech(text);
    if (!clean) {
      return { ok: false, error: 'EMPTY_TEXT' };
    }

    const voiceId = voiceIdOverride || this.getVoiceId();
    const modelId = ElevenLabsService.DEFAULT_MODEL_ID;
    const cacheKey = this.getCacheKey(clean, voiceId, modelId);

    const cached = this.cache.get(cacheKey);
    if (cached && Date.now() - cached.createdAt < this.CACHE_TTL_MS) {
      return { ok: true, buffer: cached.buffer, contentType: cached.contentType };
    }

    try {
      const url = `${ElevenLabsService.BASE_URL}/v1/text-to-speech/${voiceId}?output_format=mp3_44100_128`;
      const res = await fetch(url, {
        method: 'POST',
        headers: {
          'xi-api-key': key,
          'Content-Type': 'application/json',
          'Accept': 'audio/mpeg'
        },
        body: JSON.stringify({
          text: clean,
          model_id: modelId,
          voice_settings: {
            stability: 0.5,
            similarity_boost: 0.8,
            style: 0.0,
            use_speaker_boost: true
          }
        })
      });

      if (!res.ok) {
        const errJson = await res.json().catch(() => ({}));
        return { ok: false, error: errJson.detail?.message || `HTTP ${res.status}` };
      }

      const arrayBuf = await res.arrayBuffer();
      const buffer = Buffer.from(arrayBuf);
      this.addToCache(cacheKey, buffer, 'audio/mpeg');
      return { ok: true, buffer, contentType: 'audio/mpeg' };
    } catch (err: any) {
      return { ok: false, error: err.message };
    }
  }

  private addToCache(key: string, buffer: Buffer, contentType: string) {
    if (this.cache.size >= this.MAX_CACHE_SIZE) {
      // Evict oldest entry
      const oldestKey = this.cache.keys().next().value;
      if (oldestKey) this.cache.delete(oldestKey);
    }
    this.cache.set(key, { buffer, contentType, createdAt: Date.now() });
  }

  public clearCache() {
    this.cache.clear();
  }
}

export const elevenLabsService = new ElevenLabsService();
