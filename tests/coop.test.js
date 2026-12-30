const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { ShambaCoopStore } = require('../src/store');
const { createApp, seedSandbox } = require('../src/server');
test('ShambaCoop KE end-to-end delivery weigh-in, agrovet offset & net M-Pesa B2C payroll', async () => {
const testDb = path.join(__dirname, 'test-' + Date.now() + '.sqlite');
const store = new ShambaCoopStore(testDb);
seedSandbox(store);
const app = createApp(store);
await new Promise((resolve) => app.listen(0, resolve));
const baseUrl = 'http://127.0.0.1:' + app.address().port;
const month = new Date().toISOString().slice(0, 7);
try {
// 1. Verify seeded payroll: F-101 (145.5*52 = 7566 - 2850 = 4716 net)
let res = await fetch(baseUrl + '/api/payroll?month=' + month);
let data = await res.json();
const f101 = data.payroll.find(p => p.memberNo === 'F-101');
assert.equal(f101.grossPay, 7566);
assert.equal(f101.netPayable, 4716);
// 2. Post new morning delivery for F-101 (+50 kg @ 52 = +2,600 KES -> 7,316 KES net)
const delRes = await fetch(baseUrl + '/api/deliveries', {
method: 'POST',
headers: { 'Content-Type': 'application/json' },
body: JSON.stringify({
slipNo: 'WGH-9099',
memberNo: 'F-101',
produceType: 'Raw Milk (Grade A)',
weightKg: 50,
ratePerKg: 52,
cycleMonth: month
})
});
assert.equal(delRes.status, 201);
res = await fetch(baseUrl + '/api/payroll?month=' + month);
data = await res.json();
assert.equal(data.payroll.find(p => p.memberNo === 'F-101').netPayable, 7316);
// 3. Verify M-Pesa B2C CSV export
const csvRes = await fetch(baseUrl + '/api/export/mpesa-b2c.csv?month=' + month);
assert.equal(csvRes.status, 200);
const csvText = await csvRes.text();
assert.ok(csvText.includes('F-101,"Joseph Karanja",254712445566,195.5,10166,2850,7316'));
} finally {
store.db.close();
app.close();
for (const suffix of ['', '-wal', '-shm']) {
if (fs.existsSync(testDb + suffix)) fs.unlinkSync(testDb + suffix);
}
}
});
