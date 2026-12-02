import { createHmac, timingSafeEqual } from 'node:crypto';

export class PaymentGateway {
  async initializeTransaction() {
    throw new Error('Payment gateway does not implement transaction initialization');
  }

  async verifyTransaction() {
    throw new Error('Payment gateway does not implement transaction verification');
  }

  verifyWebhookSignature() {
    return false;
  }
}

export class PaystackPaymentGateway extends PaymentGateway {
  constructor(secretKey = process.env.PAYSTACK_SECRET_KEY) {
    super();
    if (!secretKey) throw new Error('PAYSTACK_SECRET_KEY is required for Paystack');
    this.secretKey = secretKey;
  }

  async request(endpoint, options = {}) {
    const response = await fetch(`https://api.paystack.co${endpoint}`, {
      ...options,
      headers: {
        Authorization: `Bearer ${this.secretKey}`,
        'Content-Type': 'application/json',
        ...(options.headers || {})
      }
    });
    const payload = await response.json();
    if (!response.ok || !payload.status) {
      throw new Error(payload.message || `Paystack request failed with status ${response.status}`);
    }
    return payload;
  }

  async initializeTransaction({ email, amount, reference, callback_url, metadata }) {
    const payload = await this.request('/transaction/initialize', {
      method: 'POST',
      body: JSON.stringify({
        email,
        amount: Math.round(amount * 100),
        currency: 'GHS',
        channels: ['card', 'mobile_money'],
        reference,
        callback_url,
        metadata
      })
    });
    return {
      reference: payload.data.reference,
      authorization_url: payload.data.authorization_url,
      status: 'pending',
      raw_payload: payload
    };
  }

  async verifyTransaction(reference) {
    const payload = await this.request(`/transaction/verify/${encodeURIComponent(reference)}`);
    return {
      success: payload.data.status === 'success',
      reference: payload.data.reference,
      amount: Number(payload.data.amount),
      raw_payload: payload
    };
  }

  verifyWebhookSignature(rawBody, signature) {
    return hasValidHmac(this.secretKey, rawBody, signature);
  }
}

export class FakePaymentGateway extends PaymentGateway {
  constructor({ webhookSecret = process.env.PAYMENT_WEBHOOK_SECRET || '', autoConfirm = true } = {}) {
    super();
    this.webhookSecret = webhookSecret;
    this.autoConfirm = autoConfirm;
    this.amounts = new Map();
  }

  async initializeTransaction({ amount, reference }) {
    this.amounts.set(reference, Math.round(amount * 100));
    return {
      reference,
      authorization_url: null,
      status: this.autoConfirm ? 'success' : 'pending',
      raw_payload: { provider: 'fake', status: this.autoConfirm ? 'success' : 'pending', reference }
    };
  }

  async verifyTransaction(reference) {
    return {
      success: this.amounts.has(reference),
      reference,
      amount: this.amounts.get(reference),
      raw_payload: { provider: 'fake', status: 'success', reference }
    };
  }

  verifyWebhookSignature(rawBody, signature) {
    return Boolean(this.webhookSecret) && hasValidHmac(this.webhookSecret, rawBody, signature);
  }
}

function hasValidHmac(secret, rawBody, signature) {
  if (!secret || !Buffer.isBuffer(rawBody) || typeof signature !== 'string') return false;
  const expected = createHmac('sha512', secret).update(rawBody).digest('hex');
  const expectedBuffer = Buffer.from(expected, 'hex');
  const signatureBuffer = Buffer.from(signature, 'hex');
  return expectedBuffer.length === signatureBuffer.length && timingSafeEqual(expectedBuffer, signatureBuffer);
}
