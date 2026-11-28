const VERCEL_TOKEN = 'YOUR_VERCEL_TOKEN';

async function checkDeploymentState() {
  const res = await fetch('https://api.vercel.com/v13/deployments/dpl_2nj6uJURcQqCZTKB3pu4gHFEEUiS?teamId=team_CzrG6XTOjxFzy7kX7eQ1dA5l', {
    headers: { Authorization: `Bearer ${VERCEL_TOKEN}` }
  });
  const data = await res.json();
  console.log('ReadyState:', data.readyState);
  console.log('Aliases:', data.alias);
  console.log('Functions:', data.functions);
  if (data.error) console.error('Error:', data.error);
}

checkDeploymentState();
