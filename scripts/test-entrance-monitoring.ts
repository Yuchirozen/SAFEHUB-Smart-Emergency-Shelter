// scripts/test-entrance-monitoring.ts
// End-to-end integration test for SAFEHUB Shelter Entrance Monitoring
// Tests:
// 1. Photo capture upload & verification against consented records
// 2. Strict confidence check (verified vs unverified)
// 3. Unrecognized visitor name collection (laptop mic -> backend -> Telegram)
// 4. Telegram photo payload dispatch

import express from 'express';
import dotenv from 'dotenv';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import { createEntranceRouter } from '../server/entranceRoutes';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
dotenv.config({ path: path.resolve(__dirname, '../.env') });

const TELEGRAM_BOT_TOKEN = process.env.TELEGRAM_BOT_TOKEN || '';
const TELEGRAM_CHAT_ID = process.env.TELEGRAM_CHAT_ID || '';
const RTDB_URL = process.env.FIREBASE_RTDB_URL || 'https://smarthub-c8309-default-rtdb.asia-southeast1.firebasedatabase.app';

console.log('--- SAFEHUB ENTRANCE MONITORING VERIFICATION ---');
console.log(`Telegram Bot Token: ${TELEGRAM_BOT_TOKEN ? 'Present (***' + TELEGRAM_BOT_TOKEN.slice(-6) + ')' : 'MISSING'}`);
console.log(`Telegram Chat ID: ${TELEGRAM_CHAT_ID || 'MISSING'}`);
console.log(`Firebase RTDB URL: ${RTDB_URL}`);

// Load a real, valid image from the artifact browser evidence to test Telegram sendPhoto
const realImgPath = 'C:/Users/sanku/.gemini/antigravity/brain/41fb9403-2f60-4625-86c8-54e1267d14e0/browser_evidence/8a1cf41b-4c96-47e1-bb58-88d5a3a42747/final_step_75.png';
let sampleJpegBase64 = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=';

if (fs.existsSync(realImgPath)) {
  const buf = fs.readFileSync(realImgPath);
  sampleJpegBase64 = `data:image/png;base64,${buf.toString('base64')}`;
  console.log(`Loaded real PNG test image (${(buf.length / 1024).toFixed(1)} KB)`);
}

async function runTests() {
  const app = express();
  app.use(express.json({ limit: '10mb' }));
  const router = createEntranceRouter({
    telegramBotToken: TELEGRAM_BOT_TOKEN,
    telegramChatId: TELEGRAM_CHAT_ID,
    rtdbUrl: RTDB_URL
  });
  app.use('/api/shelter/entrance', router);

  const server = app.listen(5099, async () => {
    console.log('\n[TEST SERVER] Running on port 5099');

    try {
      // 1. TEST CONSENTED USERS LIST
      console.log('\n1. Testing GET /api/shelter/entrance/users...');
      const resUsers = await fetch('http://localhost:5099/api/shelter/entrance/users');
      const dataUsers = await resUsers.json();
      console.log('Result:', dataUsers.success ? 'PASS' : 'FAIL');
      console.log('Consented Users:', dataUsers.users.map((u: any) => u.name));

      // 2. TEST VERIFIED EVACUEE ARRIVAL (Matches Registered Record: Sankalp Kumar)
      console.log('\n2. Testing POST /api/shelter/entrance/capture (Verified Evacuee)...');
      const resVerified = await fetch('http://localhost:5099/api/shelter/entrance/capture', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          image: sampleJpegBase64,
          deviceId: 'SAFEHUB_ESP32_01',
          timestamp: Date.now(),
          verifiedName: 'Sankalp Kumar'
        })
      });
      const dataVerified = await resVerified.json();
      console.log('Verified Result:', dataVerified);
      if (
        dataVerified.verified === true &&
        dataVerified.name === 'Sankalp Kumar' &&
        dataVerified.announcement === 'Attention! A person has entered the shelter. Welcome, Sankalp Kumar.'
      ) {
        console.log('✓ PASS: Registered visitor correctly verified and announcement generated: "' + dataVerified.announcement + '"');
        console.log('✓ Telegram Dispatched:', dataVerified.telegramSent ? 'YES' : 'NO');
      } else {
        console.error('✗ FAIL: Expected verified match with correct announcement');
      }

      // 3. TEST UNRECOGNIZED VISITOR (No pre-registered badge/name)
      console.log('\n3. Testing POST /api/shelter/entrance/capture (Unverified Visitor)...');
      const resUnverified = await fetch('http://localhost:5099/api/shelter/entrance/capture', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          image: sampleJpegBase64,
          deviceId: 'SAFEHUB_ESP32_01',
          timestamp: Date.now()
        })
      });
      const dataUnverified = await resUnverified.json();
      console.log('Unverified Result:', dataUnverified);
      if (
        dataUnverified.verified === false &&
        dataUnverified.status === 'UNVERIFIED' &&
        dataUnverified.announcement === 'Attention! A person has entered the shelter.'
      ) {
        console.log('✓ PASS: Visitor correctly classified as UNVERIFIED');
        console.log('✓ PASS: Mandatory Leo Announcement: "' + dataUnverified.announcement + '"');
        console.log('✓ Telegram Dispatched:', dataUnverified.telegramSent ? 'YES' : 'NO');
      } else {
        console.error('✗ FAIL: Expected unverified visitor classification');
      }

      // 4. TEST DUPLICATE CAPTURE REJECTION
      console.log('\n4. Testing Duplicate Capture Rejection for event: ' + dataUnverified.eventId);
      const resDup = await fetch('http://localhost:5099/api/shelter/entrance/capture', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          image: sampleJpegBase64,
          eventId: dataUnverified.eventId,
          deviceId: 'SAFEHUB_ESP32_01',
          timestamp: Date.now()
        })
      });
      const dataDup = await resDup.json();
      console.log('Duplicate Result:', dataDup);
      if (dataDup.duplicate === true) {
        console.log('✓ PASS: Duplicate event capture successfully rejected');
      } else {
        console.error('✗ FAIL: Duplicate event was not rejected');
      }

      // 5. TEST SPOKEN NAME RECORDING (POST /api/shelter/entrance/unrecognized-name)
      console.log('\n5. Testing POST /api/shelter/entrance/unrecognized-name (Visitor states name)...');
      const resName = await fetch('http://localhost:5099/api/shelter/entrance/unrecognized-name', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          eventId: dataUnverified.eventId,
          statedName: 'Anil Deshmukh'
        })
      });
      const dataName = await resName.json();
      console.log('Name Collection Result:', dataName);
      if (dataName.status === 'UNVERIFIED' && dataName.statedName === 'Anil Deshmukh') {
        console.log('✓ PASS: Spoken name strictly flagged as UNVERIFIED (Never treated as verified identity)');
      } else {
        console.error('✗ FAIL: Spoken name was not recorded properly');
      }

      // 5. TEST GET EVENTS LOG
      console.log('\n5. Testing GET /api/shelter/entrance/events...');
      const resEvents = await fetch('http://localhost:5099/api/shelter/entrance/events');
      const dataEvents = await resEvents.json();
      console.log('Events Count:', dataEvents.count);
      console.log('Latest Event Status:', dataEvents.events[0]?.status, '| Stated Name:', dataEvents.events[0]?.statedName);

      console.log('\n======================================================');
      console.log('ALL ENTRANCE MONITORING & TELEGRAM TESTS COMPLETED!');
      console.log('======================================================');
    } catch (err) {
      console.error('Test execution error:', err);
    } finally {
      server.close();
      process.exit(0);
    }
  });
}

runTests();
