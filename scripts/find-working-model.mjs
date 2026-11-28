const key = 'YOUR_GEMINI_API_KEY';

async function testModels() {
  const models = [
    'gemini-flash-latest',
    'gemini-2.5-flash-lite',
    'gemini-3.1-flash-lite-preview',
    'gemini-pro-latest'
  ];

  for (const m of models) {
    try {
      console.log(`Testing ${m}...`);
      const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${m}:generateContent?key=${key}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ role: 'user', parts: [{ text: 'Ping' }] }]
        }),
        signal: AbortSignal.timeout(6000)
      });
      console.log(`${m} status:`, res.status);
      const text = await res.text();
      console.log(`${m} response:`, text.slice(0, 150));
      if (res.ok) {
        console.log(`>>> SUCCESS WITH ${m}! <<<`);
        break;
      }
    } catch (e) {
      console.log(`${m} error:`, e.name);
    }
  }
}

testModels();
