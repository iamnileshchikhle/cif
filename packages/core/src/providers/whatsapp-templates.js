import { assertValidForSubmission, extractVariableNumbers } from '../template-validation.js';

function apiError(prefix, status, body) {
  const error = new Error(body?.error?.message || `${prefix} failed with status ${status}`);
  error.status = status;
  error.response = body;
  return error;
}

/**
 * Wraps a WhatsAppProvider to talk to Meta's WhatsApp Business Management API
 * (template submission + review status) — a separate concern from sending
 * messages, and scoped to a WhatsApp Business Account (wabaId), not a phone number.
 */
export class WhatsAppTemplateManager {
  constructor(provider) {
    if (!provider) {
      throw new Error('WhatsAppTemplateManager requires a WhatsAppProvider instance');
    }
    this.provider = provider;
  }

  async submit({ wabaId, name, language, category, body, exampleValues = [], components = [] }) {
    if (!wabaId) {
      throw new Error('wabaId is required to submit a template to Meta');
    }

    assertValidForSubmission('whatsapp', { name, language, category, body, exampleValues });

    const variables = extractVariableNumbers(body);
    const bodyComponent = { type: 'BODY', text: body };
    if (variables.length > 0) {
      // Meta expects one example "set" — an array of values, positional to {{1}}, {{2}}, …
      bodyComponent.example = { body_text: [variables.map((n) => exampleValues[n - 1] ?? '')] };
    }

    const payloadComponents = components.length > 0 ? components : [bodyComponent];

    const response = await this.provider.fetch(`${this.provider.graphUrl}/${this.provider.apiVersion}/${wabaId}/message_templates`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${this.provider.options.accessToken}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        name,
        language,
        category: category.toUpperCase(),
        components: payloadComponents
      })
    });

    const data = await response.json();

    if (!response.ok) {
      throw apiError('Template submission', response.status, data);
    }

    return {
      metaTemplateId: data.id,
      status: (data.status ?? 'PENDING').toLowerCase(),
      category: data.category ? data.category.toLowerCase() : category
    };
  }

  async getStatus({ templateId }) {
    if (!templateId) {
      throw new Error('templateId is required to check status');
    }

    const response = await this.provider.fetch(
      `${this.provider.graphUrl}/${this.provider.apiVersion}/${templateId}?fields=status,category,rejected_reason`,
      { headers: { Authorization: `Bearer ${this.provider.options.accessToken}` } }
    );

    const data = await response.json();

    if (!response.ok) {
      throw apiError('Template status check', response.status, data);
    }

    return {
      status: (data.status ?? 'PENDING').toLowerCase(),
      category: data.category ? data.category.toLowerCase() : null,
      rejectedReason: data.rejected_reason ?? null
    };
  }
}
