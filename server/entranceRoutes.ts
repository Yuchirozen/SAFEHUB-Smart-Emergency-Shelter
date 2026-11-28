// server/entranceRoutes.ts
// SAFEHUB Shelter Gate Monitoring & Laptop Webcam Capture Engine
// Handles automatic laptop webcam snapshot uploads for ENTERED (GPIO 33) and EXITED (GPIO 27) events,
// occupancy tracking, admin-restricted photo storage with retention/deletion,
// Leo announcements, and reliable Telegram photo dispatches.

import { Router, Request, Response } from 'express';

export interface RegisteredVisitorRecord {
  uid: string;
  name: string;
  role: string;
  badgeId?: string;
  phone?: string;
  registeredAt: number;
}

export type GateEventType = 'ENTERED' | 'EXITED';

export interface EntranceEventRecord {
  eventId: string;
  deviceId: string;
  shelterId: string;
  eventType: GateEventType;
  pin: number;
  occupancy?: number;
  timestamp: number;
  photoBase64: string;
  verified: boolean;
  registeredName?: string;
  statedName?: string;
  status: 'VERIFIED' | 'UNVERIFIED';
  telegramSent: boolean;
  telegramMessageId?: number;
  telegramError?: string;
  simulated?: boolean;
  adminNotes?: string;
}

export interface GateRetentionConfig {
  retentionHours: number;
  maxStoredPhotos: number;
}

// Minimum valid image payload size in bytes (prevents empty/1px/corrupt images)
const MIN_VALID_IMAGE_BYTES = 500;

// In-memory registry of authorized / pre-registered shelter evacuees and staff
const registeredVisitors: RegisteredVisitorRecord[] = [
  {
    uid: 'user_sankalp_01',
    name: 'Sankalp Kumar',
    role: 'Admin / Shelter Coordinator',
    badgeId: 'BADGE_SK_01',
    phone: '+91-9876543210',
    registeredAt: Date.now() - 86400000 * 7
  },
  {
    uid: 'user_priya_02',
    name: 'Priya Sharma',
    role: 'Doctor / Medical Volunteer',
    badgeId: 'BADGE_PS_02',
    phone: '+91-9123456789',
    registeredAt: Date.now() - 86400000 * 5
  },
  {
    uid: 'user_rahul_03',
    name: 'Rahul Varma',
    role: 'Registered Evacuee',
    badgeId: 'BADGE_RV_03',
    phone: '+91-9988776655',
    registeredAt: Date.now() - 86400000 * 2
  }
];

export function decodeBase64Image(dataUrl: string): { buffer: Buffer; mimeType: string; valid: boolean } {
  if (!dataUrl || typeof dataUrl !== 'string') {
    return { buffer: Buffer.alloc(0), mimeType: 'image/jpeg', valid: false };
  }

  const trimmed = dataUrl.trim();
  const matches = trimmed.match(/^data:(image\/(?:jpeg|jpg|png|webp));base64,([A-Za-z0-9+/=]+)$/i);
  if (!matches || matches.length !== 3) {
    return { buffer: Buffer.alloc(0), mimeType: 'image/jpeg', valid: false };
  }

  const mimeType = matches[1].toLowerCase() === 'image/jpg' ? 'image/jpeg' : matches[1].toLowerCase();
  const buffer = Buffer.from(matches[2], 'base64');

  if (buffer.length < MIN_VALID_IMAGE_BYTES) {
    return { buffer, mimeType, valid: false };
  }

  return { buffer, mimeType, valid: true };
}

