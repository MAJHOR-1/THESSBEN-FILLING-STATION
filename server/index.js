import express from 'express';
import cors from 'cors';
import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const app = express();
app.use(cors());
app.use(express.json());

const db = new DatabaseSync(process.env.DB_PATH || 'station.db');
db.exec('PRAGMA foreign_keys = ON');
db.exec(`
CREATE TABLE IF NOT EXISTS shifts (id INTEGER PRIMARY KEY, attendant_id TEXT NOT NULL, started_at TEXT NOT NULL, ended_at TEXT, opening_cash REAL DEFAULT 0, closing_cash REAL);
CREATE TABLE IF NOT EXISTS products (id INTEGER PRIMARY KEY, name TEXT NOT NULL, price_per_litre REAL NOT NULL, stock_litres REAL DEFAULT 0);
CREATE TABLE IF NOT EXISTS orders (id INTEGER PRIMARY KEY, customer_id TEXT, product_id INTEGER, litres REAL NOT NULL, amount REAL NOT NULL, status TEXT DEFAULT 'pending', voucher_code TEXT UNIQUE, paid_at TEXT, redeemed_at TEXT, expires_at TEXT, created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS sales (id INTEGER PRIMARY KEY, shift_id INTEGER, order_id INTEGER, product_id INTEGER NOT NULL, litres REAL NOT NULL, amount REAL NOT NULL, payment_method TEXT CHECK(payment_method IN ('voucher','cash','momo')), created_at TEXT DEFAULT CURRENT_TIMESTAMP, FOREIGN KEY(shift_id) REFERENCES shifts(id), FOREIGN KEY(order_id) REFERENCES orders(id), FOREIGN KEY(product_id) REFERENCES products(id));
`);

const count = db.prepare('SELECT COUNT(*) AS n FROM products').get().n;
if (!count) db.prepare('INSERT INTO products (name, price_per_litre, stock_litres) VALUES (?, ?, ?)').run('Premium Petrol', 15.5, 5000);

const requireRole = role => (req, res, next) => {
  const roles = (req.headers['x-role'] || '').split(',').map(x => x.trim());
  if (!roles.includes(role) && role !== 'attendant') return res.status(403).json({ error: 'Forbidden' });
  next();
};
const activeShift = attendantId => db.prepare('SELECT * FROM shifts WHERE attendant_id = ? AND ended_at IS NULL ORDER BY id DESC LIMIT 1').get(attendantId);

app.post('/api/shifts/start', requireRole('attendant'), (req, res) => {
  const attendantId = req.headers['x-user-id'] || 'attendant-1';
  if (activeShift(attendantId)) return res.status(409).json({ error: 'Shift already active' });
  const result = db.prepare('INSERT INTO shifts (attendant_id, started_at, opening_cash) VALUES (?, ?, ?)').run(attendantId, new Date().toISOString(), Number(req.body.opening_cash || 0));
  res.status(201).json(db.prepare('SELECT * FROM shifts WHERE id = ?').get(result.lastInsertRowid));
});
app.post('/api/shifts/end', requireRole('attendant'), (req, res) => {
  const attendantId = req.headers['x-user-id'] || 'attendant-1';
  const shift = activeShift(attendantId);
  if (!shift) return res.status(404).json({ error: 'No active shift' });
  db.prepare('UPDATE shifts SET ended_at = ?, closing_cash = ? WHERE id = ?').run(new Date().toISOString(), Number(req.body.closing_cash || 0), shift.id);
  res.json(db.prepare('SELECT * FROM shifts WHERE id = ?').get(shift.id));
});

const stockService = {
  reduce(productId, litres) {
    const product = db.prepare('SELECT * FROM products WHERE id = ?').get(productId);
    if (!product) throw Object.assign(new Error('Product not found'), { status: 404 });
    if (product.stock_litres < litres) throw Object.assign(new Error('Insufficient stock'), { status: 409 });
    db.prepare('UPDATE products SET stock_litres = stock_litres - ? WHERE id = ?').run(litres, productId);
  }
};

app.post('/api/vouchers/redeem', requireRole('attendant'), (req, res) => {
  const attendantId = req.headers['x-user-id'] || 'attendant-1';
  const shift = activeShift(attendantId);
  if (!shift) return res.status(409).json({ error: 'Start a shift before redeeming vouchers' });
  const voucher = db.prepare('SELECT * FROM orders WHERE voucher_code = ?').get(req.body.code);
  if (!voucher) return res.status(404).json({ error: 'Voucher not found' });
  if (voucher.status !== 'paid') return res.status(409).json({ error: 'Voucher is not paid' });
  if (voucher.redeemed_at) return res.status(409).json({ error: 'Voucher already redeemed' });
  if (voucher.expires_at && new Date(voucher.expires_at) < new Date()) return res.status(410).json({ error: 'Voucher has expired' });
  try {
    stockService.reduce(voucher.product_id, voucher.litres);
    db.prepare('UPDATE orders SET status = ?, redeemed_at = ? WHERE id = ?').run('redeemed', new Date().toISOString(), voucher.id);
    const result = db.prepare('INSERT INTO sales (shift_id, order_id, product_id, litres, amount, payment_method) VALUES (?, ?, ?, ?, ?, ?)').run(shift.id, voucher.id, voucher.product_id, voucher.litres, voucher.amount, 'voucher');
    res.json({ success: true, sale_id: Number(result.lastInsertRowid) });
  } catch (error) { res.status(error.status || 500).json({ error: error.message }); }
});

