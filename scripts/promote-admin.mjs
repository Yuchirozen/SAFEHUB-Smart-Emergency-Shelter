const SUPABASE_URL = 'https://nnnvmpljdafvxfuxzlmd.supabase.co';
const SUPABASE_ANON_KEY = 'YOUR_SUPABASE_SERVICE_ROLE_KEY';

async function updateAdmin() {
  console.log('Checking Supabase user_profiles for sankuritejesh123@gmail.com...');
  const res = await fetch(`${SUPABASE_URL}/rest/v1/user_profiles?email=eq.sankuritejesh123@gmail.com`, {
    headers: {
      'apikey': SUPABASE_ANON_KEY,
      'Authorization': `Bearer ${SUPABASE_ANON_KEY}`
    }
  });

  const users = await res.json();
  console.log('Found users:', users);

  if (users && users.length > 0) {
    for (const u of users) {
      console.log(`Promoting ${u.uid} to admin...`);
      const updateRes = await fetch(`${SUPABASE_URL}/rest/v1/user_profiles?uid=eq.${u.uid}`, {
        method: 'PATCH',
        headers: {
          'apikey': SUPABASE_ANON_KEY,
          'Authorization': `Bearer ${SUPABASE_ANON_KEY}`,
          'Content-Type': 'application/json',
          'Prefer': 'return=representation'
        },
        body: JSON.stringify({
          role: 'admin',
          approval_status: 'approved',
          updated_at: Date.now()
        })
      });
      console.log('Update result:', await updateRes.json());
    }
  } else {
    console.log('User not yet in Supabase table; will be auto-promoted on login via auth.ts code.');
  }
}

updateAdmin();