// Telegram sendPhoto dispatcher with safe retry.
// Strictly uses Telegram's photo attachment API (never sends empty/failed image or text-only fallback).
export async function dispatchTelegramPhotoWithRetry(
  botToken: string,
  chatId: string,
  photoBase64: string,
  caption: string,
  eventId: string,
  dispatchedSet: Set<string>,
  inlineKeyboard?: any
): Promise<{ success: boolean; messageId?: number; duplicate?: boolean; error?: string }> {
  if (!botToken || !chatId) {
    console.warn('[Telegram Dispatch] Bot token or chat ID not set in environment variables');
    return { success: false, error: 'credentials_missing' };
  }

  // Prevent duplicate Telegram notifications for the same event
  if (dispatchedSet.has(eventId)) {
    console.log(`[Telegram Dispatch] Event ${eventId} was already notified. Skipping duplicate.`);
    return { success: true, duplicate: true };
  }

  // Validate image before attempting Telegram sendPhoto
  const decoded = decodeBase64Image(photoBase64);
  if (!decoded.valid) {
    console.warn(`[Telegram Dispatch] Refusing to send empty or invalid image for ${eventId} (${decoded.buffer.length} bytes).`);
    return { success: false, error: 'invalid_or_empty_image' };
  }

  const sendAttempt = async () => {
    const ext = decoded.mimeType.includes('png') ? 'png' : 'jpg';
    const blob = new Blob([decoded.buffer], { type: decoded.mimeType });
    const formData = new FormData();
    formData.append('chat_id', chatId);
    formData.append('photo', blob, `gate_${eventId}.${ext}`);
    formData.append('caption', caption);
    formData.append('parse_mode', 'HTML');

    if (inlineKeyboard) {
      formData.append('reply_markup', JSON.stringify({ inline_keyboard: inlineKeyboard }));
    }

    const response = await fetch(`https://api.telegram.org/bot${botToken}/sendPhoto`, {
      method: 'POST',
      body: formData
    });

    return await response.json();
  };

  try {
    let resJson = await sendAttempt();

    // If initial attempt failed, retry once after 500ms
    if (!resJson || !resJson.ok) {
      console.warn('[Telegram Dispatch] First sendPhoto attempt failed, retrying in 500ms...', resJson?.description);
      await new Promise((r) => setTimeout(r, 500));
      resJson = await sendAttempt();
    }

    if (resJson && resJson.ok) {
      dispatchedSet.add(eventId);
      return { success: true, messageId: resJson.result?.message_id };
    }

    const errDesc = resJson?.description || 'telegram_sendphoto_failed';
    console.error('[Telegram Dispatch] Photo delivery failed after retry:', errDesc);
    return { success: false, error: errDesc };
  } catch (err: any) {
    console.error('[Telegram Dispatch Exception]', err.message);
    return { success: false, error: err.message };
  }
}

