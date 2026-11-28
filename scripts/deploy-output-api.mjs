import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { createHash } from 'crypto';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const OUTPUT = path.join(ROOT, '.vercel', 'output');

const VERCEL_TOKEN = 'YOUR_VERCEL_TOKEN';
const PROJECT_NAME = 'safehub';

function getAllFiles(dir, base = '') {
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  const files = [];
  for (const e of entries) {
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

async function uploadFile(filePath, content, retries = 3) {
  const sha = createHash('sha1').update(content).digest('hex');
  for (let attempt = 1; attempt <= retries; attempt++) {
    try {
      const res = await fetch('https://api.vercel.com/v2/files?teamId=team_CzrG6XTOjxFzy7kX7eQ1dA5l', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${VERCEL_TOKEN}`,
          'Content-Type': 'application/octet-stream',
          'x-vercel-digest': sha,
        },
        body: content,
        signal: AbortSignal.timeout(12000)
      });
      if (res.ok || res.status === 409) {
        return { file: filePath, sha, size: content.length };
      }
      const t = await res.text();
      if (attempt === retries) throw new Error(`Upload failed for ${filePath}: ${res.status} ${t}`);
    } catch (err) {
      if (attempt === retries) throw err;
      await new Promise(r => setTimeout(r, 1000));
    }
  }
}

async function deploy() {
  console.log('📦 Collecting Build Output API v3 files...');
  const files = getAllFiles(OUTPUT);
  console.log(`  Found ${files.length} output files`);

  console.log('⬆️  Uploading files to Vercel...');
  const uploaded = [];
  for (const { rel, full } of files) {
    const content = fs.readFileSync(full);
    const info = await uploadFile(rel, content);
    uploaded.push(info);
    console.log(`  Uploaded ${rel}`);
  }
  console.log('✅ All output files uploaded');

  const deployPayload = {
    name: PROJECT_NAME,
    files: uploaded.map(f => ({ file: f.file, sha: f.sha, size: f.size })),
    target: 'production'
  };

  console.log('🚀 Creating deployment...');
  const deployRes = await fetch('https://api.vercel.com/v13/deployments?teamId=team_CzrG6XTOjxFzy7kX7eQ1dA5l', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${VERCEL_TOKEN}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify(deployPayload)
  });

  const deployData = await deployRes.json();
  if (!deployRes.ok) {
    throw new Error(`Deploy failed: ${JSON.stringify(deployData)}`);
  }

  console.log(`\n✅ Deployment created!`);
  console.log(`   ID:  ${deployData.id}`);
  console.log(`   URL: https://${deployData.url}`);
  console.log(`   Production: https://safehub-amber.vercel.app`);
}

deploy().catch(err => {
  console.error('❌ Deploy failed:', err.message);
  process.exit(1);
});
