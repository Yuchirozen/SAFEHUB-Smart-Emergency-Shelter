const key = 'YOUR_GEMINI_API_KEY';

async function testKey() {
  console.log('Testing query param key...');
  try {
    const res1 = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/gemini-1.5-flash:generateContent?key=${key}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{ role: 'user', parts: [{ text: 'Hello, respond with OK if you work.' }] }]
      })
    });
    console.log('Test 1 (query param key) status:', res1.status);
    const text1 = await res1.text();
    console.log('Response 1:', text1.slice(0, 300));
  } catch (e) {
    console.error('Error 1:', e);
  }

  console.log('\nTesting Bearer token header...');
  try {
    const res2 = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/gemini-1.5-flash:generateContent`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${key}`
      },
      body: JSON.stringify({
        contents: [{ role: 'user', parts: [{ text: 'Hello, respond with OK if you work.' }] }]
      })
    });
    console.log('Test 2 (Bearer header) status:', res2.status);
    const text2 = await res2.text();
    console.log('Response 2:', text2.slice(0, 300));
  } catch (e) {
    console.error('Error 2:', e);
  }
}

testKey();
