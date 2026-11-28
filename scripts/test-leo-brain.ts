// scripts/test-leo-brain.ts
// Automated end-to-end test script for LEO Voice Assistant AI Brain & Firebase integration

import { leoBrain } from '../src/services/leoBrain';

async function runLeoTests() {
  console.log('====================================================');
  console.log('       SAFEHUB LEO VOICE ASSISTANT BRAIN TEST       ');
  console.log('====================================================\n');

  const mockShelters: any[] = [
    {
      id: 'shelter_central_high',
      name: 'Government Central High School Shelter',
      address: '14 MG Road, Ward 8, Central Zone',
      capacity: 120,
      currentOccupancy: 48,
      status: 'available',
      medicalAvailable: true
    }
  ];

  const mockAlerts: any[] = [
    {
      id: 'alert_1',
      title: 'Monsoon High Wind Warning',
      severity: 'High',
      description: 'Wind gusts exceeding 55 km/h expected in Central Zone.'
    }
  ];

  const testQueries = [
    'Is there any fire detected?',
    'What about the temperature?',
    'How many people are currently inside?',
    'Are all the sensors working?',
    'Is the shelter safe right now?',
    'Tell me the latest emergency alert.'
  ];

  for (const q of testQueries) {
    console.log(`\n🗣️ USER VOICE INPUT: "${q}"`);
    const answer = await leoBrain.generateAnswer(q, mockShelters, mockAlerts);
    console.log(`🔊 LEO VOCAL ANSWER: "${answer}"`);
  }

  console.log('\n====================================================');
  console.log('             CONVERSATION HISTORY MEMORY            ');
  console.log('====================================================');
  const history = leoBrain.getHistory();
  console.log(`Recorded Turns: ${history.length}`);
  history.forEach((m, i) => {
    console.log(`[${i + 1}] ${m.role.toUpperCase()}: ${m.content.slice(0, 70)}...`);
  });

  console.log('\n✅ All LEO Voice Brain tests executed successfully!\n');
}

runLeoTests().catch(console.error);
