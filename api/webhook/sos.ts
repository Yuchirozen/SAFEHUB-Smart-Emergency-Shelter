// api/webhook/sos.ts — Vercel serverless function
// Receives SOS payload from SosModal.tsx and forwards it to Telegram.
// Env vars required: TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID

export const config = { runtime: 'nodejs' };

export default async function handler(req: any, res: any) {
  // CORS
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'POST')
    return res.status(405).json({ ok: false, error: 'Only POST is supported' });

  const {
    requesterName,
    requesterPhone,
    category,
    priority,
    approximateLocation,
    coordinates,
    notes,
    shelterId
  } = req.body || {};

  const BOT_TOKEN = process.env.TELEGRAM_BOT_TOKEN;
  const CHAT_ID   = process.env.TELEGRAM_CHAT_ID;

  if (!BOT_TOKEN || !CHAT_ID) {
    console.error('[SOS] TELEGRAM_BOT_TOKEN or TELEGRAM_CHAT_ID not configured');
    // Still return 200 so the UI shows "dispatched" to the user even without telegram
    return res.status(200).json({ ok: false, error: 'Telegram not configured on server' });
  }

  // Format location
  const locationStr = coordinates?.lat
    ? `${coordinates.lat.toFixed(5)}, ${coordinates.lng.toFixed(5)}`
    : 'Unknown';
  const mapsLink = coordinates?.lat
    ? `https://maps.google.com/?q=${coordinates.lat},${coordinates.lng}`
    : null;

  // Build the Telegram message
  const lines = [
    `🚨 *SAFEHUB EMERGENCY SOS* 🚨`,
    ``,
    `👤 *Name:* ${requesterName || 'Unknown Evacuee'}`,
    `📞 *Phone:* ${requesterPhone || 'Not provided'}`,
    `🏷️ *Category:* ${category || 'general'} | *Priority:* ${priority || 'Critical'}`,
    ``,
    `📍 *Location:* ${approximateLocation || 'Not provided'}`,
    `🗺️ *GPS:* ${locationStr}`,
    mapsLink ? `🔗 [Open in Maps](${mapsLink})` : null,
    ``,
    `📝 *Notes:* ${notes || 'No additional notes provided'}`,
    shelterId ? `🏠 *Associated Shelter ID:* ${shelterId}` : null,
    ``,
    `⏰ *Time:* ${new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })} IST`,
    ``,
    `—`,
    `🆘 *Action required: Dispatch rescue team to this location immediately.*`,
  ].filter(Boolean).join('\n');

  try {
    const telegramRes = await fetch(
      `https://api.telegram.org/bot${BOT_TOKEN}/sendMessage`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          chat_id: CHAT_ID,
          text: lines,
          parse_mode: 'Markdown',
          disable_web_page_preview: false
        })
      }
    );

    const telegramData = await telegramRes.json();

    if (!telegramData.ok) {
      console.error('[SOS] Telegram API error:', JSON.stringify(telegramData));
      return res.status(200).json({
        ok: false,
        error: `Telegram error: ${telegramData.description || 'Unknown'}`,
        telegramCode: telegramData.error_code
      });
    }

    console.log('[SOS] Telegram message sent, id:', telegramData.result?.message_id);
    return res.status(200).json({
      ok: true,
      telegramMessageId: telegramData.result?.message_id
    });
  } catch (err: any) {
    console.error('[SOS] fetch to Telegram failed:', err.message);
    return res.status(500).json({ ok: false, error: err.message });
  }
}
