import { DatabaseSync } from 'node:sqlite';
import bcrypt from 'bcryptjs';
import crypto from 'node:crypto';

const db = new DatabaseSync(process.env.DB_PATH || 'station.db');
db.exec(`CREATE TABLE IF NOT EXISTS users (id TEXT PRIMARY KEY, full_name TEXT NOT NULL, phone TEXT, email TEXT NOT NULL UNIQUE, password_hash TEXT NOT NULL, role TEXT NOT NULL CHECK(role IN ('manager','attendant','customer')), created_at TEXT DEFAULT CURRENT_TIMESTAMP)`);

const users = [
  ['Manager User', '+233200000001', 'manager@thessben.com', 'manager', 'manager123'],
  ['Attendant User', '+233200000002', 'attendant@thessben.com', 'attendant', 'attendant123'],
  ['Customer User', '+233200000003', 'customer@thessben.com', 'customer', 'customer123']
];

for (const [fullName, phone, email, role, password] of users) {
  const existing = db.prepare('SELECT id FROM users WHERE email = ?').get(email);
  if (!existing) {
    db.prepare('INSERT INTO users (id, full_name, phone, email, password_hash, role) VALUES (?, ?, ?, ?, ?, ?)')
      .run(crypto.randomUUID(), fullName, phone, email, await bcrypt.hash(password, 12), role);
  }
}
console.log('Seeded manager, attendant and customer accounts');
