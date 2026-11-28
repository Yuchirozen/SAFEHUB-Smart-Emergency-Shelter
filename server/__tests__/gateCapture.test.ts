import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import express from 'express';
import http from 'http';
import { createEntranceRouter, decodeBase64Image } from '../entranceRoutes';

// Generate a valid >500-byte base64 JPEG data URL for testing
const SAMPLE_VALID_JPEG =
  'data:image/jpeg;base64,' + Buffer.alloc(1024, 0xff).toString('base64');

describe('SAFEHUB Automatic Gate Capture & Telegram Photo Pipeline', () => {
  let server: http.Server;
  let baseUrl: string;
  let currentOccupancy = 10;
  let telegramCalls: Array<{ url: string; body: any }> = [];
  let shouldFailTelegram = false;

  const originalFetch = globalThis.fetch;

  beforeAll(async () => {
    // Mock global fetch for Telegram sendPhoto & Firebase RTDB calls
    globalThis.fetch = vi.fn(async (input: any, init?: any) => {
      const url = typeof input === 'string' ? input : input.url;

      if (url.includes('api.telegram.org')) {
        telegramCalls.push({ url, body: init?.body });
        if (shouldFailTelegram) {
          return {
            ok: false,
            json: async () => ({ ok: false, description: 'Simulated Telegram upload failure' })
          } as any;
        }
        return {
          ok: true,
          json: async () => ({ ok: true, result: { message_id: 9001 } })
        } as any;
      }

      // Mock Firebase RTDB
      return {
        ok: true,
        json: async () => ({ ok: true })
      } as any;
    }) as any;

    const app = express();
    app.use(express.json({ limit: '10mb' }));
    app.use(
      '/api/shelter/entrance',
      createEntranceRouter({
        telegramBotToken: 'test_bot_token',
        telegramChatId: 'test_chat_id',
        adminSecret: 'test_admin_secret',
        rtdbUrl: 'https://mock-rtdb.firebaseio.com',
        getShelterOccupancy: () => currentOccupancy,
        adjustShelterOccupancy: (_shelterId, delta) => {
          currentOccupancy = Math.max(0, currentOccupancy + delta);
          return currentOccupancy;
        },
        setShelterOccupancy: (_shelterId, next) => {
          currentOccupancy = Math.max(0, next);
          return currentOccupancy;
        }
      })
    );

    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        const addr = server.address() as any;
        baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });
  });

  afterAll(async () => {
    globalThis.fetch = originalFetch;
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it('rejects empty or tiny placeholder images before storing or calling Telegram', async () => {
    telegramCalls = [];
    expect(decodeBase64Image('').valid).toBe(false);
    expect(decodeBase64Image('data:image/jpeg;base64,AAAA').valid).toBe(false);

    const resp = await originalFetch(`${baseUrl}/api/shelter/entrance/capture`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        image: 'data:image/jpeg;base64,AAAA',
        eventId: 'invalid_img_1',
        eventType: 'ENTERED'
      })
    });

    expect(resp.status).toBe(400);
    expect(telegramCalls.length).toBe(0);
  });

  it('captures ENTERED (GPIO 33) event, increments occupancy, and sends Telegram photo attachment', async () => {
    telegramCalls = [];
    shouldFailTelegram = false;
    currentOccupancy = 10;

    const resp = await originalFetch(`${baseUrl}/api/shelter/entrance/capture`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        image: SAMPLE_VALID_JPEG,
        eventId: 'arr_test_001',
        deviceId: 'SAFEHUB_ESP32_01',
        shelterId: 'shelter_central_high',
        eventType: 'ENTERED',
        timestamp: Date.now()
      })
    });

    expect(resp.status).toBe(200);
    const data = await resp.json();
    expect(data.success).toBe(true);
    expect(data.eventType).toBe('ENTERED');
    expect(data.pin).toBe(33);
    expect(data.occupancy).toBe(11);
    expect(data.telegramSent).toBe(true);

    expect(telegramCalls.length).toBe(1);
    expect(telegramCalls[0].url).toContain('/sendPhoto');
    const form: FormData = telegramCalls[0].body;
    const caption = String(form.get('caption') || '');
    expect(caption).toContain('SAFEHUB gate notification');
    expect(caption).toContain('ENTERED');
    expect(caption).toContain('shelter_central_high');
    expect(caption).toContain('11');
  });

  it('captures EXITED (GPIO 27) event, decrements occupancy, and sends Telegram photo attachment', async () => {
    telegramCalls = [];
    shouldFailTelegram = false;

    const resp = await originalFetch(`${baseUrl}/api/shelter/entrance/capture`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        image: SAMPLE_VALID_JPEG,
        eventId: 'exit_test_001',
        deviceId: 'SAFEHUB_ESP32_01',
        shelterId: 'shelter_central_high',
        eventType: 'EXITED',
        timestamp: Date.now() + 100
      })
    });

    expect(resp.status).toBe(200);
    const data = await resp.json();
    expect(data.success).toBe(true);
    expect(data.eventType).toBe('EXITED');
    expect(data.pin).toBe(27);
    expect(data.occupancy).toBe(10);
    expect(data.telegramSent).toBe(true);

    expect(telegramCalls.length).toBe(1);
    expect(telegramCalls[0].url).toContain('/sendPhoto');
    const caption = String((telegramCalls[0].body as FormData).get('caption') || '');
    expect(caption).toContain('EXITED');
  });

  it('prevents duplicate event processing and duplicate Telegram notifications', async () => {
    telegramCalls = [];
    const resp = await originalFetch(`${baseUrl}/api/shelter/entrance/capture`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        image: SAMPLE_VALID_JPEG,
        eventId: 'arr_test_001',
        eventType: 'ENTERED'
      })
    });

    expect(resp.status).toBe(200);
    const data = await resp.json();
    expect(data.duplicate).toBe(true);
    expect(telegramCalls.length).toBe(0);
  });

  it('never falls back to text-only Telegram sendMessage if sendPhoto fails', async () => {
    telegramCalls = [];
    shouldFailTelegram = true;

    const resp = await originalFetch(`${baseUrl}/api/shelter/entrance/capture`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        image: SAMPLE_VALID_JPEG,
        eventId: 'arr_fail_tg_001',
        eventType: 'ENTERED',
        timestamp: Date.now() + 200
      })
    });

    expect(resp.status).toBe(200);
    const data = await resp.json();
    expect(data.telegramSent).toBe(false);
    // Retried sendPhoto once (2 calls), zero sendMessage calls
    expect(telegramCalls.length).toBe(2);
    expect(telegramCalls.every((c) => c.url.includes('/sendPhoto'))).toBe(true);
    shouldFailTelegram = false;
  });

  it('restricts stored gate photographs to authorized administrators and supports deletion', async () => {
    const unauth = await originalFetch(`${baseUrl}/api/shelter/entrance/events`);
    expect(unauth.status).toBe(403);

    const authResp = await originalFetch(`${baseUrl}/api/shelter/entrance/events`, {
      headers: { 'X-Admin-Key': 'test_admin_secret' }
    });
    expect(authResp.status).toBe(200);
    const listData = await authResp.json();
    expect(listData.events.length).toBeGreaterThanOrEqual(2);
    // Newest first
    expect(listData.events[0].timestamp).toBeGreaterThanOrEqual(listData.events[1].timestamp);

    const delResp = await originalFetch(`${baseUrl}/api/shelter/entrance/events/arr_test_001`, {
      method: 'DELETE',
      headers: { 'X-Admin-Key': 'test_admin_secret' }
    });
    expect(delResp.status).toBe(200);
  });
});
