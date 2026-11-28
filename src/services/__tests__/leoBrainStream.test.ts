import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

vi.mock('../supabase', () => ({ supabase: null }));
vi.mock('../firebase', () => ({ rtdb: null }));
vi.mock('../fireAlertService', () => ({
  fireAlertService: { getActiveIncident: () => null }
}));
vi.mock('../deviceLocation', () => ({
  getDeviceLocation: async () => ({
    shelterId: 'shelter_blr_01',
    shelterName: 'Kanteerava Indoor Stadium Relief Centre',
    address: 'Kasturba Road, Bengaluru'
  })
}));

import { LeoBrainService } from '../leoBrain';

function createSseStream(events: unknown[]): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  return new ReadableStream({
    start(controller) {
      for (const evt of events) {
        controller.enqueue(encoder.encode(`data: ${JSON.stringify(evt)}\n\n`));
      }
      controller.close();
    }
  });
}

describe('LeoBrainService SSE Streaming Parser', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('parses untyped backend token and done events progressively without triggering duplicate fallback inference', async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(
      new Response(
        createSseStream([
          { token: 'Temperature ' },
          { token: 'is 25.8 °C.' },
          {
            done: true,
            reply: 'Temperature is 25.8 °C.',
            model: 'qwen2.5:3b',
            sensorFreshness: 'ESTIMATED_CLOCK',
            dataSources: { firebaseRtdb: 'ok', supabase: 'ok', firestore: 'unprovisioned' }
          }
        ]),
        { status: 200, headers: { 'Content-Type': 'text/event-stream' } }
      )
    );
    vi.stubGlobal('fetch', fetchMock);

    const brain = new LeoBrainService();
    const partials: string[] = [];
    let metaReceived: any = null;

    const reply = await brain.generateAnswerStreamed('What is the temperature?', [], [], {
      onToken: (partial) => partials.push(partial),
      onMeta: (meta) => {
        metaReceived = meta;
      }
    });

    expect(reply).toBe('Temperature is 25.8 °C.');
    expect(partials).toEqual(['Temperature ', 'Temperature is 25.8 °C.']);
    expect(metaReceived).toEqual({
      model: 'qwen2.5:3b',
      sensorFreshness: 'ESTIMATED_CLOCK',
      dataSources: { firebaseRtdb: 'ok', supabase: 'ok', firestore: 'unprovisioned' }
    });
    // Must call ONLY /api/leo/query/stream — never a duplicate /api/leo/query call
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toBe('/api/leo/query/stream');
  });

  it('falls back cleanly when stream fails before producing any tokens', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(createSseStream([{ error: true, message: 'Ollama stream timed out.' }]), {
          status: 200,
          headers: { 'Content-Type': 'text/event-stream' }
        })
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            ok: true,
            reply: 'Fallback grounded reply.'
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      );
    vi.stubGlobal('fetch', fetchMock);

    const brain = new LeoBrainService();
    const reply = await brain.generateAnswerStreamed('How many shelters are available?', [], []);

    expect(reply).toBe('Fallback grounded reply.');
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[0][0]).toBe('/api/leo/query/stream');
    expect(fetchMock.mock.calls[1][0]).toBe('/api/leo/query');
  });

  it('returns already-streamed tokens without duplicate fallback if stream errors mid-response', async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(
      new Response(
        createSseStream([
          { token: 'Partial valid ' },
          { token: 'answer.' },
          { error: true, message: 'Connection dropped' }
        ]),
        { status: 200, headers: { 'Content-Type': 'text/event-stream' } }
      )
    );
    vi.stubGlobal('fetch', fetchMock);

    const brain = new LeoBrainService();
    const reply = await brain.generateAnswerStreamed('Status?', [], []);

    expect(reply).toBe('Partial valid answer.');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
