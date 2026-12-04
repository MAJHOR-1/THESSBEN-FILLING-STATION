import express from 'express';
import cors from 'cors';
import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { EventEmitter } from 'node:events';
import { randomInt, randomUUID } from 'node:crypto';
import jwt from 'jsonwebtoken';
import { loyaltyRules } from './config/loyaltyRules.js';
import { notifySms } from './notificationService.js';
import { FakePaymentGateway, PaystackPaymentGateway } from './paymentGateway.js';
import { requireAuth, requireRole as jwtRequireRole, hashPassword, verifyPassword, signToken, ROLES } from './auth.js';

const app = express();
app.use(cors());
app.use(express.json({ verify: (req, res, buffer) => { req.rawBody = buffer; } }));

const db = new DatabaseSync(process.env.DB_PATH || 'station.db');
db.exec('PRAGMA foreign_keys = ON');
db.exec(`
CREATE TABLE IF NOT EXISTS users (id TEXT PRIMARY KEY, full_name TEXT NOT NULL, phone TEXT, email TEXT NOT NULL UNIQUE, password_hash TEXT NOT NULL, role TEXT NOT NULL CHECK(role IN ('manager','attendant','customer')), created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS shifts (id INTEGER PRIMARY KEY, attendant_id TEXT NOT NULL, started_at TEXT NOT NULL, ended_at TEXT, opening_cash REAL DEFAULT 0, closing_cash REAL);
CREATE TABLE IF NOT EXISTS products (id INTEGER PRIMARY KEY, name TEXT NOT NULL, price_per_litre REAL NOT NULL, stock_litres REAL DEFAULT 0, low_stock_threshold REAL DEFAULT 100, low_stock INTEGER DEFAULT 0);
CREATE TABLE IF NOT EXISTS orders (id INTEGER PRIMARY KEY, customer_id TEXT, customer_phone TEXT, customer_email TEXT, product_id INTEGER, litres REAL NOT NULL, unit_price REAL, total_amount REAL, amount REAL NOT NULL, status TEXT DEFAULT 'pending', voucher_code TEXT UNIQUE, paid_at TEXT, redeemed_at TEXT, expires_at TEXT, created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS payments (id INTEGER PRIMARY KEY, order_id INTEGER NOT NULL, provider_reference TEXT NOT NULL UNIQUE, amount REAL NOT NULL, status TEXT NOT NULL, raw_payload TEXT, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, FOREIGN KEY(order_id) REFERENCES orders(id) ON DELETE CASCADE);
CREATE TABLE IF NOT EXISTS sales (id INTEGER PRIMARY KEY, shift_id INTEGER, order_id INTEGER, product_id INTEGER NOT NULL, litres REAL NOT NULL, amount REAL NOT NULL, payment_method TEXT CHECK(payment_method IN ('voucher','cash','momo')), created_at TEXT DEFAULT CURRENT_TIMESTAMP, FOREIGN KEY(shift_id) REFERENCES shifts(id), FOREIGN KEY(order_id) REFERENCES orders(id), FOREIGN KEY(product_id) REFERENCES products(id));
CREATE TABLE IF NOT EXISTS loyalty_accounts (user_id TEXT PRIMARY KEY, points_balance INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS loyalty_transactions (id INTEGER PRIMARY KEY, user_id TEXT NOT NULL, points INTEGER NOT NULL, reason TEXT NOT NULL, order_id INTEGER, created_at TEXT NOT NULL, FOREIGN KEY(user_id) REFERENCES loyalty_accounts(user_id));
CREATE UNIQUE INDEX IF NOT EXISTS loyalty_order_award ON loyalty_transactions(order_id) WHERE order_id IS NOT NULL AND reason = 'order_reward';
CREATE TABLE IF NOT EXISTS notifications (id INTEGER PRIMARY KEY, user_id TEXT NOT NULL, type TEXT NOT NULL, message TEXT NOT NULL, channel TEXT NOT NULL, status TEXT NOT NULL, provider_response TEXT, created_at TEXT NOT NULL);
`);

