/**
 * SAFEHUB Vercel Deploy Script
 * Uploads the dist/ folder + api/chat.js to Vercel via REST API with retries
 */
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { createHash } from 'crypto';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const DIST = path.join(ROOT, 'dist');

const VERCEL_TOKEN = 'YOUR_VERCEL_TOKEN';
const PROJECT_NAME = 'safehub';

const headers = {
  Authorization: `Bearer ${VERCEL_TOKEN}`,
  'Content-Type': 'application/json'
};

function getAllFiles(dir, base = '') {
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  const files = [];
  for (const e of entries) {
    const rel = base ? `${base}/${e.name}` : e.name;
    const full = path.join(dir, e.name);
    if (e.isDirectory()) {
      files.push(...getAllFiles(full, rel));
    } else {
      files.push({ rel, full });
    }
  }
  return files;
}

async function uploadFile(filePath, content, retries = 4) {
  const sha = createHash('sha1').update(content).digest('hex');
  for (let attempt = 1; attempt <= retries; attempt++) {
    try {
      const res = await fetch('https://api.vercel.com/v2/files', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${VERCEL_TOKEN}`,
          'Content-Type': 'application/octet-stream',
          'x-vercel-digest': sha,
        },
        body: content
      });
      if (res.ok || res.status === 409) {
        return { file: filePath, sha, size: content.length };
      }
      const t = await res.text();
      if (attempt === retries) throw new Error(`Upload failed for ${filePath}: ${res.status} ${t}`);
    } catch (err) {
      if (attempt === retries) throw err;
      await new Promise(r => setTimeout(r, 2000));
    }
  }
}

async function deploy() {
  console.log('📦 Collecting dist & function files...');
  const files = getAllFiles(DIST);
  files.push({
    rel: 'api/chat.js',
    full: path.join(ROOT, 'api', 'chat.js')
  });
  console.log(`  Found ${files.length} files`);

  console.log('⬆️  Uploading files to Vercel...');
  const uploaded = [];
  for (const { rel, full } of files) {
    const content = fs.readFileSync(full);
    const info = await uploadFile(rel, content);
    uploaded.push(info);
    process.stdout.write('.');
  }
  console.log('\n✅ All files uploaded');

  // Build deployment payload
  const deployFiles = uploaded.map(f => ({
    file: f.file,
    sha: f.sha,
    size: f.size
  }));

  const deployPayload = {
    name: PROJECT_NAME,
    files: deployFiles,
    functions: {
      'api/chat.js': {
        runtime: 'nodejs20.x'
      }
    },
    routes: [
      { src: '/api/chat', dest: '/api/chat.js' },
      { src: '/assets/(.*)', dest: '/assets/$1' },
      { src: '/(.*)', dest: '/index.html' }
    ],
    target: 'production'
  };

  console.log('🚀 Creating deployment with serverless function...');
  let deployRes = null;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      deployRes = await fetch('https://api.vercel.com/v13/deployments', {
        method: 'POST',
        headers,
        body: JSON.stringify(deployPayload)
      });
      if (deployRes.ok) break;
    } catch (e) {
      if (attempt === 3) throw e;
      await new Promise(r => setTimeout(r, 2000));
    }
  }

  const deployData = await deployRes.json();
  if (!deployRes.ok) {
    throw new Error(`Deploy failed: ${JSON.stringify(deployData)}`);
  }

  console.log(`\n✅ Deployment created!`);
  console.log(`   ID:  ${deployData.id}`);
  console.log(`   URL: https://${deployData.url}`);
  console.log(`   Production: https://safehub-amber.vercel.app`);
  return deployData;
}

deploy().catch(err => {
  console.error('❌ Deploy failed:', err.message);
  process.exit(1);
});
