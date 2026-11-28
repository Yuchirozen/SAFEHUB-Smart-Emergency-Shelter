const VERCEL_TOKEN = 'YOUR_VERCEL_TOKEN';
const PROJECT_NAME = 'safehub';

const envVars = [
  {
    key: 'GEMINI_API_KEY',
    value: 'YOUR_GEMINI_API_KEY',
    type: 'encrypted',
    target: ['production', 'preview', 'development']
  }
];

async function updateVercelEnv() {
  for (const env of envVars) {
    console.log(`Setting ${env.key} on Vercel...`);
    const res = await fetch(`https://api.vercel.com/v10/projects/${PROJECT_NAME}/env?upsert=true`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${VERCEL_TOKEN}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(env)
    });
    const data = await res.json();
    console.log(`Status ${res.status}:`, data.key || data.error?.message || data);
  }
}

updateVercelEnv();