for (const [table, column] of [
  ['products', 'low_stock_threshold REAL DEFAULT 100'],
  ['products', 'low_stock INTEGER DEFAULT 0'],
  ['orders', 'customer_phone TEXT'],
  ['orders', 'customer_email TEXT'],
  ['orders', 'unit_price REAL'],
  ['orders', 'total_amount REAL']
]) {
  try { db.exec(`ALTER TABLE ${table} ADD COLUMN ${column}`); } catch (error) {
    if (!error.message.includes('duplicate column name')) throw error;
  }
}
db.exec('UPDATE orders SET total_amount = amount WHERE total_amount IS NULL');
db.exec('UPDATE orders SET unit_price = amount / litres WHERE unit_price IS NULL AND litres > 0');

let paymentGateway = process.env.PAYSTACK_SECRET_KEY
  ? new PaystackPaymentGateway()
  : new FakePaymentGateway();
export const setPaymentGateway = gateway => { paymentGateway = gateway; };

const count = db.prepare('SELECT COUNT(*) AS n FROM products').get().n;
if (!count) db.prepare('INSERT INTO products (name, price_per_litre, stock_litres) VALUES (?, ?, ?)').run('Premium Petrol', 15.5, 5000);

const requireRole = role => (req, res, next) => {
  if (req.headers.authorization?.startsWith('Bearer ')) {
    return requireAuth(req, res, () => jwtRequireRole(role)(req, res, next));
  }
  const roles = (req.headers['x-role'] || '').split(',').map(x => x.trim()).filter(Boolean);
  if (!roles.includes(role)) return res.status(403).json({ error: 'Forbidden' });
  req.user = { role, id: req.headers['x-user-id'] };
  next();
};

const resolveRequestUserId = (req, explicitId, fallback = 'customer-1') => {
  const header = req.headers.authorization;
  if (header?.startsWith('Bearer ')) {
    try {
      const payload = jwt.verify(header.slice(7), process.env.JWT_SECRET || 'development-secret');
      if (payload?.sub) return String(payload.sub);
    } catch { /* ignore invalid optional token and fall back */ }
  }
  return explicitId || req.headers['x-user-id'] || fallback;
};

const resolveAttendantId = req => req.user?.sub || req.user?.id || req.headers['x-user-id'] || 'attendant-1';

const activeShift = attendantId => db.prepare('SELECT * FROM shifts WHERE attendant_id = ? AND ended_at IS NULL ORDER BY id DESC LIMIT 1').get(attendantId);

