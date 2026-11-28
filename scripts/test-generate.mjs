const key = 'YOUR_GEMINI_API_KEY';

async function testGemini() {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/gemini-3.8-flash:generateContent?key=${key}`;
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [{ role: 'user', parts: [{ text: 'Respond with: "SAFEHUB AI operational."' }] }]
    }),
    signal: AbortSignal.timeout(25000)
  });
  console.log('Status:', res.status);
  const data = await res.json();
  console.log('Reply:', data.candidates?.[0]?.content?.parts?.[0]?.text);
}

testGemini();
