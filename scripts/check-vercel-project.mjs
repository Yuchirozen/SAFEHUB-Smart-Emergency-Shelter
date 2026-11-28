const VERCEL_TOKEN = 'YOUR_VERCEL_TOKEN';

async function checkProject() {
  const res = await fetch('https://api.vercel.com/v9/projects/safehub', {
    headers: { Authorization: `Bearer ${VERCEL_TOKEN}` }
  });
  const data = await res.json();
  console.log('Project link:', data.link);
  console.log('Framework:', data.framework);
  console.log('BuildCommand:', data.buildCommand);
}

checkProject();
