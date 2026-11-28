const VERCEL_TOKEN = 'YOUR_VERCEL_TOKEN';

async function getBuildLogs() {
  const res = await fetch('https://api.vercel.com/v2/deployments/dpl_AM8ifxyUaBn4ANGDetR8AgE8v3pv/events?teamId=team_CzrG6XTOjxFzy7kX7eQ1dA5l', {
    headers: { Authorization: `Bearer ${VERCEL_TOKEN}` }
  });
  const data = await res.json();
  console.log('Events:', data.slice(0, 10));
}

getBuildLogs();
