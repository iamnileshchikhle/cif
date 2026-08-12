import nodemailer from 'nodemailer';
import { ProviderBase } from '../provider-base.js';

export class EmailProvider extends ProviderBase {
  constructor(options = {}) {
    super('email', options);
    this.transporter =
      options.transporter ||
      nodemailer.createTransport({
        host: options.smtpHost,
        port: Number(options.smtpPort),
        secure: Boolean(options.smtpSecure),
        auth: { user: options.smtpUser, pass: options.smtpPassword }
      });
  }

  validateConfig() {
    if (!this.options.smtpHost || !this.options.smtpUser || !this.options.smtpPassword || !this.options.fromAddress) {
      throw new Error('Email provider is not configured');
    }
  }

  async send(message) {
    this.validateConfig();

    const info = await this.transporter.sendMail({
      from: this.options.fromAddress,
      to: message.to,
      subject: message.subject,
      text: message.text,
      html: message.html
    });

    return {
      provider: this.name,
      status: 'sent',
      to: message.to,
      messageId: info.messageId,
      raw: info
    };
  }

  async verifyConnection() {
    this.validateConfig();
    await this.transporter.verify();
    return { verified: true };
  }
}
