// scripts/test-api.mjs
const BASE = 'http://127.0.0.1:8788';

async function run() {
  const cal = await fetch(`${BASE}/api/calendar?year=2026&month=6`).then((r) => r.json());
  console.log('Calendar:', cal.earliestBookable, 'reservations:', cal.reservations.length);

  const stl = new TextEncoder().encode('solid test\nendsolid test');
  const init = await fetch(`${BASE}/api/upload/initiate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ filename: 'test.stl', size: stl.byteLength }),
  }).then((r) => r.json());
  console.log('Initiate:', init);

  const uploaded = await fetch(
    `${BASE}/api/upload/simple?r2Key=${encodeURIComponent(init.r2Key)}&filename=test.stl`,
    { method: 'PUT', body: stl }
  ).then((r) => r.json());
  console.log('Uploaded:', uploaded);

  const reservation = await fetch(`${BASE}/api/reservations`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      homeroom: '203',
      student_number: 15,
      student_name: 'テスト太郎',
      title: '_⚙球場⚙',
      purpose: 'club',
      print_scale: 'small',
      desired_date: cal.earliestBookable,
      stl_r2_key: uploaded.r2Key,
      stl_filename: uploaded.filename,
      stl_size_bytes: uploaded.size,
    }),
  }).then((r) => r.json());
  console.log('Reservation:', reservation);

  const loginRes = await fetch(`${BASE}/api/admin/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ password: 'admin123' }),
  });
  const cookie = loginRes.headers.get('set-cookie');
  console.log('Login:', loginRes.status, cookie ? 'cookie ok' : 'no cookie');

  const admin = await fetch(`${BASE}/api/admin/reservations`, {
    headers: { Cookie: cookie.split(';')[0] },
  }).then((r) => r.json());
  console.log('Admin reservations:', admin.reservations.length);

  const avail = await fetch(
    `${BASE}/api/calendar/availability?date=${cal.earliestBookable}&scale=small`
  ).then((r) => r.json());
  console.log('Availability after booking:', avail);

  console.log('All tests passed');
}

run().catch((err) => {
  console.error('Test failed:', err);
  process.exit(1);
});
