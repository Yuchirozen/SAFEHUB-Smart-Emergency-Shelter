// scripts/test-leo-router.ts
import dotenv from 'dotenv';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
dotenv.config({ path: path.resolve(__dirname, '../.env') });

import { leoQueryRouter } from '../server/leoQueryRouter';

async function runTests() {
  console.log('--- Testing LEO Intelligent Query Router ---');

  const testQueries = [
    'Is there any fire detected?',
    'What is the temperature inside the shelter?',
    'Are all the sensors working?',
    'Search the internet for information about earthquake preparedness',
    'Who is the current president of India?',
    'Find hospitals near Indiranagar Bangalore',
    'Explain how Wi-Fi works'
  ];

  for (const q of testQueries) {
    console.log(`\nUser: "${q}"`);
    try {
      const res = await leoQueryRouter.routeAndAnswer(q);
      console.log(`Route: [${res.route}]`);
      console.log(`LEO: "${res.reply}"`);
    } catch (err: any) {
      console.error(`Error processing query:`, err.message);
    }
  }

  console.log('\n--- All Router Tests Completed ---');
}

runTests();
