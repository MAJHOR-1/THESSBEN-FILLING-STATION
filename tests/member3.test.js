import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import request from 'supertest';

process.env.DB_PATH = ':memory:';
const { app, db, setPaymentGateway } = await import('../server/index.js');
const { FakePaymentGateway } = await import('../server/paymentGateway.js');
const webhookSecret = 'member3-test-secret';
setPaymentGateway(new FakePaymentGateway({ webhookSecret, autoConfirm: false }));

test('orders calculate totals and are listed only for their customer', async () => {
  const created = await request(app).post('/api/orders').send({
    customer_id: 'order-customer',
    product_id: 1,
    litres: 12.5,
    amount: 0.01
  }).expect(201);

  assert.equal(created.body.unit_price, 15.5);
  assert.equal(created.body.total_amount, 193.75);
  assert.equal(created.body.amount, 193.75);
  assert.equal(created.body.voucher_code, null);

  const mine = await request(app).get('/api/orders/mine').set('x-user-id', 'order-customer').expect(200);
  assert.equal(mine.body.length, 1);
  assert.equal(mine.body[0].id, created.body.id);
  await request(app).get('/api/orders/mine').set('x-user-id', 'another-customer').expect(200).expect([]);
});

test('successful webhook verifies payment and issues its voucher once', async () => {
  const order = await request(app).post('/api/orders').send({
    customer_id: 'paid-customer',
    product_id: 1,
    litres: 2
  }).expect(201);
  const checkout = await request(app).post(`/api/orders/${order.body.id}/pay`).send().expect(200);
  assert.equal(checkout.body.status, 'pending');
  assert.ok(checkout.body.provider_reference);

  const payload = JSON.stringify({ event: 'charge.success', data: { reference: checkout.body.provider_reference } });
  const signature = createHmac('sha512', webhookSecret).update(payload).digest('hex');
  const sendWebhook = () => request(app).post('/api/payments/webhook')
    .set('x-paystack-signature', signature)
    .set('Content-Type', 'application/json')
    .send(payload);

  await sendWebhook().expect(200).expect(response => assert.equal(response.body.already_processed, false));
  await sendWebhook().expect(200).expect(response => assert.equal(response.body.already_processed, true));

  const paidOrder = db.prepare('SELECT * FROM orders WHERE id = ?').get(order.body.id);
  assert.equal(paidOrder.status, 'paid');
  assert.match(paidOrder.voucher_code, /^[A-Z0-9]{6}$/);
  assert.equal(db.prepare('SELECT COUNT(*) AS count FROM payments WHERE order_id = ? AND status = ?').get(order.body.id, 'success').count, 1);
  assert.equal(db.prepare("SELECT COUNT(*) AS count FROM loyalty_transactions WHERE order_id = ? AND reason = 'order_reward'").get(order.body.id).count, 1);
});

test('webhook rejects invalid signatures and order creation rejects invalid quantities', async () => {
  await request(app).post('/api/orders').send({ product_id: 1, litres: -2 }).expect(400);
  await request(app).post('/api/payments/webhook').send({ event: 'charge.success', data: { reference: 'unknown' } }).expect(401);
});
