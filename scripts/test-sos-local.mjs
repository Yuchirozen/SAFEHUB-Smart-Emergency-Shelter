// Test script: hit the local SOS endpoint and check Telegram delivery
import http from 'http';

const payload = JSON.stringify({
  requesterName: 'Tejesh S (Test)',
  requesterPhone: '+91 98765 43210',
  category: 'general',
  priority: 'Critical',
  approximateLocation: 'Near MG Road, Ward 8, Bangalore',
  coordinates: { lat: 12.9716, lng: 77.5946 },
  notes: 'TEST SOS from SAFEHUB local dev — please ignore if received in Telegram',
  shelterId: null
});

const options = {
  hostname: 'localhost',
  port: 5001,
  path: '/api/webhook/sos',
  method: 'POST',
  headers: {
    'Content-Type': 'application/json',
    'Content-Length': Buffer.byteLength(payload)
  }
};

const req = http.request(options, (res) => {
  let data = '';
  res.on('data', chunk => data += chunk);
  res.on('end', () => {
    console.log('HTTP Status:', res.statusCode);
    console.log('Response:', data);
    try {
      const json = JSON.parse(data);
      if (json.ok === true) {
        console.log('\n✅ SUCCESS — SOS dispatched to Telegram! Message ID:', json.telegramMessageId);
      } else {
        console.log('\n❌ FAILED — Telegram error:', json.error || JSON.stringify(json));
      }
    } catch (e) {
      console.log('\n⚠️  Could not parse response as JSON');
    }
  });
});

req.on('error', (err) => {
  console.error('\n❌ Could not connect to local server:', err.message);
  console.log('Make sure the local server is running: npx tsx server/index.ts');
});

req.write(payload);
req.end();
