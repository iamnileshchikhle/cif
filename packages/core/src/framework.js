import { Config } from './config.js';
import { EventBus } from './event-bus.js';

export class Framework {
  constructor(options = {}) {
    this.providers = new Map();
    this.plugins = [];
    this.config = new Config(options);
    this.events = new EventBus();
  }

  use(component) {
    if (!component || typeof component !== 'object') {
      throw new Error('Component must be an object');
    }

    const isPlugin = typeof component.apply === 'function' ||
      typeof component.beforeSend === 'function' ||
      typeof component.afterSend === 'function' ||
      typeof component.wrapSend === 'function' ||
      typeof component.onError === 'function';

    if (isPlugin) {
      this.plugins.push(component);
      this.events.emit('plugin:registered', { plugin: component });
      return this;
    }

    if (typeof component.send === 'function' && typeof component.name === 'string') {
      this.providers.set(component.name, component);
      this.events.emit('provider:registered', { name: component.name, provider: component });
      return this;
    }

    throw new Error('Unsupported component. Use a provider or plugin.');
  }

  usePlugin(plugin) {
    return this.use(plugin);
  }

  hasProvider(name) {
    return this.providers.has(name);
  }

  getProviderNames() {
    return Array.from(this.providers.keys());
  }

  async send(message) {
    if (!message?.provider) {
      throw new Error('No provider configured');
    }

    const provider = this.providers.get(message.provider);
    if (!provider) {
      throw new Error(`Provider not found: ${message.provider}`);
    }

    const context = { framework: this, message, provider };

    this.events.emit('message:before-send', context);

    for (const plugin of this.plugins) {
      if (typeof plugin.beforeSend === 'function') {
        const shouldContinue = await plugin.beforeSend(context);
        if (shouldContinue === false) {
          const blocked = { provider: message.provider, status: 'blocked', message: 'blocked by plugin' };
          this.events.emit('message:blocked', { context, result: blocked });
          return blocked;
        }
      }
    }

    // Plugins with wrapSend wrap the actual send — composed so the first
    // registered plugin is the outermost layer, matching how beforeSend runs
    // in registration order.
    let invoke = () => provider.send(message, context);
    for (const plugin of [...this.plugins].reverse()) {
      if (typeof plugin.wrapSend === 'function') {
        const inner = invoke;
        invoke = () => plugin.wrapSend(context, inner);
      }
    }

    let result;
    try {
      result = await invoke();
    } catch (error) {
      for (const plugin of this.plugins) {
        if (typeof plugin.onError === 'function') {
          // A failing error hook must not replace the original error.
          try {
            await plugin.onError(context, error);
          } catch {
            // ignored on purpose
          }
        }
      }
      this.events.emit('message:error', { context, error });
      throw error;
    }

    for (const plugin of [...this.plugins].reverse()) {
      if (typeof plugin.afterSend === 'function') {
        await plugin.afterSend(context, result);
      }
    }

    this.events.emit('message:sent', { context, result });

    return result;
  }

  async sendText({ to, text, previewUrl, provider = 'whatsapp' }) {
    if (!to || !text) {
      throw new Error('Both to and text are required');
    }

    return this.send({
      provider,
      to,
      type: 'text',
      text,
      previewUrl
    });
  }

  async sendTemplate({ to, name, language, components, provider = 'whatsapp' }) {
    if (!to || !name) {
      throw new Error('Both to and name are required');
    }

    return this.send({
      provider,
      to,
      type: 'template',
      template: { name, language, components }
    });
  }

  #sendMedia(type) {
    return async ({ to, link, mediaId, caption, filename, provider = 'whatsapp' }) => {
      if (!to || !(link || mediaId)) {
        throw new Error('to and either link or mediaId are required');
      }

      return this.send({ provider, to, type, link, mediaId, caption, filename });
    };
  }

  sendImage(options) {
    return this.#sendMedia('image')(options);
  }

  sendDocument(options) {
    return this.#sendMedia('document')(options);
  }

  sendAudio(options) {
    return this.#sendMedia('audio')(options);
  }

  sendVideo(options) {
    return this.#sendMedia('video')(options);
  }

  sendSticker(options) {
    return this.#sendMedia('sticker')(options);
  }
}