export const domainEvents = new EventEmitter();
const applyPaidOrder = order => {
  if (!order.customer_id) return 0;
  const points = Math.floor(order.amount / loyaltyRules.pointsPerGhsUnit);
  if (points <= 0) return 0;
  db.exec('BEGIN IMMEDIATE');
  try {
    db.prepare('INSERT INTO loyalty_accounts (user_id, points_balance) VALUES (?, 0) ON CONFLICT(user_id) DO NOTHING').run(order.customer_id);
    const award = db.prepare("INSERT OR IGNORE INTO loyalty_transactions (user_id, points, reason, order_id, created_at) VALUES (?, ?, 'order_reward', ?, ?)").run(order.customer_id, points, order.id, new Date().toISOString());
    if (Number(award.changes) > 0) db.prepare('UPDATE loyalty_accounts SET points_balance = points_balance + ? WHERE user_id = ?').run(points, order.customer_id);
    db.exec('COMMIT');
    return Number(award.changes) > 0 ? points : 0;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
};

domainEvents.on('order.paid', async order => {
  applyPaidOrder(order);
  await notifySms(db, {
    userId: order.customer_id || 'customer',
    phone: order.customer_phone,
    type: 'voucher_ready',
    message: `Your filling station order is paid. Voucher: ${order.voucher_code || 'not issued'}`
  });
});

domainEvents.on('low_stock', async ({ product }) => {
  await notifySms(db, {
    userId: 'manager',
    phone: process.env.MANAGER_PHONE,
    type: 'low_stock',
    message: `Low stock alert: ${product.name} has ${product.stock_litres} litres remaining.`
  });
});

const setLowStock = productId => {
  const product = db.prepare('SELECT * FROM products WHERE id = ?').get(productId);
  if (!product) throw Object.assign(new Error('Product not found'), { status: 404 });
  const lowStock = product.stock_litres <= product.low_stock_threshold;
  if (lowStock && !product.low_stock) {
    db.prepare('UPDATE products SET low_stock = 1 WHERE id = ?').run(product.id);
    void publishEvent('low_stock', { product: { ...product, low_stock: 1 } }).catch(console.error);
  } else if (!lowStock && product.low_stock) {
    db.prepare('UPDATE products SET low_stock = 0 WHERE id = ?').run(product.id);
  }
};

async function publishEvent(eventName, payload) {
  await Promise.all(domainEvents.listeners(eventName).map(listener => listener(payload)));
}

app.get('/api/shifts/current', requireRole('attendant'), (req, res) => {
  res.json(activeShift(resolveAttendantId(req)) || null);
});

app.post('/api/shifts/start', requireRole('attendant'), (req, res) => {
  const attendantId = resolveAttendantId(req);
  if (activeShift(attendantId)) return res.status(409).json({ error: 'Shift already active' });
  const result = db.prepare('INSERT INTO shifts (attendant_id, started_at, opening_cash) VALUES (?, ?, ?)').run(attendantId, new Date().toISOString(), Number(req.body?.opening_cash || 0));
  res.status(201).json(db.prepare('SELECT * FROM shifts WHERE id = ?').get(result.lastInsertRowid));
});

app.get('/api/loyalty/me', (req, res) => {
  const userId = resolveRequestUserId(req, req.query.user_id, 'customer-1');
  const account = db.prepare('SELECT user_id, points_balance FROM loyalty_accounts WHERE user_id = ?').get(userId) || { user_id: userId, points_balance: 0 };
  const transactions = db.prepare('SELECT id, points, reason, order_id, created_at FROM loyalty_transactions WHERE user_id = ? ORDER BY created_at DESC, id DESC').all(userId);
  const notifications = db.prepare('SELECT id, type, message, channel, status, provider_response, created_at FROM notifications WHERE user_id = ? ORDER BY created_at DESC, id DESC LIMIT 50').all(userId);
  res.json({ account, transactions, notifications, redemption: loyaltyRules.redemption });
});

app.get('/api/notifications/me', (req, res) => {
  const userId = resolveRequestUserId(req, req.query.user_id, 'customer-1');
  res.json(db.prepare('SELECT id, type, message, channel, status, provider_response, created_at FROM notifications WHERE user_id = ? ORDER BY created_at DESC, id DESC LIMIT 50').all(userId));
});

app.post('/api/loyalty/redeem', (req, res) => {
  const userId = resolveRequestUserId(req, req.body?.user_id, 'customer-1');
  const { thresholdPoints, discountGhs } = loyaltyRules.redemption;
  db.exec('BEGIN IMMEDIATE');
  try {
    db.prepare('INSERT INTO loyalty_accounts (user_id, points_balance) VALUES (?, 0) ON CONFLICT(user_id) DO NOTHING').run(userId);
    const account = db.prepare('SELECT points_balance FROM loyalty_accounts WHERE user_id = ?').get(userId);
    if (account.points_balance < thresholdPoints) {
      db.exec('ROLLBACK');
      return res.status(409).json({ error: `You need ${thresholdPoints} points to redeem this discount`, points_balance: account.points_balance });
    }
    const now = new Date().toISOString();
    db.prepare('UPDATE loyalty_accounts SET points_balance = points_balance - ? WHERE user_id = ?').run(thresholdPoints, userId);
    db.prepare("INSERT INTO loyalty_transactions (user_id, points, reason, created_at) VALUES (?, ?, 'discount_redeemed', ?)").run(userId, -thresholdPoints, now);
    db.exec('COMMIT');
    const updated = db.prepare('SELECT points_balance FROM loyalty_accounts WHERE user_id = ?').get(userId);
    res.json({ success: true, discount_ghs: discountGhs, points_redeemed: thresholdPoints, points_balance: updated.points_balance });
  } catch (error) {
    db.exec('ROLLBACK');
    res.status(500).json({ error: 'Could not redeem loyalty points' });
  }
});

app.post('/api/stock/low-stock', (req, res) => {
  const productId = Number(req.body.product_id);
  const product = db.prepare('SELECT * FROM products WHERE id = ?').get(productId);
  if (!product) return res.status(404).json({ error: 'Product not found' });
  if (req.body.low_stock === false) {
    db.prepare('UPDATE products SET low_stock = 0 WHERE id = ?').run(productId);
    return res.json({ success: true, low_stock: false });
  }
  db.prepare('UPDATE products SET low_stock = 1 WHERE id = ?').run(productId);
  if (!product.low_stock) void publishEvent('low_stock', { product: { ...product, low_stock: 1 } }).catch(console.error);
  res.json({ success: true, low_stock: true });
});
app.post('/api/shifts/end', requireRole('attendant'), (req, res) => {
  const attendantId = resolveAttendantId(req);
  const shift = activeShift(attendantId);
  if (!shift) return res.status(404).json({ error: 'No active shift' });
  db.prepare('UPDATE shifts SET ended_at = ?, closing_cash = ? WHERE id = ?').run(new Date().toISOString(), Number(req.body?.closing_cash || 0), shift.id);
  res.json(db.prepare('SELECT * FROM shifts WHERE id = ?').get(shift.id));
});

const stockService = {
  reduce(productId, litres) {
    const product = db.prepare('SELECT * FROM products WHERE id = ?').get(productId);
    if (!product) throw Object.assign(new Error('Product not found'), { status: 404 });
    if (product.stock_litres < litres) throw Object.assign(new Error('Insufficient stock'), { status: 409 });
    db.prepare('UPDATE products SET stock_litres = stock_litres - ? WHERE id = ?').run(litres, productId);
    setLowStock(productId);
  }
};

app.post('/api/vouchers/redeem', requireRole('attendant'), (req, res) => {
  const attendantId = resolveAttendantId(req);
  const shift = activeShift(attendantId);
  if (!shift) return res.status(409).json({ error: 'Start a shift before redeeming vouchers' });
  const voucher = db.prepare('SELECT * FROM orders WHERE voucher_code = ?').get(req.body.code);
  if (!voucher) return res.status(404).json({ error: 'Voucher not found' });
  if (voucher.redeemed_at || voucher.status === 'redeemed') return res.status(409).json({ error: 'Voucher already redeemed' });
  if (voucher.status === 'expired' || (voucher.expires_at && new Date(voucher.expires_at) < new Date())) {
    db.prepare("UPDATE orders SET status = 'expired' WHERE id = ?").run(voucher.id);
    return res.status(410).json({ error: 'Voucher has expired' });
  }
  if (voucher.status !== 'paid') return res.status(409).json({ error: 'Voucher is not paid' });
  try {
    stockService.reduce(voucher.product_id, voucher.litres);
    db.prepare('UPDATE orders SET status = ?, redeemed_at = ? WHERE id = ?').run('redeemed', new Date().toISOString(), voucher.id);
    const result = db.prepare('INSERT INTO sales (shift_id, order_id, product_id, litres, amount, payment_method) VALUES (?, ?, ?, ?, ?, ?)').run(shift.id, voucher.id, voucher.product_id, voucher.litres, voucher.amount, 'voucher');
    res.json({ success: true, sale_id: Number(result.lastInsertRowid) });
  } catch (error) { res.status(error.status || 500).json({ error: error.message }); }
});

app.post('/api/sales/walk-in', requireRole('attendant'), (req, res) => {
  const attendantId = resolveAttendantId(req);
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

const voucherCharacters = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';
function generateVoucherCode() {
  for (let attempt = 0; attempt < 20; attempt += 1) {
    const code = Array.from({ length: 6 }, () => voucherCharacters[randomInt(voucherCharacters.length)]).join('');
    if (!db.prepare('SELECT 1 FROM orders WHERE voucher_code = ?').get(code)) return code;
  }
  throw new Error('Could not generate a unique voucher code');
}

function settlePayment(reference, verification, rawPayload) {
  const payment = db.prepare('SELECT * FROM payments WHERE provider_reference = ?').get(reference);
  if (!payment) throw Object.assign(new Error('Payment not found'), { status: 404 });
  if (verification.reference !== reference) throw Object.assign(new Error('Payment reference does not match'), { status: 400 });
  if (!verification.success) return { success: false, order: db.prepare('SELECT * FROM orders WHERE id = ?').get(payment.order_id) };
  if (Number.isFinite(verification.amount) && Math.round(payment.amount * 100) !== verification.amount) {
    throw Object.assign(new Error('Payment amount does not match the order'), { status: 400 });
  }

  db.exec('BEGIN IMMEDIATE');
  try {
    const currentPayment = db.prepare('SELECT * FROM payments WHERE id = ?').get(payment.id);
    const currentOrder = db.prepare('SELECT * FROM orders WHERE id = ?').get(payment.order_id);
    if (!currentPayment || !currentOrder) throw new Error('Payment or order no longer exists');
    const alreadyProcessed = currentPayment.status === 'success' || currentOrder.status === 'paid' || currentOrder.status === 'redeemed';
    db.prepare('UPDATE payments SET status = ?, raw_payload = ? WHERE id = ?').run('success', JSON.stringify(rawPayload), payment.id);
    if (!alreadyProcessed) {
      const voucherCode = currentOrder.voucher_code || generateVoucherCode();
      db.prepare("UPDATE orders SET status = 'paid', voucher_code = ?, paid_at = ? WHERE id = ? AND status = 'pending'")
        .run(voucherCode, new Date().toISOString(), currentOrder.id);
    }
    db.exec('COMMIT');
    const order = db.prepare('SELECT * FROM orders WHERE id = ?').get(payment.order_id);
    if (!alreadyProcessed && order.status === 'paid') void publishEvent('order.paid', order).catch(console.error);
    return { success: true, order, already_processed: alreadyProcessed };
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

function getPaymentReturnUrl(req) {
  if (process.env.PAYMENT_CALLBACK_URL) return process.env.PAYMENT_CALLBACK_URL;
  const origin = process.env.APP_URL || `${req.protocol}://${req.get('host')}`;
  return `${origin}/?payment=return`;
}

app.post('/api/orders', (req, res) => {
  const productId = Number(req.body.product_id);
  const litres = Number(req.body.litres);
  if (!Number.isInteger(productId) || !Number.isFinite(litres) || litres <= 0) {
    return res.status(400).json({ error: 'A valid product and positive litres amount are required' });
  }
  const product = db.prepare('SELECT * FROM products WHERE id = ?').get(productId);
  if (!product) return res.status(404).json({ error: 'Product not found' });
  if (paymentGateway instanceof PaystackPaymentGateway && !req.body.customer_email) {
    return res.status(400).json({ error: 'An email address is required for Paystack checkout' });
  }
  const totalAmount = litres * product.price_per_litre;
  const customerId = resolveRequestUserId(req, req.body.customer_id, 'customer');
  const result = db.prepare(`
    INSERT INTO orders (customer_id, customer_phone, customer_email, product_id, litres, unit_price, total_amount, amount, voucher_code, expires_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    customerId,
    req.body.customer_phone || null,
    req.body.customer_email || null,
    product.id,
    litres,
    product.price_per_litre,
    totalAmount,
    totalAmount,
    req.body.voucher_code || null,
    req.body.expires_at || new Date(Date.now() + 86400000).toISOString()
  );
  res.status(201).json(db.prepare('SELECT * FROM orders WHERE id = ?').get(result.lastInsertRowid));
});

app.get('/api/orders/mine', (req, res) => {
  const customerId = resolveRequestUserId(req, req.query.user_id, 'customer');
  const orders = db.prepare(`
    SELECT o.*, p.name AS product_name,
      (SELECT status FROM payments WHERE order_id = o.id ORDER BY id DESC LIMIT 1) AS payment_status,
      (SELECT provider_reference FROM payments WHERE order_id = o.id ORDER BY id DESC LIMIT 1) AS provider_reference
    FROM orders o LEFT JOIN products p ON p.id = o.product_id
    WHERE o.customer_id = ? ORDER BY o.created_at DESC, o.id DESC
  `).all(customerId);
  res.json(orders);
});

app.post('/api/orders/:id/pay', async (req, res) => {
  const order = db.prepare('SELECT * FROM orders WHERE id = ?').get(req.params.id);
  if (!order) return res.status(404).json({ error: 'Order not found' });
  if (order.status !== 'pending') return res.json(order);
  if (paymentGateway instanceof PaystackPaymentGateway && !order.customer_email) {
    return res.status(400).json({ error: 'An email address is required for Paystack checkout' });
  }
  const existingPayment = db.prepare("SELECT * FROM payments WHERE order_id = ? AND status = 'pending' ORDER BY id DESC LIMIT 1").get(order.id);
  if (existingPayment) {
    let raw = {};
    try { raw = JSON.parse(existingPayment.raw_payload || '{}'); } catch (error) { return res.status(500).json({ error: 'Stored payment data is invalid' }); }
    return res.json({ ...order, payment_status: existingPayment.status, provider_reference: existingPayment.provider_reference, authorization_url: raw.authorization_url || null });
  }

  const reference = `order-${order.id}-${randomUUID()}`;
  try {
    const initialized = await paymentGateway.initializeTransaction({
      email: order.customer_email || `${order.customer_id || 'customer'}@example.com`,
      amount: order.total_amount ?? order.amount,
      reference,
      callback_url: getPaymentReturnUrl(req),
      metadata: { order_id: order.id, customer_id: order.customer_id }
    });
    const providerReference = initialized.reference || reference;
    db.prepare('INSERT INTO payments (order_id, provider_reference, amount, status, raw_payload) VALUES (?, ?, ?, ?, ?)')
      .run(order.id, providerReference, order.total_amount ?? order.amount, 'pending', JSON.stringify({ ...initialized.raw_payload, authorization_url: initialized.authorization_url }));

    if (initialized.status === 'success') {
      const verification = await paymentGateway.verifyTransaction(providerReference);
      const result = settlePayment(providerReference, verification, verification.raw_payload);
      return res.json(result.order);
    }
    return res.json({
      ...order,
      payment_status: 'pending',
      provider_reference: providerReference,
      authorization_url: initialized.authorization_url || null
    });
  } catch (error) {
    console.error('Payment initialization failed:', error);
    return res.status(502).json({ error: 'Could not initialize payment' });
  }
});

async function verifyAndSettle(reference) {
  const payment = db.prepare('SELECT * FROM payments WHERE provider_reference = ?').get(reference);
  if (!payment) throw Object.assign(new Error('Payment not found'), { status: 404 });
  const verification = await paymentGateway.verifyTransaction(reference);
  return settlePayment(reference, verification, verification.raw_payload);
}

app.get('/api/payments/verify', async (req, res) => {
  if (typeof req.query.reference !== 'string' || !req.query.reference) return res.status(400).json({ error: 'Payment reference is required' });
  try {
    const result = await verifyAndSettle(req.query.reference);
    if (!result.success) return res.status(409).json({ error: 'Payment has not completed', order: result.order });
    res.json(result.order);
  } catch (error) {
    console.error('Payment verification failed:', error);
    res.status(error.status || 502).json({ error: error.status ? error.message : 'Could not verify payment' });
  }
});

app.post('/api/payments/webhook', async (req, res) => {
  const signature = req.get('x-paystack-signature') || '';
  if (!paymentGateway.verifyWebhookSignature(req.rawBody, signature)) {
    return res.status(401).json({ error: 'Invalid payment signature' });
  }
  if (req.body.event !== 'charge.success') return res.json({ received: true });
  const reference = req.body.data && req.body.data.reference;
  if (typeof reference !== 'string' || !reference) return res.status(400).json({ error: 'Payment reference is missing' });
  try {
    const result = await verifyAndSettle(reference);
    if (!result.success) return res.status(409).json({ error: 'Payment has not completed' });
    res.json({ received: true, already_processed: result.already_processed });
  } catch (error) {
    console.error('Payment webhook processing failed:', error);
    res.status(error.status || 502).json({ error: error.status ? error.message : 'Could not process payment webhook' });
  }
});

const reportQuery = (where = '', params = []) => db.prepare(`SELECT SUM(s.litres) AS litres, SUM(s.amount) AS revenue, COUNT(*) AS transactions, p.name AS product FROM sales s LEFT JOIN products p ON p.id=s.product_id ${where} GROUP BY s.product_id`).all(...params);
app.get('/api/reports/daily', requireRole('manager'), (req, res) => {
  const date = req.query.date || new Date().toISOString().slice(0,10);
  res.json(db.prepare("SELECT SUM(litres) litres, SUM(amount) revenue, COUNT(*) transactions FROM sales WHERE date(created_at)=date(?)").get(date));
});
app.get('/api/reports/weekly', requireRole('manager'), (req, res) => {
  const rows = db.prepare(`
    SELECT date(created_at) AS date,
      COALESCE(SUM(litres), 0) AS litres,
      COALESCE(SUM(amount), 0) AS revenue,
      COUNT(*) AS transactions
    FROM sales
    WHERE date(created_at) >= date('now', '-6 days')
    GROUP BY date(created_at)
    ORDER BY date(created_at)
  `).all();
  const byDate = new Map(rows.map(r => [r.date, r]));
  const result = [];
  for (let i = 6; i >= 0; i -= 1) {
    const d = new Date(Date.now() - i * 86400000).toISOString().slice(0, 10);
    result.push(byDate.get(d) || { date: d, litres: 0, revenue: 0, transactions: 0 });
  }
  res.json(result);
});
app.get('/api/reports/by-product', requireRole('manager'), (req, res) => res.json(reportQuery()));
app.get('/api/reports/export.csv', requireRole('manager'), (req, res) => {
  const rows = db.prepare('SELECT s.id, s.created_at, p.name product, s.litres, s.amount, s.payment_method FROM sales s JOIN products p ON p.id=s.product_id ORDER BY s.created_at').all();
  const csv = ['id,created_at,product,litres,amount,payment_method', ...rows.map(r => [r.id,r.created_at,r.product,r.litres,r.amount,r.payment_method].join(','))].join('\n');
  res.setHeader('Content-Type','text/csv').setHeader('Content-Disposition','attachment; filename="sales.csv"').send(csv);
});

app.get('/api/products', (req, res) => res.json(db.prepare('SELECT * FROM products').all()));
app.post('/api/products', requireRole('manager'), (req, res) => {
  const name = String(req.body.name || '').trim();
  const pricePerLitre = Number(req.body.price_per_litre);
  const stockLitres = Number(req.body.stock_litres ?? 0);
  const threshold = Number(req.body.low_stock_threshold ?? 100);
  if (!name || !Number.isFinite(pricePerLitre) || pricePerLitre <= 0 || !Number.isFinite(stockLitres) || stockLitres < 0) {
    return res.status(400).json({ error: 'Valid name, positive price_per_litre, and non-negative stock_litres are required' });
  }
  const result = db.prepare('INSERT INTO products (name, price_per_litre, stock_litres, low_stock_threshold) VALUES (?, ?, ?, ?)')
    .run(name, pricePerLitre, stockLitres, threshold);
  setLowStock(Number(result.lastInsertRowid));
  res.status(201).json(db.prepare('SELECT * FROM products WHERE id = ?').get(result.lastInsertRowid));
});
app.post('/api/products/:id/restock', requireRole('manager'), (req, res) => {
  const productId = Number(req.params.id);
  const litres = Number(req.body.litres);
  if (!Number.isFinite(litres) || litres <= 0) return res.status(400).json({ error: 'Positive litres amount is required' });
  const product = db.prepare('SELECT * FROM products WHERE id = ?').get(productId);
  if (!product) return res.status(404).json({ error: 'Product not found' });
  db.prepare('UPDATE products SET stock_litres = stock_litres + ? WHERE id = ?').run(litres, productId);
  setLowStock(productId);
  res.json(db.prepare('SELECT * FROM products WHERE id = ?').get(productId));
});

app.post('/api/auth/register', async (req, res) => {
  const { full_name, phone, email, password, role = 'customer' } = req.body;
  if (!full_name || !email || !password) return res.status(400).json({ error: 'full_name, email and password are required' });
  if (password.length < 8) return res.status(400).json({ error: 'Password must be at least 8 characters' });
  if (!/^\S+@\S+\.\S+$/.test(email)) return res.status(400).json({ error: 'Valid email is required' });
  if (!ROLES.includes(role)) return res.status(400).json({ error: 'Invalid role' });
  try {
    const id = crypto.randomUUID();
    const password_hash = await hashPassword(password);
    db.prepare('INSERT INTO users (id, full_name, phone, email, password_hash, role) VALUES (?, ?, ?, ?, ?, ?)')
      .run(id, full_name.trim(), phone?.trim() || null, email.trim().toLowerCase(), password_hash, role);
    const user = db.prepare('SELECT id, full_name, phone, email, role, created_at FROM users WHERE id = ?').get(id);
    res.status(201).json({ token: signToken(user), user });
  } catch (error) {
    if (error.message?.includes('UNIQUE constraint failed')) return res.status(409).json({ error: 'Email or phone already registered' });
    res.status(500).json({ error: 'Registration failed' });
  }
});

app.post('/api/auth/login', async (req, res) => {
  const { email, password } = req.body;
  if (!email || !password) return res.status(400).json({ error: 'Email and password are required' });
  const user = db.prepare('SELECT * FROM users WHERE email = ?').get(email.trim().toLowerCase());
  if (!user || !(await verifyPassword(password, user.password_hash))) return res.status(401).json({ error: 'Invalid email or password' });
  const publicUser = { id: user.id, full_name: user.full_name, phone: user.phone, email: user.email, role: user.role, created_at: user.created_at };
  res.json({ token: signToken(publicUser), user: publicUser });
});

app.get('/api/auth/me', requireAuth, (req, res) => {
  const user = db.prepare('SELECT id, full_name, phone, email, role, created_at FROM users WHERE id = ?').get(req.user.sub);
  if (!user) return res.status(404).json({ error: 'User not found' });
  res.json(user);
});

app.use(express.static(path.join(process.cwd(), 'dist')));
app.use((req, res, next) => {
  if (req.path.startsWith('/api')) return res.status(404).json({ error: 'API route not found' });
  res.sendFile(path.join(process.cwd(), 'dist', 'index.html'));
});

export { app, db };
const entryFile = fileURLToPath(import.meta.url);
if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(entryFile)) {
  app.listen(process.env.PORT || 3001, () => console.log(`Server running on http://localhost:${process.env.PORT || 3001}`));
}
