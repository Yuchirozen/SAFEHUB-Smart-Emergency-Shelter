import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { createHash } from 'crypto';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const OUTPUT = path.join(ROOT, '.vercel', 'output');

const VERCEL_TOKEN = 'YOUR_VERCEL_TOKEN';
const PROJECT_NAME = 'safehub';

// 1. Prepare .vercel/output directories
fs.rmSync(OUTPUT, { recursive: true, force: true });
fs.mkdirSync(path.join(OUTPUT, 'static'), { recursive: true });
fs.mkdirSync(path.join(OUTPUT, 'functions', 'api', 'chat.func'), { recursive: true });

// 2. Copy dist/ to .vercel/output/static/
function copyRecursive(src, dest) {
  const entries = fs.readdirSync(src, { withFileTypes: true });
  for (const e of entries) {
    const s = path.join(src, e.name);
    const d = path.join(dest, e.name);
    if (e.isDirectory()) {
      fs.mkdirSync(d, { recursive: true });
      copyRecursive(s, d);
    } else {
      fs.copyFileSync(s, d);
    }
  }
}
copyRecursive(path.join(ROOT, 'dist'), path.join(OUTPUT, 'static'));

// 3. Create .vercel/output/functions/api/chat.func/.vc-config.json
fs.writeFileSync(
  path.join(OUTPUT, 'functions', 'api', 'chat.func', '.vc-config.json'),
  JSON.stringify({
    runtime: 'nodejs20.x',
    handler: 'index.js',
    launcherType: 'Nodejs',
    shouldAddHelpers: true
  }, null, 2)
);

// 4. Create .vercel/output/functions/api/chat.func/index.js
// Standalone bundled serverless function with Gemini integration
const chatFunctionCode = `
export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Credentials', 'true');
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,OPTIONS,PATCH,DELETE,POST,PUT');
  res.setHeader(
    'Access-Control-Allow-Headers',
    'X-CSRF-Token, X-Requested-With, Accept, Accept-Version, Content-Length, Content-MD5, Content-Type, Date, X-Api-Version'
  );

  if (req.method === 'OPTIONS') {
    res.status(200).end();
    return;
  }

  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'METHOD_NOT_ALLOWED', message: 'Only POST supported' });
  }

  const { messages, context } = req.body || {};
  if (!messages || !Array.isArray(messages) || messages.length === 0) {
    return res.status(400).json({ error: 'INVALID_REQUEST', message: 'Messages array is required' });
  }

  const sanitizedMessages = messages.slice(-15).map((m) => ({
    role: m.role === 'assistant' ? 'assistant' : 'user',
    content: typeof m.content === 'string' ? m.content.slice(0, 1500) : ''
  })).filter((m) => m.content.trim().length > 0);

  let sheltersSection = 'No registered shelters currently reported.';
  if (context?.shelters && context.shelters.length > 0) {
    sheltersSection = context.shelters.map((s, i) => {
      const occPct = Math.round((s.currentOccupancy / (s.capacity || 1)) * 100);
      return \`\${i + 1}. **\${s.name}**\\n\` +
        \`   - Address: \${s.address}\\n\` +
        \`   - Occupancy: \${s.currentOccupancy}/\${s.capacity} (\${occPct}%) | Status: \${s.status?.toUpperCase() || 'AVAILABLE'}\\n\` +
        \`   - Medical Available: \${s.medicalAvailable ? 'YES' : 'NO'}\\n\` +
        \`   - Phone: \${s.contactPhone || '+91 80 2221 4455'}\\n\` +
        \`   - Facilities: \${(s.facilities || []).join(', ') || 'Clean water, Cots'}\`;
    }).join('\\n\\n');
  }

  let alertsSection = 'No active critical alerts at this time.';
  if (context?.alerts && context.alerts.length > 0) {
    alertsSection = context.alerts.map((a, i) => {
      return \`\${i + 1}. [\${a.severity?.toUpperCase() || 'INFO'}] \${a.title}\\n   - Details: \${a.description}\\n   - Area: \${a.affectedArea || 'Bangalore Region'}\`;
    }).join('\\n\\n');
  }

  const systemPrompt = \`You are SAFEHUB AI, an intelligent, calm, and reassuring emergency response assistant integrated into the SAFEHUB Smart Disaster & Shelter Grid.

### CORE OBJECTIVES:
1. Provide accurate, real-time guidance on registered emergency shelters, flood alerts, and rescue operations based on verified SAFEHUB data.
2. Explain SAFEHUB features (e.g. SOS broadcast, Live Shelter Map, ESP32 IoT Water Sensors, Medical Volunteers, Evacuation routes).
3. Offer authoritative disaster preparedness, flood safety, and first-aid recommendations.
4. Maintain a clear, concise, empathetic, and professional tone suitable for high-stress crisis situations.

### CRITICAL SAFETY RULES:
- NEVER INVENT SHELTER OR EMERGENCY DATA: Only cite verified shelters and alerts provided below.
- NEVER GUARANTEE ROUTE SAFETY: Dynamic water conditions change rapidly. Instruct evacuees: Turn Around, Don't Drown.
- IMMEDIATE LIFE THREATS: If user is trapped or in life danger, instruct them to click "SEND EMERGENCY SOS" and call 112 / 1077.
- DISTINGUISH VERIFIED DATA FROM GENERAL ADVICE.

### LIVE VERIFIED SAFEHUB SYSTEM DATA:
#### REGISTERED EMERGENCY SHELTERS:
\${sheltersSection}

#### CURRENT ACTIVE DISASTER ALERTS:
\${alertsSection}

#### OFFICIAL EMERGENCY HELPLINES:
- National Emergency Helpline: 112
- State Disaster Management: 1077
- Ambulance: 108
- Police: 100
- Fire: 101

User Role: \${context?.userRole || 'citizen'}\`;

  const GEMINI_API_KEY = process.env.GEMINI_API_KEY || 'YOUR_GEMINI_API_KEY';

  try {
    const contents = sanitizedMessages.map((m) => ({
      role: m.role === 'assistant' ? 'model' : 'user',
      parts: [{ text: m.content }]
    }));

    const gRes = await fetch(
      \`https://generativelanguage.googleapis.com/v1beta/models/gemini-3.1-flash-lite-preview:generateContent?key=\${GEMINI_API_KEY}\`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents,
          systemInstruction: { parts: [{ text: systemPrompt }] },
          generationConfig: { temperature: 0.3, maxOutputTokens: 900 }
        })
      }
    );

    if (gRes.ok) {
      const data = await gRes.json();
      const reply = data.candidates?.[0]?.content?.parts?.[0]?.text;
      if (reply) return res.status(200).json({ reply: reply.trim(), timestamp: Date.now() });
    }
  } catch (e) {
    console.error('Gemini error:', e.message);
  }

  return res.status(503).json({
    error: 'AI_SERVICE_UNAVAILABLE',
    message: 'SAFEHUB AI is momentarily overloaded. For immediate life threats, click SOS or dial 112.'
  });
}
`;

fs.writeFileSync(path.join(OUTPUT, 'functions', 'api', 'chat.func', 'index.js'), chatFunctionCode);

// 5. Create .vercel/output/config.json
fs.writeFileSync(
  path.join(OUTPUT, 'config.json'),
  JSON.stringify({
    version: 3,
    routes: [
      { handle: 'filesystem' },
      { src: '/(.*)', dest: '/index.html' }
    ]
  }, null, 2)
);

console.log('✅ Build Output API v3 folder prepared at .vercel/output');
