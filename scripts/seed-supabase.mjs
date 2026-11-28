const SUPABASE_URL = 'https://nnnvmpljdafvxfuxzlmd.supabase.co';
const SUPABASE_ANON_KEY = 'YOUR_SUPABASE_SERVICE_ROLE_KEY';

const SEED_SHELTERS = [
  {
    id: 'shelter_blr_01',
    name: 'Kanteerava Indoor Stadium Relief Centre',
    address: 'Kasturba Road, Sampangi Rama Nagara, Bengaluru, Karnataka 560001',
    lat: 12.9698,
    lng: 77.5926,
    capacity: 650,
    current_occupancy: 312,
    status: 'available',
    verification_status: 'verified',
    medical_available: true,
    contact_phone: '+91 80 2221 4455',
    facilities: ['medical', 'food', 'water', 'power', 'wifi', 'wheelchair_accessible'],
    description: 'Central Bengaluru multi-purpose relief hub with medical isolation unit, baby care zone, and emergency power generators.',
    created_at: Date.now() - 86400000,
    updated_at: Date.now()
  },
  {
    id: 'shelter_blr_02',
    name: 'Koramangala Indoor Stadium Emergency Shelter',
    address: '80 Feet Road, 6th Block, Koramangala, Bengaluru, Karnataka 560095',
    lat: 12.9352,
    lng: 77.6245,
    capacity: 400,
    current_occupancy: 288,
    status: 'near_capacity',
    verification_status: 'verified',
    medical_available: true,
    contact_phone: '+91 80 2553 1122',
    facilities: ['food', 'water', 'power', 'cots', 'children_area'],
    description: 'South-East Bengaluru flood response shelter serving Koramangala, HSR Layout, and Ejipura sectors.',
    created_at: Date.now() - 43200000,
    updated_at: Date.now()
  },
  {
    id: 'shelter_blr_03',
    name: 'Indiranagar Community Hall Refuge',
    address: '100 Feet Road, HAL 2nd Stage, Indiranagar, Bengaluru, Karnataka 560038',
    lat: 12.9784,
    lng: 77.6408,
    capacity: 250,
    current_occupancy: 95,
    status: 'available',
    verification_status: 'verified',
    medical_available: false,
    contact_phone: '+91 80 2521 8899',
    facilities: ['food', 'water', 'power', 'blankets'],
    description: 'Community relief space serving Indiranagar, Domlur, and Ulsoor evacuees.',
    created_at: Date.now() - 36000000,
    updated_at: Date.now()
  },
  {
    id: 'shelter_blr_04',
    name: 'Whitefield TTMC Flood Evacuation Camp',
    address: 'ITPL Main Road, Whitefield, Bengaluru, Karnataka 560066',
    lat: 12.9698,
    lng: 77.7499,
    capacity: 500,
    current_occupancy: 485,
    status: 'critical',
    verification_status: 'verified',
    medical_available: true,
    contact_phone: '+91 80 2841 3344',
    facilities: ['medical', 'food', 'water', 'power', 'ambulance_bay'],
    description: 'East corridor flood relief hub directly adjacent to Bellandur/Varthur lake catchment.',
    created_at: Date.now() - 18000000,
    updated_at: Date.now()
  }
];

async function seed() {
  console.log('Seeding shelters to Supabase REST endpoint...');
  const res = await fetch(`${SUPABASE_URL}/rest/v1/shelters`, {
    method: 'POST',
    headers: {
      'apikey': SUPABASE_ANON_KEY,
      'Authorization': `Bearer ${SUPABASE_ANON_KEY}`,
      'Content-Type': 'application/json',
      'Prefer': 'resolution=merge-duplicates,return=representation'
    },
    body: JSON.stringify(SEED_SHELTERS)
  });

  const responseText = await res.text();
  console.log('HTTP Status:', res.status);
  console.log('Response:', responseText);

  // Read back
  const getRes = await fetch(`${SUPABASE_URL}/rest/v1/shelters?select=id,name,capacity,current_occupancy`, {
    headers: {
      'apikey': SUPABASE_ANON_KEY,
      'Authorization': `Bearer ${SUPABASE_ANON_KEY}`
    }
  });
  const data = await getRes.json();
  console.log('\nRetrieved from Supabase table:', data);
}

seed();
