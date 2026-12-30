const { DatabaseSync } = require('node:sqlite');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

class ShambaCoopStore {
  constructor(dbPath = path.join(__dirname, '..', 'data', 'coop.sqlite')) {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    this.db = new DatabaseSync(dbPath);
    this.db.exec('PRAGMA journal_mode = WAL;');
    this.db.exec('PRAGMA foreign_keys = ON;');
    this.initSchema();
  }

  initSchema() {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS farmers (
        id TEXT PRIMARY KEY,
        member_no TEXT NOT NULL UNIQUE,
        full_name TEXT NOT NULL,
        phone TEXT NOT NULL,
        route_zone TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS deliveries (
        id TEXT PRIMARY KEY,
        slip_no TEXT NOT NULL UNIQUE,
        member_no TEXT NOT NULL REFERENCES farmers(member_no),
        produce_type TEXT NOT NULL,
        weight_kg REAL NOT NULL,
        rate_per_kg REAL NOT NULL,
        gross_value REAL NOT NULL,
        cycle_month TEXT NOT NULL,
        timestamp TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS agrovet_deductions (
        id TEXT PRIMARY KEY,
        member_no TEXT NOT NULL REFERENCES farmers(member_no),
        item_name TEXT NOT NULL,
        amount REAL NOT NULL,
        cycle_month TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
    `);
  }

  registerFarmer({ memberNo, fullName, phone, routeZone }) {
    if (!memberNo || !fullName || !phone || !routeZone) {
      throw new Error('Missing required farmer registration fields');
    }
    const id = 'FRM-' + crypto.randomBytes(3).toString('hex').toUpperCase();
    const cleanNo = memberNo.trim().toUpperCase();
    this.db.prepare(
      'INSERT INTO farmers (id, member_no, full_name, phone, route_zone, created_at) VALUES (?, ?, ?, ?, ?, ?)'
    ).run(id, cleanNo, fullName.trim(), phone.trim(), routeZone.trim(), new Date().toISOString());
    return this.db.prepare('SELECT * FROM farmers WHERE id = ?').get(id);
  }

  recordDelivery({ slipNo, memberNo, produceType = 'Raw Milk', weightKg, ratePerKg = 52, cycleMonth }) {
    if (!slipNo || !memberNo || !(weightKg > 0) || !(ratePerKg > 0)) {
      throw new Error('Invalid delivery weight payload');
    }
    const cleanSlip = slipNo.trim().toUpperCase();
    const existing = this.db.prepare('SELECT * FROM deliveries WHERE slip_no = ?').get(cleanSlip);
    if (existing) return { delivery: existing, duplicate: true };

    const cleanNo = memberNo.trim().toUpperCase();
    const farmer = this.db.prepare('SELECT * FROM farmers WHERE member_no = ?').get(cleanNo);
    if (!farmer) throw new Error('Unknown farmer member number: ' + cleanNo);

    const grossValue = Number((Number(weightKg) * Number(ratePerKg)).toFixed(2));
    const month = cycleMonth || new Date().toISOString().slice(0, 7);
    const id = 'DLV-' + crypto.randomBytes(4).toString('hex').toUpperCase();
    const timestamp = new Date().toISOString();

    this.db.prepare(
      'INSERT INTO deliveries (id, slip_no, member_no, produce_type, weight_kg, rate_per_kg, gross_value, cycle_month, timestamp) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
    ).run(id, cleanSlip, cleanNo, produceType.trim(), Number(weightKg), Number(ratePerKg), grossValue, month, timestamp);

    return {
      delivery: this.db.prepare('SELECT * FROM deliveries WHERE id = ?').get(id),
      duplicate: false
    };
  }

  recordAgrovetDeduction({ memberNo, itemName, amount, cycleMonth }) {
    const cleanNo = (memberNo || '').trim().toUpperCase();
    const farmer = this.db.prepare('SELECT * FROM farmers WHERE member_no = ?').get(cleanNo);
    if (!farmer) throw new Error('Unknown farmer member number: ' + cleanNo);
    if (!itemName || !(amount > 0)) throw new Error('Invalid agrovet deduction');

    const month = cycleMonth || new Date().toISOString().slice(0, 7);
    const id = 'AGV-' + crypto.randomBytes(3).toString('hex').toUpperCase();
    this.db.prepare(
      'INSERT INTO agrovet_deductions (id, member_no, item_name, amount, cycle_month, created_at) VALUES (?, ?, ?, ?, ?, ?)'
    ).run(id, cleanNo, itemName.trim(), Number(amount), month, new Date().toISOString());
    return this.db.prepare('SELECT * FROM agrovet_deductions WHERE id = ?').get(id);
  }

  getMonthlyPayroll(cycleMonth) {
    const month = cycleMonth || new Date().toISOString().slice(0, 7);
    const farmers = this.db.prepare('SELECT * FROM farmers ORDER BY member_no ASC').all();
    const payroll = farmers.map((f) => {
      const deliv = this.db.prepare(
        'SELECT COALESCE(SUM(weight_kg), 0) AS totalKg, COALESCE(SUM(gross_value), 0) AS grossPay FROM deliveries WHERE member_no = ? AND cycle_month = ?'
      ).get(f.member_no, month);
      const ded = this.db.prepare(
        'SELECT COALESCE(SUM(amount), 0) AS totalDed FROM agrovet_deductions WHERE member_no = ? AND cycle_month = ?'
      ).get(f.member_no, month);
      const netPayable = Math.max(0, Number((deliv.grossPay - ded.totalDed).toFixed(2)));
      return {
        memberNo: f.member_no,
        fullName: f.full_name,
        phone: f.phone,
        routeZone: f.route_zone,
        totalKg: Number(deliv.totalKg.toFixed(2)),
        grossPay: Number(deliv.grossPay.toFixed(2)),
        agrovetDeductions: Number(ded.totalDed.toFixed(2)),
        netPayable
      };
    });

    const totalKgCollected = payroll.reduce((a, r) => a + r.totalKg, 0);
    const totalGrossValue = payroll.reduce((a, r) => a + r.grossPay, 0);
    const totalDeductions = payroll.reduce((a, r) => a + r.agrovetDeductions, 0);
    const totalNetMpesaB2C = payroll.reduce((a, r) => a + r.netPayable, 0);

    return {
      cycleMonth: month,
      kpis: {
        totalKgCollected: Number(totalKgCollected.toFixed(2)),
        totalGrossValue: Number(totalGrossValue.toFixed(2)),
        totalDeductions: Number(totalDeductions.toFixed(2)),
        totalNetMpesaB2C: Number(totalNetMpesaB2C.toFixed(2))
      },
      payroll,
      recentDeliveries: this.db.prepare('SELECT * FROM deliveries WHERE cycle_month = ? ORDER BY timestamp DESC LIMIT 15').all(month)
    };
  }
}

module.exports = { ShambaCoopStore };
