const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { ShambaCoopStore } = require('./store');

function seedSandbox(store) {
  if (store.db.prepare('SELECT COUNT(*) AS c FROM farmers').get().c > 0) return;
  const month = new Date().toISOString().slice(0, 7);

  store.registerFarmer({ memberNo: 'F-101', fullName: 'Joseph Karanja', phone: '254712445566', routeZone: 'Githunguri Route A' });
  store.registerFarmer({ memberNo: 'F-102', fullName: 'Mary Wambui', phone: '254723667788', routeZone: 'Ruiru East Route B' });
  store.registerFarmer({ memberNo: 'F-103', fullName: 'Stephen Gitau', phone: '254734889900', routeZone: 'Kiambu Central Route A' });

  store.recordDelivery({ slipNo: 'WGH-9001', memberNo: 'F-101', produceType: 'Raw Milk (Grade A)', weightKg: 145.5, ratePerKg: 52, cycleMonth: month });
  store.recordDelivery({ slipNo: 'WGH-9002', memberNo: 'F-102', produceType: 'Raw Milk (Grade A)', weightKg: 210.0, ratePerKg: 52, cycleMonth: month });
  store.recordDelivery({ slipNo: 'WGH-9003', memberNo: 'F-103', produceType: 'AA Coffee Cherry', weightKg: 95.0, ratePerKg: 88, cycleMonth: month });

  store.recordAgrovetDeduction({ memberNo: 'F-101', itemName: 'Dairy Meal 70kg Bag', amount: 2850, cycleMonth: month });
  store.recordAgrovetDeduction({ memberNo: 'F-102', itemName: 'Mineral Lick & Dewormer', amount: 1400, cycleMonth: month });
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (chunk) => { raw += chunk; });
    req.on('end', () => {
      try { resolve(raw ? JSON.parse(raw) : {}); }
      catch { reject(new Error('Invalid JSON')); }
    });
  });
}

function sendJson(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(data));
}

function createApp(store) {
  return http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://' + req.headers.host);
    try {
      if (req.method === 'GET' && url.pathname === '/') {
        const html = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        return res.end(html);
      }
      if (req.method === 'GET' && url.pathname === '/api/payroll') {
        const month = url.searchParams.get('month') || new Date().toISOString().slice(0, 7);
        return sendJson(res, 200, store.getMonthlyPayroll(month));
      }
      if (req.method === 'POST' && url.pathname === '/api/deliveries') {
        return sendJson(res, 201, store.recordDelivery(await readJson(req)));
      }
      if (req.method === 'POST' && url.pathname === '/api/deductions') {
        return sendJson(res, 201, { deduction: store.recordAgrovetDeduction(await readJson(req)) });
      }
      if (req.method === 'GET' && url.pathname === '/api/export/mpesa-b2c.csv') {
        const month = url.searchParams.get('month') || new Date().toISOString().slice(0, 7);
        const data = store.getMonthlyPayroll(month);
        const lines = [
          'MemberNo,FarmerName,MpesaPhone,TotalKg,GrossKES,AgrovetDeductionKES,NetMpesaB2CPayoutKES',
          ...data.payroll.map((p) => p.memberNo + ',"' + p.fullName + '",' + p.phone + ',' + p.totalKg + ',' + p.grossPay + ',' + p.agrovetDeductions + ',' + p.netPayable)
        ];
        res.writeHead(200, {
          'Content-Type': 'text/csv',
          'Content-Disposition': 'attachment; filename="mpesa-b2c-payroll-' + month + '.csv"'
        });
        return res.end(lines.join('\n'));
      }
      if (req.method === 'POST' && url.pathname === '/api/admin/backup') {
      const dir = path.join(process.cwd(), 'data', 'backups');
      fs.mkdirSync(dir, { recursive: true });
      const file = path.join(dir, `shamba-coop-${Date.now()}.sqlite`);
      store.db.exec(`VACUUM INTO '${file.replace(/'/g, "''")}'`);
      return sendJson(res, 201, { ok: true, filename: path.basename(file), bytes: fs.statSync(file).size });
    }
    if (req.method === 'POST' && url.pathname === '/api/demo/seed') {
      seedSandbox(store);
      return sendJson(res, 200, { ok: true, seededAt: new Date().toISOString() });
    }
    sendJson(res, 404, { error: 'Not Found' });
    } catch (err) {
      sendJson(res, 400, { error: err.message });
    }
  });
}

if (require.main === module) {
  const store = new ShambaCoopStore();
  seedSandbox(store);
  const port = process.env.PORT || 3005;
  createApp(store).listen(port, () => {
    console.log('ShambaCoop KE running on http://localhost:' + port);
  });
}

module.exports = { createApp, seedSandbox };
