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

  // Twilio posts form-encoded fields (not JSON) to a single callback URL for
  // both inbound messages and delivery status. Normalized to the same
  // { messages, statuses } shape WhatsAppProvider returns.
  static parseWebhookEvent(body = {}) {
    const messages = [];
    const statuses = [];

    // Twilio's vocabulary is wider than ours; collapse it onto our statuses.
    const STATUS_MAP = {
      queued: 'queued',
      accepted: 'queued',
      scheduled: 'queued',
      sending: 'sent',
      sent: 'sent',
      delivered: 'delivered',
      read: 'read',
      undelivered: 'failed',
      failed: 'failed'
    };

    if (body.MessageStatus || body.SmsStatus) {
      const raw = body.MessageStatus ?? body.SmsStatus;
      statuses.push({
        id: body.MessageSid ?? body.SmsSid,
        status: STATUS_MAP[raw] ?? 'sent',
        rawStatus: raw
      });
    } else if (body.Body !== undefined && (body.MessageSid || body.SmsSid)) {
      // An inbound SMS carries a Body and no status field.
      messages.push({
        id: body.MessageSid ?? body.SmsSid,
        from: body.From,
        to: body.To,
        type: 'text',
        text: { body: body.Body }
      });
    }

    return { messages, statuses };
  }
}
