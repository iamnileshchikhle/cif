import { Telegraf } from 'telegraf';
import { ProviderBase } from '../provider-base.js';

export class TelegramProvider extends ProviderBase {
  constructor(options = {}) {
    super('telegram', options);
    this.bot = options.bot || new Telegraf(options.botToken);
  }

  validateConfig() {
    if (!this.options.botToken) {
      throw new Error('Telegram provider is not configured');
    }
  }

  async send(message) {
    this.validateConfig();

    const result = await this.bot.telegram.sendMessage(message.to, message.text);

    return {
      provider: this.name,
      status: 'sent',
      to: message.to,
      messageId: String(result.message_id),
      raw: result
    };
  }

  async getBotInfo() {
    this.validateConfig();
    const me = await this.bot.telegram.getMe();
    return { verified: true, username: me.username, id: me.id };
  }
}
