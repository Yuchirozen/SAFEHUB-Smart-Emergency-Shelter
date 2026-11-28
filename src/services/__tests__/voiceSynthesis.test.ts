import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { VoiceSynthesisService } from '../voiceSynthesis';

describe('VoiceSynthesisService (ElevenLabs + Priority Queue + Deduplication)', () => {
  let service: VoiceSynthesisService;
  let mockUtterances: any[] = [];
  let cancelMock: ReturnType<typeof vi.fn>;
  let speakMock: ReturnType<typeof vi.fn>;
  let audioInstances: any[] = [];

  beforeEach(() => {
    mockUtterances = [];
    audioInstances = [];
    cancelMock = vi.fn();
    speakMock = vi.fn((utterance: any) => {
      mockUtterances.push(utterance);
      // Simulate immediate start
      utterance.onstart?.();
    });

    (globalThis as any).window = {
      speechSynthesis: {
        getVoices: () => [{ name: 'Google US English', lang: 'en-US' }],
        onvoiceschanged: null,
        speak: speakMock,
        cancel: cancelMock
      }
    };

    (globalThis as any).SpeechSynthesisUtterance = class {
      text: string;
      voice: any = null;
      rate = 1;
      pitch = 1;
      volume = 1;
      onstart?: () => void;
      onend?: () => void;
      onerror?: (e: any) => void;
      constructor(text: string) {
        this.text = text;
      }
    };

    (globalThis as any).URL = {
      createObjectURL: vi.fn(() => 'blob:mock-elevenlabs-audio'),
      revokeObjectURL: vi.fn()
    };

    (globalThis as any).Audio = class {
      src = '';
      currentTime = 0;
      onplay?: () => void;
      onended?: () => void;
      onerror?: (e: any) => void;
      pause = vi.fn();
      removeAttribute = vi.fn();
      play = vi.fn(() => {
        audioInstances.push(this);
        this.onplay?.();
        return Promise.resolve();
      });
    };

    service = new VoiceSynthesisService();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('1. Cleans markdown and speaks a normal Leo response via ElevenLabs stream when available', async () => {
    const fakeBlob = new Blob([new Uint8Array([1, 2, 3])], { type: 'audio/mpeg' });
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce({
      ok: true,
      headers: new Headers({ 'content-type': 'audio/mpeg' }),
      blob: async () => fakeBlob
    } as any);

    const speakPromise = service.speak('**Shelter Status:** Temperature is `26°C` and [all sensors](http://localhost) are online.');
    await new Promise((r) => setTimeout(r, 20));

    expect(audioInstances.length).toBe(1);
    expect(service.getActiveProvider()).toBe('ElevenLabs');
    expect(service.getLastSpokenText()).toBe('Shelter Status: Temperature is 26°C and all sensors are online.');

    // Complete playback
    audioInstances[0].onended?.();
    await speakPromise;
    expect(service.getIsSpeaking()).toBe(false);
  });

  it('2. Handles a long response cleanly via ElevenLabs', async () => {
    const longText = 'This is a detailed shelter status report. '.repeat(20).trim();
    const fakeBlob = new Blob([new Uint8Array([1, 2, 3])], { type: 'audio/mpeg' });
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce({
      ok: true,
      headers: new Headers({ 'content-type': 'audio/mpeg' }),
      blob: async () => fakeBlob
    } as any);

    const speakPromise = service.speak(longText);
    await new Promise((r) => setTimeout(r, 20));

    expect(audioInstances.length).toBe(1);
    expect(service.getLastSpokenText()).toBe(longText);
    audioInstances[0].onended?.();
    await speakPromise;
  });

  it('3 & 4. Speaks entrance and exit announcements using ElevenLabs (gate priority)', async () => {
    const fakeBlob = new Blob([new Uint8Array([1, 2, 3])], { type: 'audio/mpeg' });
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue({
      ok: true,
      headers: new Headers({ 'content-type': 'audio/mpeg' }),
      blob: async () => fakeBlob
    } as any);

    // Entrance announcement
    const p1 = service.speak('Someone has entered the base.', {
      priority: 'gate',
      dedupeKey: 'gate_arr_123'
    });
    await new Promise((r) => setTimeout(r, 15));
    audioInstances[0].onended?.();
    await p1;

    // Exit announcement
    const p2 = service.speak('Someone has left the base.', {
      priority: 'gate',
      dedupeKey: 'gate_exit_456'
    });
    await new Promise((r) => setTimeout(r, 15));
    audioInstances[1].onended?.();
    await p2;

    expect(fetchSpy).toHaveBeenCalledTimes(2);
    expect(fetchSpy).toHaveBeenNthCalledWith(1, '/api/leo/tts/stream', expect.anything());
    expect(fetchSpy).toHaveBeenNthCalledWith(2, '/api/leo/tts/stream', expect.anything());
    expect(service.getLastSpokenText()).toBe('Someone has left the base.');
  });

  it('5. Fire announcement deduplication: same fire event twice → only 1 audio instance created', async () => {
    const fakeBlob = new Blob([new Uint8Array([1, 2, 3])], { type: 'audio/mpeg' });
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue({
      ok: true,
      headers: new Headers({ 'content-type': 'audio/mpeg' }),
      blob: async () => fakeBlob
    } as any);

    const fireText = 'Emergency alert! Active flame detected. Please evacuate immediately!';

    // First call: should play
    const p1 = service.speak(fireText, { priority: 'fire', dedupeKey: 'fire_INC_1' });
    await new Promise((r) => setTimeout(r, 20));

    // Second call with same dedupeKey: should be silently dropped
    const p2 = service.speak(fireText, { priority: 'fire', dedupeKey: 'fire_INC_1' });
    await p2;

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(audioInstances.length).toBe(1);

    // Complete the first
    audioInstances[0].onended?.();
    await p1;
    expect(service.getIsSpeaking()).toBe(false);
  });

  it('6 & 7. Flame emergency interrupts active normal speech and blocks lower-priority speech', async () => {
    const fakeBlob = new Blob([new Uint8Array([1, 2, 3])], { type: 'audio/mpeg' });
    vi.spyOn(globalThis, 'fetch').mockResolvedValue({
      ok: true,
      headers: new Headers({ 'content-type': 'audio/mpeg' }),
      blob: async () => fakeBlob
    } as any);

    // Start normal speech (do not end it yet)
    service.speak('Here is today weather forecast for Bangalore.');
    await new Promise((r) => setTimeout(r, 15));
    expect(audioInstances.length).toBe(1);
    const normalAudio = audioInstances[0];
    expect(service.getIsSpeaking()).toBe(true);

    // Trigger flame emergency alert -> must interrupt normal speech immediately
    const emergencyPromise = service.speak(
      'Emergency alert! Active flame detected in Shelter. Please evacuate immediately!',
      { priority: 'fire' }
    );
    await new Promise((r) => setTimeout(r, 15));

    expect(normalAudio.pause).toHaveBeenCalled();
    expect(audioInstances.length).toBe(2);

    // Attempt normal speech while emergency is speaking -> must be ignored
    await service.speak('Normal follow up message', { priority: 'normal' });
    expect(audioInstances.length).toBe(2);

    // Finish emergency alert
    audioInstances[1].onended?.();
    await emergencyPromise;
    expect(service.getIsSpeaking()).toBe(false);
  });

  it('8. Gate announcement blocked by active fire (queued, NOT played immediately during fire)', async () => {
    const fakeBlob = new Blob([new Uint8Array([1, 2, 3])], { type: 'audio/mpeg' });
    vi.spyOn(globalThis, 'fetch').mockResolvedValue({
      ok: true,
      headers: new Headers({ 'content-type': 'audio/mpeg' }),
      blob: async () => fakeBlob
    } as any);

    // Start fire announcement (don't finish it)
    const fireSpeakPromise = service.speak(
      'Emergency alert! Fire detected. Evacuate now!',
      { priority: 'fire', dedupeKey: 'fire_INC_2' }
    );
    await new Promise((r) => setTimeout(r, 15));
    expect(audioInstances.length).toBe(1);

    // Gate announcement arrives while fire is playing -> must be queued, NOT start a 2nd audio
    service.speak('Someone has entered the base.', {
      priority: 'gate',
      dedupeKey: 'gate_arr_789'
    });
    await new Promise((r) => setTimeout(r, 15));
    expect(audioInstances.length).toBe(1); // Still only 1 (fire is still playing)
    expect(service.getQueueLength()).toBe(1); // Gate is queued

    // Fire announcement ends
    audioInstances[0].onended?.();
    await fireSpeakPromise;

    // After fire ends, gate should drain from queue and play
    await new Promise((r) => setTimeout(r, 20));
    expect(audioInstances.length).toBe(2);
    audioInstances[1].onended?.();
    await new Promise((r) => setTimeout(r, 10));
    expect(service.getIsSpeaking()).toBe(false);
  });

  it('9. Generation token: superseded ElevenLabs fetch does NOT trigger browser speech fallback', async () => {
    // Slow ElevenLabs response (will be superseded)
    let resolveSlowFetch!: (v: any) => void;
    const slowFetchPromise = new Promise<any>((res) => { resolveSlowFetch = res; });

    vi.spyOn(globalThis, 'fetch')
      .mockReturnValueOnce(slowFetchPromise) // First call: slow/stale
      .mockResolvedValueOnce({              // Second call: fast emergency
        ok: true,
        headers: new Headers({ 'content-type': 'audio/mpeg' }),
        blob: async () => new Blob([new Uint8Array([1, 2, 3])], { type: 'audio/mpeg' })
      } as any);

    // Start normal speak (fetches slowly)
    service.speak('Normal weather update.');
    await new Promise((r) => setTimeout(r, 5));

    // Interrupt with fire emergency
    const emergencyPromise = service.speak('Emergency! Fire alert!', { priority: 'fire' });
    await new Promise((r) => setTimeout(r, 5));

    // Now resolve the stale fetch with valid audio
    resolveSlowFetch({
      ok: true,
      headers: new Headers({ 'content-type': 'audio/mpeg' }),
      blob: async () => new Blob([new Uint8Array([1, 2, 3])], { type: 'audio/mpeg' })
    });

    await new Promise((r) => setTimeout(r, 30));

    // Emergency audio should be playing; stale fetch must NOT trigger browser speech
    expect(speakMock).toHaveBeenCalledTimes(0); // browser speech must NOT have fired
    expect(audioInstances.length).toBeGreaterThanOrEqual(1);

    // End emergency audio
    if (audioInstances.length > 0) {
      audioInstances[audioInstances.length - 1].onended?.();
    }
    await emergencyPromise;
  });

  it('10. Falls back seamlessly to browser SpeechSynthesis when ElevenLabs returns error', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce({
      ok: false,
      status: 400,
      statusText: 'Bad Request',
      json: async () => ({ ok: false, error: 'INVALID_API_KEY_FORMAT', message: 'Key ID used instead of sk_' })
    } as any);

    const fallbackPromise = service.speak('Emergency fallback test message.');
    await new Promise((r) => setTimeout(r, 20));

    expect(speakMock).toHaveBeenCalledTimes(1);
    expect(mockUtterances[0].text).toBe('Emergency fallback test message.');
    expect(service.getActiveProvider()).toBe('BrowserSpeechSynthesis');

    mockUtterances[0].onend?.();
    await fallbackPromise;
    expect(service.getIsSpeaking()).toBe(false);
  });

  it('11. Normal Leo response resumes after fire announcement ends', async () => {
    const fakeBlob = new Blob([new Uint8Array([1, 2, 3])], { type: 'audio/mpeg' });
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue({
      ok: true,
      headers: new Headers({ 'content-type': 'audio/mpeg' }),
      blob: async () => fakeBlob
    } as any);

    // Fire alert
    const fireProm = service.speak('Fire detected, evacuate now!', {
      priority: 'fire',
      dedupeKey: 'fire_INC_3'
    });
    await new Promise((r) => setTimeout(r, 15));
    expect(audioInstances.length).toBe(1);
    audioInstances[0].onended?.();
    await fireProm;

    // Now normal Leo response should speak freely
    const normalProm = service.speak('All clear, temperature is back to normal.');
    await new Promise((r) => setTimeout(r, 15));
    expect(audioInstances.length).toBe(2);
    audioInstances[1].onended?.();
    await normalProm;

    expect(fetchSpy).toHaveBeenCalledTimes(2);
    expect(service.getIsSpeaking()).toBe(false);
  });

  it('12. dedupeKey eviction: accepts new call after rolling eviction of old keys', async () => {
    const fakeBlob = new Blob([new Uint8Array([1, 2, 3])], { type: 'audio/mpeg' });
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue({
      ok: true,
      headers: new Headers({ 'content-type': 'audio/mpeg' }),
      blob: async () => fakeBlob
    } as any);

    // Override Audio to auto-complete playback on microtask for this bulk eviction test
    const OrigAudio = (globalThis as any).Audio;
    (globalThis as any).Audio = class extends OrigAudio {
      play = vi.fn(() => {
        audioInstances.push(this);
        this.onplay?.();
        queueMicrotask(() => this.onended?.());
        return Promise.resolve();
      });
    };

    // Fill more than 300 unique dedupe keys so rolling eviction kicks in
    for (let i = 0; i < 310; i++) {
      await service.speak(`Test message ${i}`, { dedupeKey: `key_${i}` });
    }

    const callsBeforeRepeat = fetchSpy.mock.calls.length;
    expect(callsBeforeRepeat).toBe(310);

    // 'key_0' should have been evicted; a new speak with 'key_0' should proceed
    await service.speak('Re-announced message.', { dedupeKey: 'key_0' });
    expect(fetchSpy.mock.calls.length).toBe(311);
  });

  it('13. Does not queue/repeat identical text while that exact text is already speaking', async () => {
    const fakeBlob = new Blob([new Uint8Array([1, 2, 3])], { type: 'audio/mpeg' });
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue({
      ok: true,
      headers: new Headers({ 'content-type': 'audio/mpeg' }),
      blob: async () => fakeBlob
    } as any);

    const p1 = service.speak('Someone has entered the base.', { priority: 'gate' });
    await new Promise((r) => setTimeout(r, 15));
    expect(audioInstances.length).toBe(1);

    // Same text arrives again without dedupeKey while first is still playing -> must NOT queue
    await service.speak('Someone has entered the base.', { priority: 'gate' });
    expect(service.getQueueLength()).toBe(0);
    expect(fetchSpy).toHaveBeenCalledTimes(1);

    audioInstances[0].onended?.();
    await p1;
  });

  it('14. Cross-tab localStorage claim prevents a second tab instance from speaking the same dedupeKey', async () => {
    const store = new Map<string, string>();
    (globalThis as any).window.localStorage = {
      getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
      setItem: (k: string, v: string) => store.set(k, v),
      removeItem: (k: string) => store.delete(k)
    };

    const fakeBlob = new Blob([new Uint8Array([1, 2, 3])], { type: 'audio/mpeg' });
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue({
      ok: true,
      headers: new Headers({ 'content-type': 'audio/mpeg' }),
      blob: async () => fakeBlob
    } as any);

    const tab1 = new VoiceSynthesisService();
    const tab2 = new VoiceSynthesisService();

    const p1 = tab1.speak('Someone has entered the base.', {
      priority: 'gate',
      dedupeKey: 'gate_arr_shared_1'
    });
    const p2 = tab2.speak('Someone has entered the base.', {
      priority: 'gate',
      dedupeKey: 'gate_arr_shared_1'
    });

    await new Promise((r) => setTimeout(r, 20));
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(audioInstances.length).toBe(1);

    audioInstances[0].onended?.();
    await Promise.all([p1, p2]);
  });

  it('15. IR gate announcement interrupted by fire alert is re-queued and NOT lost', async () => {
    const fakeBlob = new Blob([new Uint8Array([1, 2, 3])], { type: 'audio/mpeg' });
    vi.spyOn(globalThis, 'fetch').mockResolvedValue({
      ok: true,
      headers: new Headers({ 'content-type': 'audio/mpeg' }),
      blob: async () => fakeBlob
    } as any);

    // Start IR gate announcement
    service.speak('Someone has entered the base.', {
      priority: 'gate',
      dedupeKey: 'gate_arr_interrupt_1'
    });
    await new Promise((r) => setTimeout(r, 15));
    expect(audioInstances.length).toBe(1);

    // Fire alert interrupts IR announcement
    const firePromise = service.speak('Emergency alert! Fire detected!', {
      priority: 'fire',
      dedupeKey: 'fire_interrupt_1'
    });
    await new Promise((r) => setTimeout(r, 15));
    expect(audioInstances.length).toBe(2);
    expect(service.getQueueLength()).toBe(1); // Interrupted IR announcement is preserved in queue

    // Fire alert ends -> queued IR announcement drains and plays
    audioInstances[1].onended?.();
    await firePromise;
    await new Promise((r) => setTimeout(r, 20));
    expect(audioInstances.length).toBe(3);
    expect(service.getLastSpokenText()).toBe('Someone has entered the base.');

    audioInstances[2].onended?.();
    await new Promise((r) => setTimeout(r, 10));
    expect(service.getIsSpeaking()).toBe(false);
  });

  it('16. Expired localStorage cross-tab claim does not permanently block future announcements', async () => {
    const store = new Map<string, string>();
    // Simulate an expired claim (> 60s old) left behind by a crashed tab
    store.set('safehub_spoken_dedupe_gate_reused_1', String(Date.now() - 120_000));
    (globalThis as any).window.localStorage = {
      getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
      setItem: (k: string, v: string) => store.set(k, v),
      removeItem: (k: string) => store.delete(k),
      key: (i: number) => Array.from(store.keys())[i] ?? null,
      get length() { return store.size; }
    };

    const fakeBlob = new Blob([new Uint8Array([1, 2, 3])], { type: 'audio/mpeg' });
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue({
      ok: true,
      headers: new Headers({ 'content-type': 'audio/mpeg' }),
      blob: async () => fakeBlob
    } as any);

    const p = service.speak('Someone has entered the base.', {
      priority: 'gate',
      dedupeKey: 'gate_reused_1'
    });
    await new Promise((r) => setTimeout(r, 20));
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(audioInstances.length).toBe(1);
    audioInstances[0].onended?.();
    await p;
  });
});
