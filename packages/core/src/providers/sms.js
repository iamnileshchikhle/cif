import twilio from 'twilio';
import { ProviderBase } from '../provider-base.js';

export class SmsProvider extends ProviderBase {
  constructor(options = {}) {
    super('sms', options);
    this.client = options.client || twilio(options.accountSid, options.authToken);
  }

  validateConfig() {
    if (!this.options.accountSid || !this.options.authToken || !this.options.fromNumber) {
      throw new Error('SMS provider is not configured');
    }
  }

  async send(message) {
    this.validateConfig();

    const result = await this.client.messages.create({
      to: message.to,
      from: this.options.fromNumber,
      body: message.text
    });

    return {
      provider: this.name,
      status: result.status,
      to: message.to,
      messageId: result.sid,
      raw: result
    };
  }

  async verifyAccount() {
    this.validateConfig();
    const account = await this.client.api.accounts(this.options.accountSid).fetch();
    return { verified: true, friendlyName: account.friendlyName, status: account.status };
  }
}
