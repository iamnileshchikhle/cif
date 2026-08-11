import { ProviderBase } from '../provider-base.js';

const MEDIA_TYPES = new Set(['image', 'document', 'audio', 'video', 'sticker']);

function buildMediaObject(message) {
  const media = {};
  if (message.mediaId) media.id = message.mediaId;
  if (message.link) media.link = message.link;
  if (message.caption) media.caption = message.caption;
  if (message.filename) media.filename = message.filename;
  return media;
}

function apiError(prefix, status, body) {
  const error = new Error(body?.error?.message || `${prefix} failed with status ${status}`);
  error.status = status;
  error.response = body;
  return error;
}

export class WhatsAppProvider extends ProviderBase {
  constructor(options = {}) {
    super('whatsapp', options);
    this.apiVersion = options.apiVersion || 'v20.0';
    this.graphUrl = options.graphUrl || 'https://graph.facebook.com';
    this.fetch = options.fetch || globalThis.fetch;
  }

  get baseUrl() {
    return `${this.graphUrl}/${this.apiVersion}/${this.options.phoneNumberId}`;
  }

  validateConfig() {
    if (!this.options.accessToken || !this.options.phoneNumberId) {
      throw new Error('WhatsApp provider is not configured');
    }
  }

  buildPayload(message) {
    const base = { messaging_product: 'whatsapp', to: message.to, type: message.type };

    if (message.type === 'text') {
      return { ...base, text: { body: message.text, preview_url: Boolean(message.previewUrl) } };
    }

    if (message.type === 'template') {
      const template = message.template ?? {};
      return {
        ...base,
        template: {
          name: template.name ?? message.name,
          language: { code: template.language ?? message.language ?? 'en_US' },
          components: template.components ?? message.components
        }
      };
    }

    if (MEDIA_TYPES.has(message.type)) {
      return { ...base, [message.type]: buildMediaObject(message) };
    }

    throw new Error(`Unsupported message type: ${message.type}`);
  }

  async send(message) {
    this.validateConfig();

    const payload = this.buildPayload(message);

    const response = await this.fetch(`${this.baseUrl}/messages`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${this.options.accessToken}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(payload)
    });

    const data = await response.json();

    if (!response.ok) {
      throw apiError('WhatsApp send', response.status, data);
    }

    return {
      provider: this.name,
      status: 'sent',
      to: message.to,
      type: message.type,
      text: message.text ?? null,
      messageId: data.messages?.[0]?.id ?? null,
      raw: data
    };
  }

  async uploadMedia({ data, mimeType, filename = 'upload' } = {}) {
    this.validateConfig();

    if (!data || !mimeType) {
      throw new Error('uploadMedia requires data and mimeType');
    }

    const form = new FormData();
    form.append('messaging_product', 'whatsapp');
    form.append('file', new Blob([data], { type: mimeType }), filename);

    const response = await this.fetch(`${this.baseUrl}/media`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${this.options.accessToken}` },
      body: form
    });

    const result = await response.json();

    if (!response.ok) {
      throw apiError('Media upload', response.status, result);
    }

    return { mediaId: result.id, raw: result };
  }

  async downloadMedia(mediaId) {
    this.validateConfig();

    const metaResponse = await this.fetch(`${this.graphUrl}/${this.apiVersion}/${mediaId}`, {
      headers: { Authorization: `Bearer ${this.options.accessToken}` }
    });
    const meta = await metaResponse.json();

    if (!metaResponse.ok) {
      throw apiError(`Resolve media ${mediaId}`, metaResponse.status, meta);
    }

    const fileResponse = await this.fetch(meta.url, {
      headers: { Authorization: `Bearer ${this.options.accessToken}` }
    });

    if (!fileResponse.ok) {
      throw apiError(`Download media ${mediaId}`, fileResponse.status, null);
    }

    const buffer = Buffer.from(await fileResponse.arrayBuffer());

    return {
      id: meta.id,
      mimeType: meta.mime_type,
      sha256: meta.sha256,
      fileSize: meta.file_size,
      buffer
    };
  }

  async getPhoneNumberInfo() {
    this.validateConfig();

    const response = await this.fetch(`${this.baseUrl}?fields=verified_name,display_phone_number,quality_rating`, {
      headers: { Authorization: `Bearer ${this.options.accessToken}` }
    });

    const data = await response.json();

    if (!response.ok) {
      throw apiError('Resolve phone number', response.status, data);
    }

    return {
      verifiedName: data.verified_name ?? null,
      displayPhoneNumber: data.display_phone_number ?? null,
      qualityRating: data.quality_rating ?? null
    };
  }

  verifyWebhook({ mode, token, challenge }) {
    if (mode === 'subscribe' && token === this.options.verifyToken) {
      return challenge;
    }
    return null;
  }

  static parseWebhookEvent(body) {
    const messages = [];
    const statuses = [];

    for (const entry of body?.entry ?? []) {
      for (const change of entry?.changes ?? []) {
        const value = change?.value ?? {};

        for (const message of value.messages ?? []) {
          messages.push({ ...message, metadata: value.metadata });
        }

        for (const status of value.statuses ?? []) {
          statuses.push({ ...status, metadata: value.metadata });
        }
      }
    }

    return { messages, statuses };
  }
}
