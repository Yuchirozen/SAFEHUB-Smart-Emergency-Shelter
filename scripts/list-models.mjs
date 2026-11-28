const key = 'YOUR_GEMINI_API_KEY';

async function listModels() {
  console.log('Listing available models with this key...');
  const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models?key=${key}`);
  console.log('Status:', res.status);
  const data = await res.json();
  if (data.models) {
    console.log('Models found:', data.models.map(m => m.name));
  } else {
    console.log('Response:', data);
  }
}

listModels();
