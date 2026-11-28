// api/alerts/fire.ts — Vercel serverless function
// Handles trusted fire emergency alert dispatch to Telegram and n8n webhook.
// Env vars required: TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID

export const config = { runtime: 'nodejs' };

export default async function handler(req: any, res: any) {
  // CORS
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'POST') {
    return res.status(405).json({ ok: false, error: 'Only POST is supported' });
  }

  const { incidentId, deviceId, detectedAt, location, flameSensor } = req.body || {};
  const targetDeviceId = deviceId || 'SAFEHUB_ESP32_01';

  const BOT_TOKEN = process.env.TELEGRAM_BOT_TOKEN;
  const CHAT_ID = process.env.TELEGRAM_CHAT_ID;
  const N8N_URL = process.env.N8N_WEBHOOK_URL;

  const locationName = location?.shelterName
    ? `${location.shelterName} (${location.address})`
    : (location?.address || 'Government Central High School Shelter (14 MG Road, Central Zone)');

  const coordinates = (location?.latitude && location?.longitude)
    ? { lat: location.latitude, lng: location.longitude }
    : { lat: 12.9750, lng: 77.5980 };

  const hasCoords = Boolean(coordinates && typeof coordinates.lat === 'number' && typeof coordinates.lng === 'number');
  const coordsStr = hasCoords
    ? `${coordinates.lat.toFixed(5)}, ${coordinates.lng.toFixed(5)}`
    : 'Coordinates pending registration';
  const mapsUrl = hasCoords ? `https://maps.google.com/?q=${coordinates.lat},${coordinates.lng}` : null;
  const formattedDate = new Date(detectedAt || Date.now()).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' }) + ' IST';

  const messageText = `🚨 <b>SAFEHUB FIRE EMERGENCY ALERT</b> 🚨\n\n` +
    `A flame has been detected by the SAFEHUB monitoring system.\n\n` +
    `<b>Device ID:</b> ${targetDeviceId}\n\n` +
    `<b>Location:</b> ${locationName}\n\n` +
    `<b>Coordinates:</b> ${coordsStr}\n\n` +
    `<b>Time Detected:</b> ${formattedDate}\n\n` +
    `<b>Status:</b> FIRE DETECTED\n\n` +
    `Please respond immediately and follow the appropriate emergency procedures.\n\n` +
    (mapsUrl ? `🗺️ <a href="${mapsUrl}"><b>VIEW LOCATION ON GOOGLE MAPS</b></a>\n\n` : '') +
    `SAFEHUB Automated Emergency Monitoring System.`;

  const results: Record<string, any> = { telegram: null, n8n: null };

  // 1. Dispatch to Telegram
  if (BOT_TOKEN && CHAT_ID) {
    try {
      const tgRes = await fetch(`https://api.telegram.org/bot${BOT_TOKEN}/sendMessage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          chat_id: CHAT_ID,
          text: messageText,
          parse_mode: 'HTML',
          reply_markup: mapsUrl ? {
            inline_keyboard: [
              [{ text: '🗺️ Open in Google Maps', url: mapsUrl }]
            ]
          } : undefined
        })
      });
      results.telegram = await tgRes.json();
    } catch (err: any) {
      results.telegram = { error: err.message };
    }
  } else {
    results.telegram = { error: 'TELEGRAM_BOT_TOKEN or TELEGRAM_CHAT_ID not configured' };
  }

  // 2. Dispatch to n8n if available
  if (N8N_URL) {
    try {
      const n8nRes = await fetch(N8N_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          event: 'flame_emergency',
          incidentId,
          deviceId: targetDeviceId,
          locationName,
          coordinates,
          timestamp: detectedAt || Date.now(),
          flameSensor
        })
      });
      results.n8n = { status: n8nRes.status, ok: n8nRes.ok };
    } catch (err: any) {
      results.n8n = { error: err.message };
    }
  }

  const messageId = results.telegram?.result?.message_id;

  return res.status(200).json({
    ok: true,
    incidentId,
    telegram: results.telegram,
    n8n: results.n8n,
    telegramMessageId: messageId
  });
}
