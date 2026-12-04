import test from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';

process.env.DB_PATH = ':memory:';
const { app, db } = await import('../server/index.js');

async function registerUser(role, suffix) {
  const res = await request(app).post('/api/auth/register').send({
    full_name: `${role} ${suffix}`,
    phone: `+23320000${suffix}`,
    email: `${role}-${suffix}@thessben.com`,
    password: 'password123',
    role
  });
  assert.equal(res.status, 201);
  return res.body;
}

test('attendant JWT shift lifecycle persists and returns current active shift', async () => {
  const attendant = await registerUser('attendant', '1001');
  const auth = { Authorization: `Bearer ${attendant.token}` };

  const before = await request(app).get('/api/shifts/current').set(auth);
  assert.equal(before.status, 200);
  assert.equal(before.body, null);

  const started = await request(app).post('/api/shifts/start').set(auth).send({ opening_cash: 300 });
  assert.equal(started.status, 201);
  assert.equal(started.body.attendant_id, attendant.user.id);

  const current = await request(app).get('/api/shifts/current').set(auth);
  assert.equal(current.status, 200);
  assert.equal(current.body.id, started.body.id);

  const ended = await request(app).post('/api/shifts/end').set(auth).send({ closing_cash: 450 });
  assert.equal(ended.status, 200);
  assert.ok(ended.body.ended_at);

  const after = await request(app).get('/api/shifts/current').set(auth);
  assert.equal(after.status, 200);
  assert.equal(after.body, null);
});

test('manager can view 7-day weekly report, add fuel products, and restock', async () => {
  const manager = await registerUser('manager', '2001');
  const customer = await registerUser('customer', '2002');
  const managerAuth = { Authorization: `Bearer ${manager.token}` };
  const customerAuth = { Authorization: `Bearer ${customer.token}` };

  const forbidden = await request(app).get('/api/reports/weekly').set(customerAuth);
  assert.equal(forbidden.status, 403);

  const weekly = await request(app).get('/api/reports/weekly').set(managerAuth);
  assert.equal(weekly.status, 200);
  assert.equal(weekly.body.length, 7);

  const created = await request(app).post('/api/products').set(managerAuth).send({
    name: 'Diesel',
    price_per_litre: 14.8,
    stock_litres: 50,
    low_stock_threshold: 100
  });
  assert.equal(created.status, 201);
  assert.equal(created.body.name, 'Diesel');
  assert.equal(created.body.low_stock, 1);

  const restocked = await request(app).post(`/api/products/${created.body.id}/restock`).set(managerAuth).send({ litres: 200 });
  assert.equal(restocked.status, 200);
  assert.equal(restocked.body.stock_litres, 250);
  assert.equal(restocked.body.low_stock, 0);
});

test('customer JWT isolates orders and loyalty wallet per user', async () => {
  const c1 = await registerUser('customer', '3001');
  const c2 = await registerUser('customer', '3002');

  const order = await request(app)
    .post('/api/orders')
    .set({ Authorization: `Bearer ${c1.token}` })
    .send({ product_id: 1, litres: 10, customer_email: c1.user.email });
  assert.equal(order.status, 201);
  assert.equal(order.body.customer_id, c1.user.id);

  const pay = await request(app)
    .post(`/api/orders/${order.body.id}/pay`)
    .set({ Authorization: `Bearer ${c1.token}` })
    .send({});
  assert.equal(pay.status, 200);
  assert.equal(pay.body.status, 'paid');

  const c1Orders = await request(app).get('/api/orders/mine').set({ Authorization: `Bearer ${c1.token}` });
  const c2Orders = await request(app).get('/api/orders/mine').set({ Authorization: `Bearer ${c2.token}` });
  assert.equal(c1Orders.body.length, 1);
  assert.equal(c2Orders.body.length, 0);

  const c1Wallet = await request(app).get('/api/loyalty/me').set({ Authorization: `Bearer ${c1.token}` });
  assert.equal(c1Wallet.status, 200);
  assert.ok(c1Wallet.body.account.points_balance > 0);
});
