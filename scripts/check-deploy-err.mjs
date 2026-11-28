const VERCEL_TOKEN = 'YOUR_VERCEL_TOKEN';

async function checkDeploymentError() {
  const res = await fetch('https://api.vercel.com/v13/deployments/dpl_AM8ifxyUaBn4ANGDetR8AgE8v3pv?teamId=team_CzrG6XTOjxFzy7kX7eQ1dA5l', {
    headers: { Authorization: `Bearer ${VERCEL_TOKEN}` }
  });
  const data = await res.json();
  console.log('Error info:', JSON.stringify(data.error || data.builds || data, null, 2).slice(0, 500));
}

checkDeploymentError();
