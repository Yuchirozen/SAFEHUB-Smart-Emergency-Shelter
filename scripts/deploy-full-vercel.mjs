import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { createHash } from 'crypto';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

const VERCEL_TOKEN = 'YOUR_VERCEL_TOKEN';
const PROJECT_NAME = 'safehub';

const IGNORE_PATTERNS = [
  'node_modules',
  '.git',
  'dist',
  '.vercel',
  '.env',
  'scripts'
];

function getAllFiles(dir, base = '') {
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  const files = [];
  for (const e of entries) {
    if (IGNORE_PATTERNS.includes(e.name)) continue;
    const rel = base ? `${base}/${e.name}` : e.name;
    const full = path.join(dir, e.name);
    if (e.isDirectory()) {
      files.push(...getAllFiles(full, rel));
    } else {
      files.push({ rel: rel.replace(/\\/g, '/'), full });
    }
  }
  return files;
}

async function uploadFile(filePath, content) {
  const sha = createHash('sha1').update(content).digest('hex');
  const res = await fetch('https://api.vercel.com/v2/files', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${VERCEL_TOKEN}`,
      'Content-Type': 'application/octet-stream',
      'x-vercel-digest': sha,
    },
    body: content
  });
  if (!res.ok && res.status !== 409) {
    const t = await res.text();
    throw new Error(`Upload failed for ${filePath}: ${res.status} ${t}`);
  }
  return { file: filePath, sha, size: content.length };
}

async function deploy() {
  console.log('📦 Collecting source files...');
  const files = getAllFiles(ROOT);
  console.log(`  Found ${files.length} source files to upload`);

  console.log('⬆️  Uploading files to Vercel...');
  const uploaded = [];
  for (const { rel, full } of files) {
    const content = fs.readFileSync(full);
    const info = await uploadFile(rel, content);
    uploaded.push(info);
    process.stdout.write('.');
  }
  console.log('\n✅ All files uploaded');

  const deployFiles = uploaded.map(f => ({
    file: f.file,
    sha: f.sha,
    size: f.size
  }));

  const deployPayload = {
    name: PROJECT_NAME,
    files: deployFiles,
    projectSettings: {
      framework: 'vite',
      buildCommand: 'npm run build',
      outputDirectory: 'dist'
    },
    target: 'production'
  };

  console.log('🚀 Creating full Vercel deployment with serverless functions...');
  const deployRes = await fetch('https://api.vercel.com/v13/deployments', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${VERCEL_TOKEN}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify(deployPayload)
  });

  const deployData = await deployRes.json();
  if (!deployRes.ok) {
    console.error('Deploy error response:', deployData);
    throw new Error(`Deploy failed: ${JSON.stringify(deployData)}`);
  }

  console.log(`\n✅ Deployment initiated!`);
  console.log(`   ID:  ${deployData.id}`);
  console.log(`   URL: https://${deployData.url}`);
  console.log(`   Status: ${deployData.status || deployData.readyState}`);

  // Poll status for 40 seconds
  for (let i = 0; i < 8; i++) {
    await new Promise(r => setTimeout(r, 5000));
    const checkRes = await fetch(`https://api.vercel.com/v13/deployments/${deployData.id}`, {
      headers: { Authorization: `Bearer ${VERCEL_TOKEN}` }
    });
    const checkData = await checkRes.json();
    console.log(`   [${i * 5 + 5}s] Build state: ${checkData.readyState}`);
    if (checkData.readyState === 'READY') {
      console.log('🎉 Deployment is READY!');
      break;
    }
    if (checkData.readyState === 'ERROR') {
      console.error('Build error:', checkData.error);
      break;
    }
  }
}

deploy().catch(err => {
  console.error('❌ Deploy failed:', err.message);
  process.exit(1);
});
