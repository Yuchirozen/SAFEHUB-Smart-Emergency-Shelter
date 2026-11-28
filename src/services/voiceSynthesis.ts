// src/services/voiceSynthesis.ts
// Centralized Global Audio Announcement Manager & Priority Queue for LEO Voice Assistant
// Primary Engine: ElevenLabs Voice AI (Streaming Text-to-Speech via backend proxy - Eric: Smooth, Trustworthy)
// Fallback Engine: Web Speech Synthesis API (only when ElevenLabs fails, never simultaneously)

export type SpeechSynthesisState = 'idle' | 'speaking' | 'paused' | 'error';
export type SpeechPriority = 'normal' | 'gate' | 'emergency' | 'critical' | 'fire';

export interface VoiceSynthesisCallbacks {
  onStart?: () => void;
  onEnd?: () => void;
  onError?: (error: string) => void;
  onStateChange?: (state: SpeechSynthesisState) => void;
}

export interface SpeakOptions {
  priority?: SpeechPriority;
  dedupeKey?: string;
  onStart?: () => void;
  onEnd?: () => void;
  onError?: (error: string) => void;
}

interface QueuedAnnouncement {
  text: string;
  priority: SpeechPriority;
  rank: number;
  options?: SpeakOptions;
}

const PRIORITY_RANK: Record<SpeechPriority, number> = {
  normal: 1,
  gate: 2,
  emergency: 3,
  critical: 3,
  fire: 4
};

const AUDIO_CHANNEL_NAME = 'safehub_global_audio_coordinator';
const CROSS_TAB_DEDUPE_PREFIX = 'safehub_spoken_dedupe_';
const CROSS_TAB_DEDUPE_TTL_MS = 60_000;

export class VoiceSynthesisService {
  private isSpeaking = false;
  private lastSpokenText = '';
  private currentPriority: SpeechPriority = 'normal';
  private callbacks: VoiceSynthesisCallbacks = {};
  private state: SpeechSynthesisState = 'idle';

  // Monotonic generation token to guarantee aborted/superseded requests NEVER fall back or play
  private activeGeneration = 0;

  // Centralized announcement queue & deduplication set
  private queue: QueuedAnnouncement[] = [];
  private processedDedupeKeys: Set<string> = new Set();

  // ElevenLabs Audio Player
  private activeAudio: HTMLAudioElement | null = null;
  private activeAudioResolve: ((ok: boolean) => void) | null = null;
  private activeAbortController: AbortController | null = null;
  private currentObjectUrl: string | null = null;

  // Browser Fallback Voice Selection
  private preferredBrowserVoice: SpeechSynthesisVoice | null = null;

  // Voice engine tracking
  private activeProvider: 'ElevenLabs' | 'BrowserSpeechSynthesis' = 'ElevenLabs';

