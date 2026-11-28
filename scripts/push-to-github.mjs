import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

const GITHUB_TOKEN = 'YOUR_GITHUB_TOKEN';
const OWNER = 'Yuchirozen';
const REPO = 'safehub';

const filesToUpdate = [
  'src/components/Chatbot.tsx',
  'src/App.tsx',
  'server/aiService.ts',
  'server/index.ts',
  'api/chat.ts'
];

async function updateFileOnGitHub(filePath) {
  const fullPath = path.join(ROOT, filePath);
  if (!fs.existsSync(fullPath)) return;
  const content = fs.readFileSync(fullPath, 'utf8');
  const encodedContent = Buffer.from(content).toString('base64');

  let sha = null;
  const getRes = await fetch(`https://api.github.com/repos/${OWNER}/${REPO}/contents/${filePath}`, {
    headers: {
      Authorization: `Bearer ${GITHUB_TOKEN}`,
      'User-Agent': 'Safehub-Deployer',
      Accept: 'application/vnd.github.v3+json'
    }
  });

  if (getRes.ok) {
    const getData = await getRes.json();
    sha = getData.sha;
  }

  const putRes = await fetch(`https://api.github.com/repos/${OWNER}/${REPO}/contents/${filePath}`, {
    method: 'PUT',
    headers: {
      Authorization: `Bearer ${GITHUB_TOKEN}`,
      'User-Agent': 'Safehub-Deployer',
      'Content-Type': 'application/json',
      Accept: 'application/vnd.github.v3+json'
    },
    body: JSON.stringify({
      message: `feat: implement SAFEHUB AI Chatbot (${filePath})`,
      content: encodedContent,
      branch: 'main',
      ...(sha ? { sha } : {})
    })
  });

  if (!putRes.ok) {
    console.error(`Failed to update ${filePath}:`, putRes.status, await putRes.text());
  } else {
    console.log(`Successfully updated ${filePath} on GitHub!`);
  }
}

async function main() {
  for (const f of filesToUpdate) {
    await updateFileOnGitHub(f);
  }
}

main();
