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

  // Telegram posts an Update object. There is no delivery-receipt concept —
  // a bot only learns about inbound messages — so `statuses` is always empty.
  static parseWebhookEvent(body = {}) {
    const messages = [];
    const update = body.message ?? body.edited_message ?? body.channel_post;

    if (update) {
      messages.push({
        id: String(update.message_id),
        // Replies go to the chat, not the user, so chat.id is the address
        // that matters for sending back.
        from: String(update.chat?.id ?? update.from?.id ?? ''),
        type: update.text !== undefined ? 'text' : 'other',
        text: { body: update.text ?? '' },
        senderUsername: update.from?.username ?? null
      });
    }

    return { messages, statuses: [] };
  }
}
