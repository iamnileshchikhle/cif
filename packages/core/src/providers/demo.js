import crypto from 'node:crypto';

/**
 * A provider that behaves like a real one without a network.
 *
 * This exists so the whole product can be shown working — inbox, flows,
 * delivery status, webhooks — on platforms whose real integration is blocked
 * behind an app review that takes weeks. Everything downstream of a send is
 * identical to the real path; only the call to the platform is missing.
 *
 * Two rules it will not break, because a demo that can be mistaken for the
 * real thing is worse than no demo:
 *   - it never opens a socket, so it can never accidentally message a person
 *   - every message it returns is marked `demo: true` all the way through
 */
export class DemoProvider {
  constructor(options = {}) {
    this.name = options.providerType ?? 'demo';
    this.options = options;
  }

  validateConfig() {
    return true;
  }

  async send(message) {
    if (!message?.to) {
      // Same failure a real provider gives, so demo flows exercise the same
      // error handling rather than a path that only exists here.
      throw new Error('A recipient is required');
    }

    // A touch of latency: instant sends make the UI look fake in a way that
    // distracts from what's being demonstrated.
    await new Promise((resolve) => setTimeout(resolve, 120));

    return {
      provider: this.name,
      status: 'sent',
      to: message.to,
      type: message.type ?? 'text',
      text: message.text ?? null,
      messageId: `demo.${crypto.randomBytes(8).toString('hex')}`,
      demo: true,
      raw: { demo: true, note: 'Nothing was sent — this is a demo connection.' }
    };
  }

  /**
   * Builds an inbound message in the normalized shape the webhook receiver
   * produces, so a simulated reply travels exactly the same road as a real one.
   */
  static buildInboundEvent({ from, text, type = 'text' }) {
    return {
      messages: [
        {
          id: `demo.in.${crypto.randomBytes(8).toString('hex')}`,
          from,
          type,
          text: { body: text },
          timestamp: String(Math.floor(Date.now() / 1000)),
          demo: true
        }
      ],
      statuses: []
    };
  }
}
