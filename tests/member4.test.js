import test from 'node:test';
import assert from 'node:assert/strict';

process.env.DB_PATH = ':memory:';
process.env.MANAGER_PHONE = '+233200000000';
const { app, db } = await import('../server/index.js');
const { setSmsGateway, waitForNotifications } = await import('../server/notificationService.js');
const { FakeSmsGateway } = await import('../server/smsGateway.js');
const request = (await import('supertest')).default;
const customer = { 'x-user-id': 'member4-customer' };

 test('paid order awards points once and sends voucher SMS with retry logging', async () => {
  let attempts = 0;
  let sentMessage = '';
  setSmsGateway({ sendSms: async ({ to, message }) => {
    attempts += 1;
    sentMessage = message;
    if (attempts === 1) throw new Error('Temporary provider issue');
    return { accepted: true, to, messageId: 'retry-success' };
  } });

  const order = await request(app).post('/api/orders').send({
    customer_id: 'member4-customer', customer_phone: '+233240000000', product_id: 1,
    litres: 20, voucher_code: 'MEMBER4-PAID-001'
  });
  assert.equal(order.status, 201);

  await request(app).post(`/api/orders/${order.body.id}/pay`).send().expect(200);
  await request(app).post(`/api/orders/${order.body.id}/pay`).send().expect(200);
  await waitForNotifications();

  const wallet = await request(app).get('/api/loyalty/me').set(customer).expect(200);
  assert.equal(wallet.body.account.points_balance, 31);
  assert.equal(wallet.body.transactions.length, 1);
  assert.equal(wallet.body.notifications.length, 1);
  assert.equal(wallet.body.notifications[0].status, 'sent');
  const attemptsLogged = JSON.parse(wallet.body.notifications[0].provider_response);
  assert.equal(attemptsLogged.length, 2);
  assert.match(sentMessage, /MEMBER4-PAID-001/);
  assert.equal(attempts, 2);
});

test('loyalty redemption enforces threshold and returns configured discount', async () => {
  await request(app).post('/api/loyalty/redeem').set(customer).send().expect(409);
  db.prepare('UPDATE loyalty_accounts SET points_balance = 125 WHERE user_id = ?').run('member4-customer');
  const result = await request(app).post('/api/loyalty/redeem').set(customer).send().expect(200);
  assert.equal(result.body.discount_ghs, 10);
  assert.equal(result.body.points_redeemed, 100);
  assert.equal(result.body.points_balance, 25);

  const wallet = await request(app).get('/api/loyalty/me').set(customer).expect(200);
  assert.equal(wallet.body.transactions[0].reason, 'discount_redeemed');
});

test('low-stock signal sends manager alert and records notification', async () => {
  setSmsGateway(new FakeSmsGateway());
  const product = db.prepare('SELECT id FROM products LIMIT 1').get();
  const result = await request(app).post('/api/stock/low-stock').send({ product_id: product.id }).expect(200);
  assert.equal(result.body.low_stock, true);
  await waitForNotifications();
  const alerts = db.prepare("SELECT * FROM notifications WHERE user_id = 'manager' AND type = 'low_stock'").all();
  assert.equal(alerts.length, 1);
  assert.equal(alerts[0].status, 'sent');
  assert.match(alerts[0].message, /Low stock alert/);
});
