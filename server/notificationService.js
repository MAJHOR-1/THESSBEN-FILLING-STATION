import { ArkeselSmsGateway, FakeSmsGateway } from './smsGateway.js';

let smsGateway = process.env.NODE_ENV === 'test' || process.env.SMS_GATEWAY === 'fake'
  ? new FakeSmsGateway()
  : new ArkeselSmsGateway();
const pendingNotifications = new Set();

export function setSmsGateway(gateway) {
  smsGateway = gateway;
}

export function getSmsGateway() {
  return smsGateway;
}

export function waitForNotifications() {
  return Promise.all([...pendingNotifications]);
}

export function notifySms(db, { userId, phone, type, message }, maxAttempts = 3) {
  const task = (async () => {
    const responses = [];
    let status = 'failed';
    if (!phone) {
      responses.push({ error: 'Recipient phone number is missing' });
    } else {
      for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
        try {
          responses.push({ attempt, response: await smsGateway.sendSms({ to: phone, message }) });
          status = 'sent';
          break;
        } catch (error) {
          responses.push({ attempt, error: error.message });
        }
      }
    }
    db.prepare(`INSERT INTO notifications
      (user_id, type, message, channel, status, provider_response, created_at)
      VALUES (?, ?, ?, 'sms', ?, ?, ?)`)
      .run(userId, type, message, status, JSON.stringify(responses), new Date().toISOString());
    return { status, attempts: responses.length };
  })();
  pendingNotifications.add(task);
  task.finally(() => pendingNotifications.delete(task));
  return task;
}
