import test from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';

process.env.DB_PATH = ':memory:';
process.env.JWT_SECRET = 'test-member-one-secret';
const { app } = await import('../server/index.js');

const uniqueEmail = suffix => `member1-${suffix}-${Date.now()}@example.com`;

test('registration validates input and creates a user', async () => {
  const invalid = await request(app).post('/api/auth/register').send({ full_name: 'Test', email: 'bad', password: 'short' });
  assert.equal(invalid.status, 400);
  const email = uniqueEmail('register');
  const result = await request(app).post('/api/auth/register').send({ full_name: 'Test Manager', phone: `+2332${Date.now()}`.slice(0, 15), email, password: 'Password123!', role: 'manager' });
  assert.equal(result.status, 201);
  assert.equal(result.body.user.email, email);
  assert.ok(result.body.token);
});

test('login rejects a wrong password', async () => {
  const email = uniqueEmail('login');
  await request(app).post('/api/auth/register').send({ full_name: 'Login User', email, password: 'Password123!', role: 'attendant' }).expect(201);
  const result = await request(app).post('/api/auth/login').send({ email, password: 'wrong-password' });
  assert.equal(result.status, 401);
});

test('JWT role middleware blocks a customer from a manager route', async () => {
  const email = uniqueEmail('customer');
  const registered = await request(app).post('/api/auth/register').send({ full_name: 'Customer', email, password: 'Password123!', role: 'customer' }).expect(201);
  const result = await request(app).get('/api/reports/daily').set('Authorization', `Bearer ${registered.body.token}`);
  assert.equal(result.status, 403);
});