  // Cross-tab coordinator so multiple open browser tabs NEVER speak simultaneously
  private readonly tabId = `tab_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  private broadcastChannel: BroadcastChannel | null = null;

  constructor() {
    this.initBrowserVoiceSelection();
    this.initCrossTabCoordinator();
  }

  private initCrossTabCoordinator() {
    if (typeof window === 'undefined' || typeof BroadcastChannel === 'undefined') return;
    try {
      this.broadcastChannel = new BroadcastChannel(AUDIO_CHANNEL_NAME);
      this.broadcastChannel.onmessage = (event) => {
        const msg = event.data;
        if (!msg || msg.senderTabId === this.tabId) return;
        if (msg.type === 'PREEMPT_AUDIO') {
          // Another tab legitimately claimed audio output — immediately silence local playback
          this.stopPlaybackOnly();
        }
      };
    } catch {
      this.broadcastChannel = null;
    }
  }

  private broadcastPreempt() {
    try {
      this.broadcastChannel?.postMessage({ type: 'PREEMPT_AUDIO', senderTabId: this.tabId });
    } catch {}
  }

  private tryClaimCrossTabDedupe(dedupeKey: string): boolean {
    if (typeof window === 'undefined' || !window.localStorage) return true;
    try {
      const storageKey = `${CROSS_TAB_DEDUPE_PREFIX}${dedupeKey}`;
      const now = Date.now();
      const existingRaw = window.localStorage.getItem(storageKey);
      if (existingRaw) {
        const existingTs = Number(existingRaw.split(':')[0]);
        if (!Number.isNaN(existingTs) && now - existingTs < CROSS_TAB_DEDUPE_TTL_MS) {
          return false;
        }
      }
      const claimValue = `${now}:${this.tabId}`;
      window.localStorage.setItem(storageKey, claimValue);

      // Opportunistically prune expired dedupe keys so localStorage never grows unbounded
      for (let i = window.localStorage.length - 1; i >= 0; i--) {
        const k = window.localStorage.key(i);
        if (k && k.startsWith(CROSS_TAB_DEDUPE_PREFIX) && k !== storageKey) {
          const val = window.localStorage.getItem(k);
          const ts = val ? Number(val.split(':')[0]) : NaN;
          if (Number.isNaN(ts) || now - ts >= CROSS_TAB_DEDUPE_TTL_MS) {
            window.localStorage.removeItem(k);
          }
        }
      }
      return true;
    } catch {
      return true;
    }
  }

  private initBrowserVoiceSelection() {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;

    const pickBestVoice = () => {
      const voices = window.speechSynthesis.getVoices();
      if (!voices || voices.length === 0) return;

      const priorityNames = [
        'Microsoft Guy Online',
        'Google US English',
        'Daniel',
        'Microsoft Jenny Online',
        'Samantha',
        'en-US',
        'en-GB'
      ];

      for (const name of priorityNames) {
        const found = voices.find(
          (v) => v.name.includes(name) || v.lang === name || v.lang.startsWith(name)
        );
        if (found) {
          this.preferredBrowserVoice = found;
          return;
        }
      }

      const english = voices.find((v) => v.lang.startsWith('en'));
      this.preferredBrowserVoice = english || voices[0];
    };

    pickBestVoice();
    if (window.speechSynthesis.onvoiceschanged !== undefined) {
      window.speechSynthesis.onvoiceschanged = pickBestVoice;
    }
  }

  public isSupported(): boolean {
    return typeof window !== 'undefined';
  }

  public setCallbacks(callbacks: VoiceSynthesisCallbacks) {
    this.callbacks = callbacks;
  }

  public getActiveProvider(): 'ElevenLabs' | 'BrowserSpeechSynthesis' {
    return this.activeProvider;
  }

  public getQueueLength(): number {
    return this.queue.length;
  }

  /**
   * Sanitizes text by stripping markdown, links, symbols and normalizing whitespace.
   */
  public cleanText(text: string): string {
    if (!text) return '';
    return text
      .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1') // [link text](url) -> link text
      .replace(/```[\s\S]*?```/g, '')          // multiline fenced code blocks
      .replace(/`([^`]+)`/g, '$1')             // inline code -> keep inner text
      .replace(/[*_#`~>]/g, '')                 // markdown formatting characters
      .replace(/https?:\/\/\S+/g, '')          // bare URLs
      .replace(/\s+/g, ' ')                    // normalize whitespace
      .trim();
  }

  /**
   * Speaks the given text through the centralized announcement manager.
   * Priority hierarchy:
   *   4: fire (highest - interrupts everything below)
   *   3: emergency / critical (interrupts gate & normal)
   *   2: gate (entrance / exit - queued behind active fire/emergency, never interrupts fire)
   *   1: normal (lowest - ignored during active fire/emergency, queued behind gate)
   */
  public async speak(text: string, options?: SpeakOptions): Promise<void> {
    const priority: SpeechPriority = options?.priority || 'normal';
    const rank = PRIORITY_RANK[priority] ?? 1;

    if (!text || text.trim() === '') {
      return Promise.resolve();
    }

    const cleanText = this.cleanText(text);
    if (!cleanText) return Promise.resolve();

    // Deduplication check for repeated Firebase / sensor events (in-tab + cross-tab)
    if (options?.dedupeKey) {
      if (this.processedDedupeKeys.has(options.dedupeKey)) {
        return Promise.resolve();
      }
      if (!this.tryClaimCrossTabDedupe(options.dedupeKey)) {
        this.processedDedupeKeys.add(options.dedupeKey);
        return Promise.resolve();
      }
      this.processedDedupeKeys.add(options.dedupeKey);
      if (this.processedDedupeKeys.size > 300) {
        const first = this.processedDedupeKeys.values().next().value;
        if (first) this.processedDedupeKeys.delete(first);
      }
    }

    const activeRank = PRIORITY_RANK[this.currentPriority] ?? 1;

    // If something is currently speaking (or fetching TTS):
    if (this.isSpeaking) {
      // Do not queue/repeat the exact same announcement that is already actively playing
      if (this.lastSpokenText === cleanText && rank <= activeRank) {
        return Promise.resolve();
      }

      // Normal Leo speech during active fire/critical emergency is ignored so it never competes
      if (activeRank >= PRIORITY_RANK.emergency && rank === PRIORITY_RANK.normal) {
        console.warn('[LEO Voice] Normal speech ignored: Active emergency alert is speaking.');
        return Promise.resolve();
      }

      // Higher-priority emergency/fire alert interrupts lower-priority speech immediately
      if (rank > activeRank) {
        // Preserve queued IR gate announcements (rank >= 2) so they are NOT lost during a fire alert;
        // only drop normal (rank 1) queued items.
        this.queue = this.queue.filter((item) => item.rank >= PRIORITY_RANK.gate);

        // If an IR gate announcement was actively playing when interrupted by fire/emergency,
        // re-enqueue it so it plays after the emergency announcement finishes.
        if (this.currentPriority === 'gate' && this.lastSpokenText) {
          this.enqueue({
            text: this.lastSpokenText,
            priority: 'gate',
            rank: PRIORITY_RANK.gate
          });
        }

        this.stopPlaybackOnly();
      } else {
        // Same or lower priority while active (e.g. gate during fire, or gate behind gate):
        // Enqueue cleanly so announcements never overlap
        this.enqueue({ text: cleanText, priority, rank, options });
        return Promise.resolve();
      }
    }

    return this.playNow(cleanText, priority, options);
  }

  private enqueue(item: QueuedAnnouncement) {
    // Prevent identical consecutive queued announcements
    const duplicateInQueue = this.queue.some((q) => q.text === item.text && q.priority === item.priority);
    if (duplicateInQueue) return;

    // Insert in priority order (highest rank first, FIFO within same rank)
    const insertIdx = this.queue.findIndex((q) => q.rank < item.rank);
    if (insertIdx === -1) {
      this.queue.push(item);
    } else {
      this.queue.splice(insertIdx, 0, item);
    }
  }

  private async playNow(cleanText: string, priority: SpeechPriority, options?: SpeakOptions): Promise<void> {
    // Synchronously acquire playback lock and advance generation BEFORE any async fetch
    const myGen = ++this.activeGeneration;
    this.isSpeaking = true;
    this.lastSpokenText = cleanText;
    this.currentPriority = priority;
    this.setState('speaking');

    // Ensure any stray browser speechSynthesis or other-tab audio is silenced before starting
    this.cancelBrowserSpeech();
    this.broadcastPreempt();

    try {
      // 1. Primary provider: ElevenLabs TTS via Backend Streaming Proxy (Eric - Smooth, Trustworthy)
      let elevenLabsSuccess = false;
      try {
        elevenLabsSuccess = await this.playElevenLabsStream(cleanText, myGen, options);
      } catch (err: any) {
        console.warn('[LEO Voice] ElevenLabs proxy error, checking fallback:', err.message);
      }

      // CRITICAL: If this playback was aborted/superseded by stop() or a higher-priority alert,
      // NEVER fall back to Browser SpeechSynthesis!
      if (myGen !== this.activeGeneration) {
        return;
      }

      if (elevenLabsSuccess) {
        this.activeProvider = 'ElevenLabs';
        return;
      }

      // 2. Fallback provider: Browser SpeechSynthesis API (only if ElevenLabs failed AND still active generation)
      this.activeProvider = 'BrowserSpeechSynthesis';
      await new Promise<void>((resolveFallback) => {
        this.playBrowserSpeechFallback(cleanText, myGen, options, resolveFallback);
      });
    } finally {
      // Only release lock and drain queue if this generation is still the active one
      if (myGen === this.activeGeneration) {
        this.isSpeaking = false;
        this.currentPriority = 'normal';
        this.setState('idle');
        this.drainNextInQueue();
      }
    }
  }

  private drainNextInQueue() {
    if (this.isSpeaking || this.queue.length === 0) return;
    const next = this.queue.shift()!;
    void this.playNow(next.text, next.priority, next.options);
  }

  /**
   * Plays speech using ElevenLabs audio endpoint
   */
  private async playElevenLabsStream(
    cleanText: string,
    myGen: number,
    options?: SpeakOptions
  ): Promise<boolean> {
    if (typeof window === 'undefined' || typeof Audio === 'undefined') return false;

    const controller = new AbortController();
    this.activeAbortController = controller;
    const timeout = setTimeout(() => {
      controller.abort();
    }, 15000);

    try {
      const res = await fetch('/api/leo/tts/stream', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: cleanText }),
        signal: controller.signal
      });

      clearTimeout(timeout);

      // If superseded while fetching, abort silently without fallback
      if (myGen !== this.activeGeneration) return false;

      if (!res.ok) {
        const errJson = await res.json().catch(() => ({}));
        console.info('[LEO Voice] ElevenLabs unavailable:', errJson.message || res.statusText);
        return false;
      }

      const contentType = res.headers.get('content-type') || '';
      if (!contentType.includes('audio')) {
        return false;
      }

      const blob = await res.blob();
      if (myGen !== this.activeGeneration) return false;
      if (!blob || blob.size === 0) return false;

      if (this.currentObjectUrl) {
        try { URL.revokeObjectURL(this.currentObjectUrl); } catch {}
        this.currentObjectUrl = null;
      }

      const audioUrl = URL.createObjectURL(blob);
      this.currentObjectUrl = audioUrl;

      return new Promise<boolean>((resolveAudio) => {
        if (myGen !== this.activeGeneration) {
          resolveAudio(false);
          return;
        }

        const audio = new Audio();
        this.activeAudio = audio;
        let settled = false;
        const finish = (ok: boolean) => {
          if (settled) return;
          settled = true;
          if (this.activeAudioResolve === finish) {
            this.activeAudioResolve = null;
          }
          resolveAudio(ok);
        };
        this.activeAudioResolve = finish;
        audio.src = audioUrl;

        audio.onplay = () => {
          if (myGen !== this.activeGeneration) {
            try { audio.pause(); } catch {}
            finish(false);
            return;
          }
          this.cancelBrowserSpeech();
          this.isSpeaking = true;
          this.setState('speaking');
          options?.onStart?.();
          this.callbacks.onStart?.();
        };

        audio.onended = () => {
          this.cleanupActiveAudio();
          if (myGen === this.activeGeneration) {
            options?.onEnd?.();
            this.callbacks.onEnd?.();
          }
          finish(true);
        };

        audio.onerror = (e) => {
          this.cleanupActiveAudio();
          if (myGen === this.activeGeneration) {
            console.warn('[LEO Voice] Audio playback error, falling back:', e);
          }
          finish(false);
        };

        const playPromise = audio.play();
        if (playPromise !== undefined) {
          playPromise.catch((playErr) => {
            this.cleanupActiveAudio();
            if (myGen === this.activeGeneration) {
              console.warn('[LEO Voice] Autoplay restricted or playback blocked:', playErr.message);
            }
            finish(false);
          });
        }
      });
    } catch {
      clearTimeout(timeout);
      return false;
    }
  }

  /**
   * Browser SpeechSynthesis Fallback Implementation
   */
  private playBrowserSpeechFallback(
    cleanText: string,
    myGen: number,
    options: SpeakOptions | undefined,
    resolve: () => void
  ) {
    if (myGen !== this.activeGeneration) {
      resolve();
      return;
    }

    if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
      options?.onError?.('Speech synthesis is not supported on this platform.');
      this.callbacks.onError?.('Speech synthesis is not supported on this platform.');
      resolve();
      return;
    }

    try {
      this.cancelBrowserSpeech();

      const utterance = new SpeechSynthesisUtterance(cleanText);
      if (this.preferredBrowserVoice) {
        utterance.voice = this.preferredBrowserVoice;
      }
      utterance.rate = 0.98;
      utterance.pitch = 1.0;
      utterance.volume = 1.0;

      utterance.onstart = () => {
        if (myGen !== this.activeGeneration) {
          this.cancelBrowserSpeech();
          resolve();
          return;
        }
        this.isSpeaking = true;
        this.setState('speaking');
        options?.onStart?.();
        this.callbacks.onStart?.();
      };

      utterance.onend = () => {
        if (myGen === this.activeGeneration) {
          options?.onEnd?.();
          this.callbacks.onEnd?.();
        }
        resolve();
      };

      utterance.onerror = (e) => {
        if (myGen === this.activeGeneration && e.error !== 'interrupted' && e.error !== 'canceled') {
          this.setState('error');
          options?.onError?.(`Speech synthesis error: ${e.error}`);
          this.callbacks.onError?.(`Speech synthesis error: ${e.error}`);
        }
        resolve();
      };

      window.speechSynthesis.speak(utterance);
    } catch (err: any) {
      if (myGen === this.activeGeneration) {
        this.setState('error');
        options?.onError?.(err.message || 'Speech synthesis failed');
        this.callbacks.onError?.(err.message || 'Speech synthesis failed');
      }
      resolve();
    }
  }

  private cancelBrowserSpeech() {
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel();
      } catch {}
    }
  }

  /**
   * Stops currently active audio without clearing pending higher-priority queue items.
   */
  private stopPlaybackOnly() {
    this.activeGeneration++;

    if (this.activeAbortController) {
      this.activeAbortController.abort();
      this.activeAbortController = null;
    }

    if (this.activeAudioResolve) {
      const resolvePending = this.activeAudioResolve;
      this.activeAudioResolve = null;
      resolvePending(false);
    }

    this.cleanupActiveAudio();
    this.cancelBrowserSpeech();

    this.isSpeaking = false;
    this.currentPriority = 'normal';
    this.setState('idle');
  }

  /**
   * Stops all active speech output and clears the announcement queue.
   */
  public stop() {
    this.queue = [];
    this.stopPlaybackOnly();
  }

  private cleanupActiveAudio() {
    if (this.activeAudio) {
      try {
        this.activeAudio.onplay = null;
        this.activeAudio.onended = null;
        this.activeAudio.onerror = null;
        this.activeAudio.pause();
        this.activeAudio.currentTime = 0;
        this.activeAudio.removeAttribute('src');
      } catch {}
      this.activeAudio = null;
    }
    if (this.currentObjectUrl) {
      try {
        URL.revokeObjectURL(this.currentObjectUrl);
      } catch {}
      this.currentObjectUrl = null;
    }
  }

  /**
   * Repeats the most recent answer aloud
   */
  public repeatLast() {
    if (this.lastSpokenText) {
      void this.speak(this.lastSpokenText);
    }
  }

  public getLastSpokenText(): string {
    return this.lastSpokenText;
  }

  public getIsSpeaking(): boolean {
    return this.isSpeaking;
  }

  public getState(): SpeechSynthesisState {
    return this.state;
  }

  private setState(state: SpeechSynthesisState) {
    this.state = state;
    this.callbacks.onStateChange?.(state);
  }
}

const globalRef = globalThis as typeof globalThis & {
  __SAFEHUB_VOICE_SYNTHESIS__?: VoiceSynthesisService;
};

export const voiceSynthesis: VoiceSynthesisService =
  globalRef.__SAFEHUB_VOICE_SYNTHESIS__ ??
  (globalRef.__SAFEHUB_VOICE_SYNTHESIS__ = new VoiceSynthesisService());
