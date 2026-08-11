function getPath(source, key) {
  return key.split('.').reduce((value, part) => (value == null ? undefined : value[part]), source);
}

function setPath(target, key, value) {
  const parts = key.split('.');
  const last = parts.pop();
  const parent = parts.reduce((obj, part) => {
    if (typeof obj[part] !== 'object' || obj[part] === null) {
      obj[part] = {};
    }
    return obj[part];
  }, target);
  parent[last] = value;
}

export class Config {
  constructor(defaults = {}, overrides = {}) {
    this.values = { ...structuredClone(defaults), ...structuredClone(overrides) };
  }

  static fromEnv(prefix, defaults = {}) {
    const overrides = {};
    const envPrefix = `${prefix}_`;

    for (const [key, value] of Object.entries(process.env)) {
      if (!key.startsWith(envPrefix)) continue;

      const path = key
        .slice(envPrefix.length)
        .toLowerCase()
        .split('__')
        .join('.');

      setPath(overrides, path, value);
    }

    return new Config(defaults, overrides);
  }

  get(key, fallback) {
    const value = getPath(this.values, key);
    return value === undefined ? fallback : value;
  }

  set(key, value) {
    setPath(this.values, key, value);
    return this;
  }

  has(key) {
    return getPath(this.values, key) !== undefined;
  }

  toObject() {
    return structuredClone(this.values);
  }
}