app.post('/api/sales/walk-in', requireRole('attendant'), (req, res) => {
  const attendantId = req.headers['x-user-id'] || 'attendant-1';
  const shift = activeShift(attendantId);
  if (!shift) return res.status(409).json({ error: 'Start a shift before recording sales' });
  const litres = Number(req.body.litres), productId = Number(req.body.product_id), paymentMethod = req.body.payment_method;
  if (!litres || litres <= 0 || !['cash','momo'].includes(paymentMethod)) return res.status(400).json({ error: 'Invalid litres or payment method' });
  const product = db.prepare('SELECT * FROM products WHERE id = ?').get(productId);
  if (!product) return res.status(404).json({ error: 'Product not found' });
  try {
    stockService.reduce(productId, litres);
    const sale = db.prepare('INSERT INTO sales (shift_id, product_id, litres, amount, payment_method) VALUES (?, ?, ?, ?, ?)').run(shift.id, productId, litres, litres * product.price_per_litre, paymentMethod);
    res.status(201).json({ success: true, sale_id: Number(sale.lastInsertRowid), amount: litres * product.price_per_litre });
  } catch (error) { res.status(error.status || 500).json({ error: error.message }); }
});

// Seed endpoints let the full flow and demo be exercised without Member 1/2 servers.
app.post('/api/orders', (req, res) => {
  const product = db.prepare('SELECT * FROM products WHERE id = ?').get(req.body.product_id);
  if (!product) return res.status(404).json({ error: 'Product not found' });
  const litres = Number(req.body.litres), code = req.body.voucher_code || `VOU-${Date.now()}`;
  const result = db.prepare('INSERT INTO orders (customer_id, product_id, litres, amount, voucher_code, expires_at) VALUES (?, ?, ?, ?, ?, ?)').run(req.body.customer_id || 'customer', product.id, litres, litres * product.price_per_litre, code, req.body.expires_at || new Date(Date.now() + 86400000).toISOString());
  res.status(201).json(db.prepare('SELECT * FROM orders WHERE id = ?').get(result.lastInsertRowid));
});
app.post('/api/orders/:id/pay', (req, res) => {
  const order = db.prepare('SELECT * FROM orders WHERE id = ?').get(req.params.id);
  if (!order) return res.status(404).json({ error: 'Order not found' });
  db.prepare("UPDATE orders SET status = 'paid', paid_at = ? WHERE id = ?").run(new Date().toISOString(), order.id);
  res.json(db.prepare('SELECT * FROM orders WHERE id = ?').get(order.id));
});

const reportQuery = (where = '', params = []) => db.prepare(`SELECT SUM(s.litres) AS litres, SUM(s.amount) AS revenue, COUNT(*) AS transactions, p.name AS product FROM sales s LEFT JOIN products p ON p.id=s.product_id ${where} GROUP BY s.product_id`).all(...params);
app.get('/api/reports/daily', requireRole('manager'), (req, res) => {
  const date = req.query.date || new Date().toISOString().slice(0,10);
  res.json(db.prepare("SELECT SUM(litres) litres, SUM(amount) revenue, COUNT(*) transactions FROM sales WHERE date(created_at)=date(?)").get(date));
});
app.get('/api/reports/weekly', requireRole('manager'), (req, res) => {
  const data = db.prepare("SELECT date(created_at) date, SUM(litres) litres, SUM(amount) revenue, COUNT(*) transactions FROM sales WHERE created_at >= datetime('now','-7 days') GROUP BY date(created_at) ORDER BY date").all();
  res.json(data);
});
app.get('/api/reports/by-product', requireRole('manager'), (req, res) => res.json(reportQuery()));
app.get('/api/reports/export.csv', requireRole('manager'), (req, res) => {
  const rows = db.prepare('SELECT s.id, s.created_at, p.name product, s.litres, s.amount, s.payment_method FROM sales s JOIN products p ON p.id=s.product_id ORDER BY s.created_at').all();
  const csv = ['id,created_at,product,litres,amount,payment_method', ...rows.map(r => [r.id,r.created_at,r.product,r.litres,r.amount,r.payment_method].join(','))].join('\n');
  res.setHeader('Content-Type','text/csv').setHeader('Content-Disposition','attachment; filename="sales.csv"').send(csv);
});

app.get('/api/products', (req, res) => res.json(db.prepare('SELECT * FROM products').all()));
app.use(express.static(path.join(process.cwd(), 'dist')));
app.use((req, res, next) => { if (req.path.startsWith('/api')) return next(); res.sendFile(path.join(process.cwd(), 'dist', 'index.html')); });

export { app, db };
const entryFile = fileURLToPath(import.meta.url);
if (path.resolve(process.argv[1] || '') === path.resolve(entryFile)) app.listen(process.env.PORT || 3001, () => console.log('Server running on http://localhost:3001'));
