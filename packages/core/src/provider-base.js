export class ProviderBase {
  constructor(name, options = {}) {
    this.name = name;
    this.options = options;
  }

  validateConfig() {
    return true;
  }

  async send() {
    throw new Error(`${this.name} provider is not implemented`);
  }
}
