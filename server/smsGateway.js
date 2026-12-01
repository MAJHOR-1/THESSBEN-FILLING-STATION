export class SmsGateway {
  async sendSms() {
    throw new Error('SmsGateway.sendSms must be implemented');
  }
}

export class ArkeselSmsGateway extends SmsGateway {
  constructor({ apiKey = process.env.ARKESEL_API_KEY, sender = process.env.ARKESEL_SENDER_ID, endpoint = process.env.ARKESEL_ENDPOINT || 'https://sms.arkesel.com/api/v2/sms/send' } = {}) {
    super();
    this.apiKey = apiKey;
    this.sender = sender;
    this.endpoint = endpoint;
  }

  async sendSms({ to, message }) {
    if (!this.apiKey || !this.sender) throw new Error('Arkesel credentials are not configured');
    const response = await fetch(this.endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'api-key': this.apiKey },
      body: JSON.stringify({ sender: this.sender, recipients: [to], message })
    });
    const body = await response.text();
    if (!response.ok) throw new Error(`Arkesel HTTP ${response.status}: ${body}`);
    return body;
  }
}

export class FakeSmsGateway extends SmsGateway {
  constructor() {
    super();
    this.messages = [];
  }

  async sendSms(message) {
    this.messages.push(message);
    return { accepted: true, messageId: `fake-${this.messages.length}` };
  }
}
