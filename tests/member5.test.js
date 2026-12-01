import test from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';

process.env.DB_PATH = ':memory:';
const { app, db } = await import('../server/index.js');
const attendant = { 'x-role': 'attendant', 'x-user-id': 'test-attendant' };
const manager = { 'x-role': 'manager' };

test('full flow: order, pay, voucher, redeem, and report', async () => {
  await db.prepare('DELETE FROM sales').run(); await db.prepare('DELETE FROM orders').run(); await db.prepare('DELETE FROM shifts').run();
  await db.prepare('UPDATE products SET stock_litres = 5000').run();
  const order = await request(app).post('/api/orders').send({ product_id: 1, litres: 12.5, voucher_code: 'TEST-FLOW-001' });
  assert.equal(order.status, 201);
  const paid = await request(app).post(`/api/orders/${order.body.id}/pay`).send();
  assert.equal(paid.status, 200); assert.equal(paid.body.status, 'paid');
  const started = await request(app).post('/api/shifts/start').set(attendant).send({ opening_cash: 250 });
  assert.equal(started.status, 201);
  const redeemed = await request(app).post('/api/vouchers/redeem').set(attendant).send({ code: 'TEST-FLOW-001' });
  assert.equal(redeemed.status, 200); assert.equal(redeemed.body.success, true);
  const report = await request(app).get('/api/reports/daily').set(manager).query({ date: new Date().toISOString().slice(0, 10) });
  assert.equal(report.status, 200); assert.equal(report.body.transactions, 1); assert.equal(report.body.litres, 12.5);
  const product = db.prepare('SELECT stock_litres FROM products WHERE id = 1').get();
  assert.equal(product.stock_litres, 4987.5);
  const csv = await request(app).get('/api/reports/export.csv').set(manager);
  assert.equal(csv.status, 200); assert.match(csv.headers['content-type'], /text\/csv/); assert.match(csv.text, /TEST-FLOW-001|1,/);
});

test('walk-in sale and shift rules', async () => {
  await db.prepare('DELETE FROM sales').run(); await db.prepare('DELETE FROM shifts').run(); await db.prepare('UPDATE products SET stock_litres = 5000').run();
  const saleBeforeShift = await request(app).post('/api/sales/walk-in').set(attendant).send({ product_id: 1, litres: 5, payment_method: 'cash' });
  assert.equal(saleBeforeShift.status, 409);
  await request(app).post('/api/shifts/start').set(attendant).send({ opening_cash: 100 });
  const sale = await request(app).post('/api/sales/walk-in').set(attendant).send({ product_id: 1, litres: 5, payment_method: 'cash' });
  assert.equal(sale.status, 201); assert.equal(sale.body.amount, 77.5);
  const ended = await request(app).post('/api/shifts/end').set(attendant).send({ closing_cash: 177.5 });
  assert.equal(ended.status, 200); assert.ok(ended.body.ended_at);
});

test('expired voucher is rejected', async () => {
  await db.prepare('DELETE FROM sales').run(); await db.prepare('DELETE FROM shifts').run(); await db.prepare('DELETE FROM orders').run();
  await request(app).post('/api/shifts/start').set(attendant).send({});
  await request(app).post('/api/orders').send({ product_id: 1, litres: 2, voucher_code: 'EXPIRED-001', expires_at: '2020-01-01T00:00:00.000Z' });
  const expiredOrder = db.prepare("SELECT id FROM orders WHERE voucher_code='EXPIRED-001'").get();
  await request(app).post(`/api/orders/${expiredOrder.id}/pay`).send();
  const expired = await request(app).post('/api/vouchers/redeem').set(attendant).send({ code: 'EXPIRED-001' });
  assert.equal(expired.status, 410);
});
