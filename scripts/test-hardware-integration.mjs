// Automated Hardware Integration Test Script
// Verifies all 10 hardware endpoints on local Express backend (port 5001)

import http from 'http';

const BASE_HOST = 'localhost';
const BASE_PORT = 5001;
const DEVICE_KEY = 'safehub_esp32_device_secret_2026';
const DEVICE_ID = 'DEV-TEST-ESP32-01';
const SHELTER_ID = 'shelter_central_high';

function request(method, path, body = null, headers = {}) {
  return new Promise((resolve, reject) => {
    const payload = body ? JSON.stringify(body) : null;
    const reqHeaders = {
      'Content-Type': 'application/json',
      'X-Device-Key': DEVICE_KEY,
      ...headers
    };
    if (payload) {
      reqHeaders['Content-Length'] = Buffer.byteLength(payload);
    }

    const req = http.request(
      {
        hostname: BASE_HOST,
        port: BASE_PORT,
        path,
        method,
        headers: reqHeaders
      },
      (res) => {
        let data = '';
        res.on('data', (chunk) => (data += chunk));
        res.on('end', () => {
          try {
            resolve({ status: res.statusCode, data: JSON.parse(data) });
          } catch {
            resolve({ status: res.statusCode, text: data });
          }
        });
      }
    );

    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

async function runTests() {
  console.log('====================================================');
  console.log('   SAFEHUB HARDWARE INTEGRATION AUTOMATED SUITE     ');
  console.log('====================================================\n');

  let passed = 0;
  let total = 0;

  async function test(name, fn) {
    total++;
    try {
      await fn();
      console.log(`✅ [PASS] ${name}`);
      passed++;
    } catch (err) {
      console.error(`❌ [FAIL] ${name}:`, err.message);
    }
  }

  // 1. Health check
  await test('Backend Health Check (/api/health)', async () => {
    const res = await request('GET', '/api/health');
    if (res.status !== 200 || res.data.status !== 'online') {
      throw new Error(`Expected online, got ${res.status}`);
    }
  });

  // 2. Heartbeat Ingestion
  await test('ESP32 Heartbeat Ingestion (/api/hardware/heartbeat)', async () => {
    const res = await request('POST', '/api/hardware/heartbeat', {
      deviceId: DEVICE_ID,
      shelterId: SHELTER_ID,
      firmwareVersion: '2.1.0-hardware-integrated',
      wifiRssi: -54,
      freeHeapBytes: 194560,
      uptimeSeconds: 1240,
      simMode: false
    });
    if (res.status !== 200 || !res.data.ok) {
      throw new Error(`Failed to record heartbeat: ${JSON.stringify(res.data)}`);
    }
  });

  // 3. DHT22 Ingestion
  await test('DHT22 Temperature & Humidity Ingestion (/api/hardware/dht22)', async () => {
    const res = await request('POST', '/api/hardware/dht22', {
      deviceId: DEVICE_ID,
      shelterId: SHELTER_ID,
      tempC: 28.5,
      humidity: 68.2,
      heatIndexC: 30.8,
      simulated: false
    });
    if (res.status !== 200 || !res.data.ok || res.data.tempC !== 28.5) {
      throw new Error(`Failed DHT22 ingestion: ${JSON.stringify(res.data)}`);
    }
  });

  // 4. Optical Flame Detection
  await test('Optical Flame Detection & Buzzer (/api/hardware/flame)', async () => {
    const res = await request('POST', '/api/hardware/flame', {
      deviceId: DEVICE_ID,
      shelterId: SHELTER_ID,
      flameDetected: true,
      rawAnalog: 820,
      locationName: 'Primary Shelter Corridor',
      coordinates: { lat: 12.975, lng: 77.598 },
      simulated: false
    });
    if (res.status !== 200 || !res.data.flameDetected || !res.data.buzzerActivated) {
      throw new Error(`Failed flame alert: ${JSON.stringify(res.data)}`);
    }
  });

  // 5. Dual-IR Directional Entry Occupancy
  await test('Dual-IR Directional Entry (+1 Occupancy) (/api/hardware/occupancy)', async () => {
    const res = await request('POST', '/api/hardware/occupancy', {
      deviceId: DEVICE_ID,
      shelterId: SHELTER_ID,
      direction: 'entry',
      countDelta: 1,
      ir1Triggered: true,
      ir2Triggered: true,
      simulated: false
    });
    if (res.status !== 200 || res.data.direction !== 'entry' || typeof res.data.newOccupancy !== 'number') {
      throw new Error(`Failed IR entry: ${JSON.stringify(res.data)}`);
    }
  });

  // 6. GSM SIM800L Status Ingestion
  await test('GSM SIM800L Cellular Status (/api/hardware/gsm)', async () => {
    const res = await request('POST', '/api/hardware/gsm', {
      deviceId: DEVICE_ID,
      shelterId: SHELTER_ID,
      connected: true,
      signalStrength: 22,
      networkName: 'Airtel Cellular',
      simulated: false
    });
    if (res.status !== 200 || !res.data.gsmConnected) {
      throw new Error(`Failed GSM status: ${JSON.stringify(res.data)}`);
    }
  });

  // 7. Emergency SMS Log
  await test('GSM Emergency SMS Dispatch Log (/api/hardware/gsm/sms)', async () => {
    const res = await request('POST', '/api/hardware/gsm/sms', {
      deviceId: DEVICE_ID,
      shelterId: SHELTER_ID,
      recipientPhone: '+919845012345',
      message: 'SAFEHUB FIRE WARNING: Flame sensor triggered at Shelter Central High',
      eventType: 'flame',
      simulated: false
    });
    if (res.status !== 200 || !res.data.logged) {
      throw new Error(`Failed SMS logging: ${JSON.stringify(res.data)}`);
    }
  });

  // 8. LEO Voice Assistant AI Query
  await test('LEO Voice Assistant AI Query (/api/hardware/leo/query)', async () => {
    const res = await request('POST', '/api/hardware/leo/query', {
      deviceId: DEVICE_ID,
      shelterId: SHELTER_ID,
      transcribedText: 'What is the current shelter temperature and is there any fire?',
      contextType: 'sensor_reading'
    });
    if (res.status !== 200 || !res.data.reply || typeof res.data.reply !== 'string') {
      throw new Error(`Failed LEO query: ${JSON.stringify(res.data)}`);
    }
    console.log(`   LEO Voice Response: "${res.data.reply.slice(0, 100)}..."`);
  });

  // 9. Physical Hardware SOS Button
  await test('Physical SOS Button Trigger (/api/hardware/sos)', async () => {
    const res = await request('POST', '/api/hardware/sos', {
      deviceId: DEVICE_ID,
      shelterId: SHELTER_ID,
      locationName: 'Main Entrance Kiosk',
      coordinates: { lat: 12.975, lng: 77.598 },
      simulated: false
    });
    if (res.status !== 200 || !res.data.emergencyActive || !res.data.dispatched) {
      throw new Error(`Failed SOS trigger: ${JSON.stringify(res.data)}`);
    }
  });

  // 10. Hardware Node State Retrieval
  await test('Live State Retrieval (/api/hardware/state/:deviceId)', async () => {
    const res = await request('GET', `/api/hardware/state/${DEVICE_ID}`);
    if (res.status !== 200 || !res.data.ok || !res.data.state) {
      throw new Error(`Failed state retrieval: ${JSON.stringify(res.data)}`);
    }
    const s = res.data.state;
    if (s.dht22TempC !== 28.5 || s.dht22Humidity !== 68.2) {
      throw new Error(`Sensor readings mismatch: ${JSON.stringify(s)}`);
    }
  });

  // 11. Hardware Event Feed Retrieval
  await test('Telemetry Event Log Feed (/api/hardware/events)', async () => {
    const res = await request('GET', `/api/hardware/events?deviceId=${DEVICE_ID}`);
    if (res.status !== 200 || !Array.isArray(res.data.events) || res.data.events.length === 0) {
      throw new Error(`Failed event retrieval: ${JSON.stringify(res.data)}`);
    }
    console.log(`   Recorded events count: ${res.data.events.length}`);
  });

  console.log('\n====================================================');
  console.log(`   TEST RESULTS: ${passed} / ${total} TESTS PASSED    `);
  console.log('====================================================');

  if (passed === total) {
    console.log('\n🎉 ALL HARDWARE INTEGRATION ENDPOINTS VERIFIED OPERATIONAL!\n');
    process.exit(0);
  } else {
    process.exit(1);
  }
}

runTests().catch((err) => {
  console.error('Fatal test error:', err);
  process.exit(1);
});
