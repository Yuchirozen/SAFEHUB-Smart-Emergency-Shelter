import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { createHash } from 'crypto';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const DIST = path.join(ROOT, 'dist');

const VERCEL_TOKEN = 'YOUR_VERCEL_TOKEN';
const PROJECT_NAME = 'safehub';

async function uploadFile(filePath, content) {
  const sha = createHash('sha1').update(content).digest('hex');
  const res = await fetch('https://api.vercel.com/v2/files', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${VERCEL_TOKEN}`,
      'Content-Type': 'application/octet-stream',
      'x-vercel-digest': sha,
    },
    body: content,
    signal: AbortSignal.timeout(15000)
  });
  if (!res.ok && res.status !== 409) {
    const t = await res.text();
    throw new Error(`Upload failed for ${filePath}: ${res.status} ${t}`);
  }
  return { file: filePath, sha, size: content.length };
}

async function testDeploy() {
  console.log('Deploying dist + api/chat.js with function declaration...');

  // 1. Dist files
  const distEntries = fs.readdirSync(DIST, { withFileTypes: true });
  const filesToUpload = [];
  for (const e of distEntries) {
    if (e.isDirectory()) {
      const sub = fs.readdirSync(path.join(DIST, e.name));
      for (const s of sub) {
        filesToUpload.push({
          rel: `${e.name}/${s}`,
          full: path.join(DIST, e.name, s)
        });
      }
    } else {
      filesToUpload.push({
        rel: e.name,
        full: path.join(DIST, e.name)
      });
    }
  }

  // 2. Add api/chat.js
  filesToUpload.push({
    rel: 'api/chat.js',
    full: path.join(ROOT, 'api', 'chat.js')
  });

  const uploaded = [];
  for (const f of filesToUpload) {
    const content = fs.readFileSync(f.full);
    const info = await uploadFile(f.rel, content);
    uploaded.push(info);
    console.log(`  Uploaded ${f.rel}`);
  }

  const deployPayload = {
    name: PROJECT_NAME,
    files: uploaded.map(f => ({ file: f.file, sha: f.sha, size: f.size })),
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

  const res = await fetch('https://api.vercel.com/v13/deployments', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${VERCEL_TOKEN}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify(deployPayload)
  });

  const data = await res.json();
  console.log('Deploy status:', res.status);
  console.log('Deployment ID:', data.id);
  console.log('URL:', data.url);
  if (!res.ok) console.error('Error:', data);
}

testDeploy();
