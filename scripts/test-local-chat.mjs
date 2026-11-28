async function testLocalChat() {
  console.log('Testing local Express server on port 5001...');
  try {
    const res = await fetch('http://localhost:5001/api/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        messages: [{ role: 'user', content: 'Where is my nearest shelter and what does a critical flood alert mean?' }],
        context: {
          shelters: [
            {
              name: 'Kanteerava Indoor Stadium Relief Centre',
              address: 'Kasturba Road, Sampangi Rama Nagara, Bengaluru, Karnataka 560001',
              capacity: 650,
              currentOccupancy: 312,
              status: 'available',
              medicalAvailable: true,
              contactPhone: '+91 80 2221 4455',
              facilities: ['medical', 'food', 'water', 'power', 'wifi']
            }
          ],
          alerts: [
            {
              title: 'CRITICAL FLOOD WARNING: Bellandur Drainage Sector',
              category: 'flood',
              severity: 'Critical',
              description: 'Water level measured at 62 cm with rising rate +12 cm/10min. Evacuate low-lying zones immediately.',
              affectedArea: 'Bellandur / Outer Ring Road'
            }
          ],
          userRole: 'citizen'
        }
      })
    });

    console.log('Status:', res.status);
    const data = await res.json();
    console.log('\nSAFEHUB AI Response:\n', data.reply);
  } catch (e) {
    console.error('Local server error:', e.message);
  }
}

testLocalChat();
