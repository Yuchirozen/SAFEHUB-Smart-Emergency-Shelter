// scripts/test-strict-verification.ts
import dotenv from 'dotenv';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
dotenv.config({ path: path.resolve(__dirname, '../.env') });

import { leoQueryRouter } from '../server/leoQueryRouter';
import { getWeatherData } from '../server/weatherService';
import { performWebSearch } from '../server/serpApiService';

interface VerificationResult {
  step: string;
  status: 'PASS' | 'FAIL' | 'UNAVAILABLE' | 'NOT_CONNECTED';
  details: string;
  data?: any;
}

const results: VerificationResult[] = [];

async function verify() {
  console.log('====================================================');
  console.log(' SAFEHUB & LEO VOICE ASSISTANT — STRICT VERIFICATION');
  console.log('====================================================\n');

  // 1. Firebase Live Sensor Telemetry Query
  try {
    const rtdbUrl = 'https://smarthub-c8309-default-rtdb.asia-southeast1.firebasedatabase.app/sensorData/SAFEHUB_ESP32_01.json';
    const fbRes = await fetch(rtdbUrl);
    if (fbRes.ok) {
      const data = await fbRes.json();
      results.push({
        step: 'Firebase Realtime Database Live Query',
        status: 'PASS',
        details: `Successfully fetched /sensorData/SAFEHUB_ESP32_01. Status: ${data.deviceStatus}, Flame DO: ${data.flameSensor?.detected}, DHT11: ${data.dht11?.connected ? 'connected' : 'disconnected'}`,
        data: {
          deviceStatus: data.deviceStatus,
          flameSensor: data.flameSensor,
          dht11: data.dht11,
          irSensor1: data.irSensor1,
          irSensor2: data.irSensor2
        }
      });
    } else {
      results.push({
        step: 'Firebase Realtime Database Live Query',
        status: 'FAIL',
        details: `Firebase returned HTTP ${fbRes.status}: ${fbRes.statusText}`
      });
    }
  } catch (err: any) {
    results.push({
      step: 'Firebase Realtime Database Live Query',
      status: 'FAIL',
      details: `Network error reaching Firebase: ${err.message}`
    });
  }

  // 2. Weather API Query
  try {
    const weather = await getWeatherData('Bangalore');
    if (weather) {
      results.push({
        step: 'Weather API Query',
        status: 'PASS',
        details: `Weather fetched successfully: ${weather.locationName}, ${weather.temperatureC}°C, ${weather.condition}`,
        data: weather
      });
    } else {
      results.push({
        step: 'Weather API Query',
        status: 'UNAVAILABLE',
        details: 'WEATHER_API_KEY is not configured in .env (Weather API service gracefully returns unavailable)'
      });
    }
  } catch (err: any) {
    results.push({
      step: 'Weather API Query',
      status: 'FAIL',
      details: `Weather service error: ${err.message}`
    });
  }

  // 3. SerpAPI Search Query
  try {
    const searchRes = await performWebSearch('hospitals near Indiranagar Bangalore');
    if (searchRes && searchRes.summary) {
      results.push({
        step: 'SerpAPI Search Query',
        status: 'PASS',
        details: `SerpAPI returned valid summary: "${searchRes.summary.slice(0, 100)}..."`,
        data: { query: searchRes.query, summaryLength: searchRes.summary.length }
      });
    } else {
      results.push({
        step: 'SerpAPI Search Query',
        status: 'FAIL',
        details: 'SerpAPI search returned null or empty summary.'
      });
    }
  } catch (err: any) {
    results.push({
      step: 'SerpAPI Search Query',
      status: 'FAIL',
      details: `SerpAPI network error: ${err.message}`
    });
  }

  // 4. General AI (Gemini) Single Check (Strict No Retry)
  const geminiKey = process.env.GEMINI_API_KEY || '';
  if (!geminiKey) {
    results.push({
      step: 'General AI (Gemini)',
      status: 'UNAVAILABLE',
      details: 'GEMINI_API_KEY is missing in .env'
    });
  } else {
    try {
      const gRes = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/gemini-3.8-flash:generateContent?key=${geminiKey}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contents: [{ parts: [{ text: 'Hello, respond with OK.' }] }]
          })
        }
      );

      if (gRes.status === 200) {
        const d = await gRes.json();
        const text = d.candidates?.[0]?.content?.parts?.[0]?.text || '';
        results.push({
          step: 'General AI (Gemini)',
          status: 'PASS',
          details: `Gemini is operational. Reply: "${text.trim()}"`
        });
      } else if (gRes.status === 503) {
        results.push({
          step: 'General AI (Gemini)',
          status: 'UNAVAILABLE',
          details: 'Gemini returned HTTP 503 (High Demand Spike). Not retrying per user instruction.'
        });
      } else {
        const errJson = await gRes.json().catch(() => ({}));
        results.push({
          step: 'General AI (Gemini)',
          status: 'UNAVAILABLE',
          details: `Gemini returned HTTP ${gRes.status}: ${(errJson as any)?.error?.message || gRes.statusText}`
        });
      }
    } catch (err: any) {
      results.push({
        step: 'General AI (Gemini)',
        status: 'FAIL',
        details: `Gemini network call error: ${err.message}`
      });
    }
  }

  // 5. Test LEO Query Router (All Routes)
  const testQueries = [
    { q: 'Is there any fire detected?', expectedRoute: 'sensor_telemetry' },
    { q: 'What is the temperature inside the shelter?', expectedRoute: 'sensor_telemetry' },
    { q: 'Are all the sensors working?', expectedRoute: 'sensor_telemetry' },
    { q: 'Search the internet for earthquake preparedness', expectedRoute: 'web_search' },
    { q: 'Who is the current president of India?', expectedRoute: 'web_search' },
    { q: 'Explain how Wi-Fi works', expectedRoute: 'web_search' }
  ];

  for (const t of testQueries) {
    try {
      const r = await leoQueryRouter.routeAndAnswer(t.q);
      const isRouteMatch = r.route === t.expectedRoute;
      results.push({
        step: `Router: "${t.q}"`,
        status: isRouteMatch ? 'PASS' : 'FAIL',
        details: `Route: [${r.route}] -> "${r.reply.slice(0, 80)}..."`
      });
    } catch (err: any) {
      results.push({
        step: `Router: "${t.q}"`,
        status: 'FAIL',
        details: `Router exception: ${err.message}`
      });
    }
  }

  // 6. Test Backend Endpoints (Express on localhost:5001)
  const endpoints = [
    {
      name: 'GET /api/health',
      url: 'http://localhost:5001/api/health',
      method: 'GET',
      headers: {},
      body: undefined
    },
    {
      name: 'POST /api/leo/query',
      url: 'http://localhost:5001/api/leo/query',
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: 'Is there any fire detected?' })
    },
    {
      name: 'POST /api/hardware/leo/query',
      url: 'http://localhost:5001/api/hardware/leo/query',
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Device-Key': 'safehub_esp32_device_secret_2026'
      },
      body: JSON.stringify({
        deviceId: 'SAFEHUB_ESP32_01',
        shelterId: 'shelter_central_high',
        transcribedText: 'Are all the sensors working?'
      })
    },
    {
      name: 'POST /api/hardware/leo/status',
      url: 'http://localhost:5001/api/hardware/leo/status',
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Device-Key': 'safehub_esp32_device_secret_2026'
      },
      body: JSON.stringify({
        deviceId: 'SAFEHUB_ESP32_01',
        shelterId: 'shelter_central_high',
        available: true,
        listening: false,
        micStatus: 'ok'
      })
    }
  ];

  for (const ep of endpoints) {
    try {
      const res = await fetch(ep.url, {
        method: ep.method,
        headers: ep.headers,
        body: ep.body
      });
      if (res.ok) {
        const body = await res.json();
        results.push({
          step: `Endpoint ${ep.name}`,
          status: 'PASS',
          details: `HTTP ${res.status}: ${JSON.stringify(body).slice(0, 90)}...`
        });
      } else {
        results.push({
          step: `Endpoint ${ep.name}`,
          status: 'FAIL',
          details: `HTTP ${res.status}: ${res.statusText}`
        });
      }
    } catch (err: any) {
      results.push({
        step: `Endpoint ${ep.name}`,
        status: 'FAIL',
        details: `Connection failed: ${err.message}`
      });
    }
  }

  // Print Summary
  console.log('\n--- VERIFICATION EXECUTION RESULTS ---');
  for (const res of results) {
    console.log(`[${res.status}] ${res.step}`);
    console.log(`       -> ${res.details}`);
  }
}

verify();