export function createEntranceRouter(options: {
  telegramBotToken: string;
  telegramChatId: string;
  adminSecret?: string;
  rtdbUrl: string;
  getShelterOccupancy?: (shelterId: string) => number | undefined;
  adjustShelterOccupancy?: (shelterId: string, delta: number) => number;
  setShelterOccupancy?: (shelterId: string, nextValue: number) => number;
}): Router {
  const router = Router();
  const {
    telegramBotToken,
    telegramChatId,
    adminSecret = process.env.ADMIN_SECRET_KEY || 'safehub_admin_master_secret',
    rtdbUrl,
    getShelterOccupancy,
    adjustShelterOccupancy,
    setShelterOccupancy
  } = options;

  // Per-router state (isolated per router instance for clean testing)
  const entranceEvents: Map<string, EntranceEventRecord> = new Map();
  const dispatchedTelegramEventIds: Set<string> = new Set();

  const retentionConfig: GateRetentionConfig = {
    retentionHours: Math.max(1, Number(process.env.GATE_PHOTO_RETENTION_HOURS || 24)),
    maxStoredPhotos: Math.max(10, Number(process.env.GATE_PHOTO_MAX_COUNT || 100))
  };

  function pruneExpiredEvents(): number {
    const now = Date.now();
    const cutoff = now - retentionConfig.retentionHours * 60 * 60 * 1000;
    let removed = 0;

    for (const [id, ev] of entranceEvents.entries()) {
      if (ev.timestamp < cutoff) {
        entranceEvents.delete(id);
        removed++;
      }
    }

    if (entranceEvents.size > retentionConfig.maxStoredPhotos) {
      const sortedOldest = Array.from(entranceEvents.values()).sort((a, b) => a.timestamp - b.timestamp);
      const excess = entranceEvents.size - retentionConfig.maxStoredPhotos;
      for (let i = 0; i < excess; i++) {
        entranceEvents.delete(sortedOldest[i].eventId);
        removed++;
      }
    }

    return removed;
  }

  function isAuthorizedAdmin(req: Request): boolean {
    const key = req.header('x-admin-key');
    if (key && key === adminSecret) return true;
    const roleHeader = req.header('x-user-role');
    if (roleHeader && roleHeader.toLowerCase() === 'admin') return true;
    return false;
  }

  // ── GET /api/shelter/entrance/events ──────────────────────────────────
  // Restricted to authorized administrators (Privacy & Security policy)
  router.get('/events', (req: Request, res: Response) => {
    if (!isAuthorizedAdmin(req)) {
      return res.status(403).json({
        error: 'ADMIN_REQUIRED',
        message: 'Stored gate photographs are restricted to authorized administrators.'
      });
    }

    pruneExpiredEvents();
    const list = Array.from(entranceEvents.values()).sort((a, b) => b.timestamp - a.timestamp);
    res.json({
      success: true,
      count: list.length,
      retention: retentionConfig,
      events: list.slice(0, retentionConfig.maxStoredPhotos)
    });
  });

  // ── GET /api/shelter/entrance/retention ───────────────────────────────
  router.get('/retention', (req: Request, res: Response) => {
    if (!isAuthorizedAdmin(req)) {
      return res.status(403).json({ error: 'ADMIN_REQUIRED' });
    }
    res.json({ success: true, retention: retentionConfig, storedCount: entranceEvents.size });
  });

  // ── POST /api/shelter/entrance/retention ──────────────────────────────
  router.post('/retention', (req: Request, res: Response) => {
    if (!isAuthorizedAdmin(req)) {
      return res.status(403).json({ error: 'ADMIN_REQUIRED' });
    }
    const { retentionHours, maxStoredPhotos } = req.body;
    if (typeof retentionHours === 'number' && retentionHours >= 1 && retentionHours <= 720) {
      retentionConfig.retentionHours = Math.round(retentionHours);
    }
    if (typeof maxStoredPhotos === 'number' && maxStoredPhotos >= 5 && maxStoredPhotos <= 500) {
      retentionConfig.maxStoredPhotos = Math.round(maxStoredPhotos);
    }
    const pruned = pruneExpiredEvents();
    res.json({ success: true, retention: retentionConfig, pruned, storedCount: entranceEvents.size });
  });

  // ── DELETE /api/shelter/entrance/events/:eventId ──────────────────────
  router.delete('/events/:eventId', (req: Request, res: Response) => {
    if (!isAuthorizedAdmin(req)) {
      return res.status(403).json({ error: 'ADMIN_REQUIRED' });
    }
    const { eventId } = req.params;
    const existed = entranceEvents.delete(eventId);
    if (!existed) {
      return res.status(404).json({ error: 'NOT_FOUND', message: 'Gate event not found' });
    }
    res.json({ success: true, deletedEventId: eventId });
  });

  // ── DELETE /api/shelter/entrance/events ───────────────────────────────
  router.delete('/events', (req: Request, res: Response) => {
    if (!isAuthorizedAdmin(req)) {
      return res.status(403).json({ error: 'ADMIN_REQUIRED' });
    }
    const cleared = entranceEvents.size;
    entranceEvents.clear();
    res.json({ success: true, cleared });
  });

  // ── GET /api/shelter/entrance/users ───────────────────────────────────
  router.get('/users', (_req: Request, res: Response) => {
    res.json({
      success: true,
      users: registeredVisitors
    });
  });

  // ── POST /api/shelter/entrance/capture ────────────────────────────────
  // Called automatically by the browser webcam capture service when an IR entrance (GPIO 33) or exit (GPIO 27) event arrives
  router.post('/capture', async (req: Request, res: Response) => {
    try {
      pruneExpiredEvents();

      const {
        image,
        eventId,
        deviceId = 'SAFEHUB_ESP32_01',
        shelterId = 'shelter_central_high',
        eventType: rawEventType = 'ENTERED',
        occupancy: providedOccupancy,
        timestamp = Date.now(),
        badgeId,
        verifiedName,
        simulated = false
      } = req.body;

      // Normalize eventType to ENTERED | EXITED
      const eventType: GateEventType =
        String(rawEventType).toUpperCase() === 'EXITED' || String(rawEventType).toLowerCase() === 'exit'
          ? 'EXITED'
          : 'ENTERED';
      const pin = eventType === 'EXITED' ? 27 : 33;

      // Validate image payload strictly before storing or sending to Telegram
      const decoded = decodeBase64Image(image);
      if (!decoded.valid) {
        return res.status(400).json({
          error: 'INVALID_IMAGE',
          message: 'Valid non-empty base64 JPEG/PNG/WebP webcam image is required.'
        });
      }

      const activeEventId =
        eventId || `${eventType === 'EXITED' ? 'exit' : 'arr'}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;

      // Deduplication: Return existing record if already processed
      if (entranceEvents.has(activeEventId)) {
        const existing = entranceEvents.get(activeEventId)!;
        return res.json({
          success: true,
          duplicate: true,
          eventId: activeEventId,
          eventType: existing.eventType,
          shelterId: existing.shelterId,
          occupancy: existing.occupancy,
          verified: existing.verified,
          name: existing.registeredName,
          status: existing.status,
          telegramSent: existing.telegramSent
        });
      }

      // Synchronize shelter occupancy if available
      let currentOccupancy: number | undefined =
        typeof providedOccupancy === 'number' && !Number.isNaN(providedOccupancy)
          ? Math.max(0, Math.round(providedOccupancy))
          : undefined;

      if (currentOccupancy !== undefined && setShelterOccupancy) {
        currentOccupancy = setShelterOccupancy(shelterId, currentOccupancy);
      } else if (adjustShelterOccupancy) {
        currentOccupancy = adjustShelterOccupancy(shelterId, eventType === 'ENTERED' ? 1 : -1);
      } else if (getShelterOccupancy) {
        currentOccupancy = getShelterOccupancy(shelterId);
      }

      // Explicit badge / staff confirmation check only (NO facial recognition or biometric matching)
      let matchedRecord: RegisteredVisitorRecord | null = null;
      if (badgeId) {
        matchedRecord = registeredVisitors.find((v) => v.badgeId === badgeId) || null;
      } else if (verifiedName) {
        matchedRecord =
          registeredVisitors.find(
            (v) => v.name.toLowerCase() === String(verifiedName).toLowerCase()
          ) || null;
      }

      const isVerified = Boolean(matchedRecord);
      const recordStatus: 'VERIFIED' | 'UNVERIFIED' = isVerified ? 'VERIFIED' : 'UNVERIFIED';
      const confirmedName = isVerified ? matchedRecord!.name : undefined;

      const record: EntranceEventRecord = {
        eventId: activeEventId,
        deviceId,
        shelterId,
        eventType,
        pin,
        occupancy: currentOccupancy,
        timestamp,
        photoBase64: image,
        verified: isVerified,
        registeredName: confirmedName,
        status: recordStatus,
        telegramSent: false,
        simulated: Boolean(simulated)
      };

      entranceEvents.set(activeEventId, record);

      const announcement =
        eventType === 'EXITED'
          ? 'Someone has left the base.'
          : 'Someone has entered the base.';

      // Publish dialogue event to Firebase RTDB for Laptop Leo (on entrance)
      if (rtdbUrl && eventType === 'ENTERED') {
        try {
          await fetch(`${rtdbUrl}/shelterEvents/entrance/dialogue.json`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              eventId: activeEventId,
              verified: isVerified,
              name: confirmedName || null,
              announcement,
              timestamp: Date.now()
            })
          });
        } catch (e: any) {
          console.warn('[Firebase RTDB Dialogue Push Error]', e.message);
        }
      }

      // Construct Telegram Notification Caption (includes required fields)
      const timeStr = new Date(timestamp).toLocaleString();
      const occupancyLine =
        currentOccupancy !== undefined
          ? `👥 <b>Current Occupancy:</b> ${currentOccupancy}\n`
          : '';
      const sensorLabel = eventType === 'EXITED' ? 'Exit IR2 (GPIO 27)' : 'Entrance IR1 (GPIO 33)';
      const badgeIcon = eventType === 'EXITED' ? '🚶‍♂️' : '🚪';

      const caption =
        `${badgeIcon} <b>SAFEHUB gate notification</b>\n\n` +
        `📌 <b>Status:</b> <b>${eventType}</b>\n` +
        `🏠 <b>Shelter ID:</b> <code>${shelterId}</code>\n` +
        `${occupancyLine}` +
        `🕒 <b>Timestamp:</b> ${timeStr}\n` +
        `📡 <b>Sensor:</b> ${sensorLabel}\n` +
        `🆔 <b>Event ID:</b> <code>${activeEventId}</code>` +
        (confirmedName ? `\n👤 <b>Verified Name:</b> ${confirmedName}` : '');

      // Dispatch Telegram Photo automatically (never sends empty/failed image)
      const tgResult = await dispatchTelegramPhotoWithRetry(
        telegramBotToken,
        telegramChatId,
        image,
        caption,
        activeEventId,
        dispatchedTelegramEventIds
      );

      if (tgResult.success) {
        record.telegramSent = true;
        record.telegramMessageId = tgResult.messageId;
      } else {
        record.telegramError = tgResult.error;
      }

      return res.json({
        success: true,
        eventId: activeEventId,
        eventType,
        pin,
        shelterId,
        occupancy: currentOccupancy,
        verified: isVerified,
        name: confirmedName,
        status: recordStatus,
        announcement,
        telegramSent: record.telegramSent,
        telegramError: record.telegramError
      });
    } catch (err: any) {
      console.error('[Gate Capture Error]', err);
      res.status(500).json({ error: 'Failed to process gate capture', details: err.message });
    }
  });

  // ── POST /api/shelter/entrance/unrecognized-name ───────────────────────
  router.post('/unrecognized-name', async (req: Request, res: Response) => {
    try {
      const { eventId, statedName } = req.body;

      if (!eventId) {
        return res.status(400).json({ error: 'eventId is required' });
      }

      const cleanName = (statedName && String(statedName).trim()) || 'Declined to state / Inaudible';
      const record = entranceEvents.get(eventId);

      if (!record) {
        return res.status(404).json({ error: 'Entrance record not found for eventId: ' + eventId });
      }

      // Spoken name is never proof of identity; remains UNVERIFIED
      record.statedName = cleanName;
      record.status = 'UNVERIFIED';

      res.json({
        success: true,
        eventId,
        statedName: cleanName,
        status: 'UNVERIFIED',
        message: `Visitor stated name recorded as "${cleanName}". Status remains UNVERIFIED pending staff review.`
      });
    } catch (err: any) {
      console.error('[Unrecognized Name Recording Error]', err);
      res.status(500).json({ error: 'Failed to record visitor name', details: err.message });
    }
  });

  // ── POST /api/shelter/entrance/simulate-arrival ───────────────────────
  // Simulates ESP32 GPIO 33 (ENTERED) or GPIO 27 (EXITED) Firebase RTDB event
  router.post('/simulate-arrival', async (req: Request, res: Response) => {
    try {
      const {
        deviceId = 'SAFEHUB_ESP32_01',
        shelterId = 'shelter_central_high',
        eventType: rawType = 'ENTERED'
      } = req.body || {};

      const eventType: GateEventType =
        String(rawType).toUpperCase() === 'EXITED' ? 'EXITED' : 'ENTERED';
      const now = Date.now();
      const eventId = `${eventType === 'EXITED' ? 'exit' : 'arr'}_sim_${now}`;
      const occupancy = adjustShelterOccupancy
        ? adjustShelterOccupancy(shelterId, eventType === 'ENTERED' ? 1 : -1)
        : getShelterOccupancy?.(shelterId);

      const payload = {
        eventId,
        deviceId,
        shelterId,
        eventType,
        pin: eventType === 'EXITED' ? 27 : 33,
        occupancy,
        timestamp: now,
        state: eventType === 'EXITED' ? 'EXITING' : 'APPROACHING',
        sensor: eventType === 'EXITED' ? 'IR2_EXIT' : 'IR1_ENTRY',
        simulated: true
      };

      if (rtdbUrl) {
        try {
          await fetch(`${rtdbUrl}/shelterEvents/gate/latest.json`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
          });
          if (eventType === 'ENTERED') {
            await fetch(`${rtdbUrl}/shelterEvents/entrance/arrival.json`, {
              method: 'PATCH',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify(payload)
            });
          }
        } catch (e: any) {
          console.warn('[Firebase RTDB Simulation Error]', e.message);
        }
      }

      res.json({
        success: true,
        simulated: true,
        payload
      });
    } catch (err: any) {
      res.status(500).json({ error: 'Simulation error', details: err.message });
    }
  });

  return router;
}
