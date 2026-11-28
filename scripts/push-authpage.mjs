import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

const GITHUB_TOKEN = 'YOUR_GITHUB_TOKEN';
const OWNER = 'Yuchirozen';
const REPO = 'safehub';

const filePath = 'src/pages/AuthPage.tsx';

async function main() {
  const fullPath = path.join(ROOT, filePath);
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
      message: 'fix: import useEffect in AuthPage to fix blank screen',
      content: encodedContent,
      branch: 'main',
      ...(sha ? { sha } : {})
    })
  });

  if (!putRes.ok) {
    console.error('Failed to push AuthPage:', putRes.status, await putRes.text());
  } else {
    console.log('Successfully pushed AuthPage.tsx to GitHub!');
  }
}

main();
