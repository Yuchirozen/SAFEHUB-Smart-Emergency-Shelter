const key = 'YOUR_GEMINI_API_KEY';

async function checkMethods() {
  const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models?key=${key}`, { signal: AbortSignal.timeout(8000) });
  const data = await res.json();
  const generateModels = data.models?.filter(m => m.supportedGenerationMethods?.includes('generateContent'));
  console.log('Models supporting generateContent:', generateModels?.map(m => ({ name: m.name, version: m.version })));
}

checkMethods();
