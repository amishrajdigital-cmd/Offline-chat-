import { RemoteProvider } from "./RemoteProvider.js";
import { LocalProvider } from "./LocalProvider.js";

class ProviderRegistry {
  constructor() {
    this.factories = new Map();
  }

  register(name, factory) {
    this.factories.set(name, factory);
  }

  has(name) {
    return this.factories.has(name);
  }

  create(name, config = {}) {
    const factory = this.factories.get(name);
    if (!factory) return null;
    return factory(config);
  }

  list() {
    return [...this.factories.keys()];
  }
}

export const providerRegistry = new ProviderRegistry();

providerRegistry.register("remote", (config) => new RemoteProvider(config));
providerRegistry.register("local", (config) => new LocalProvider(config));

export { ProviderRegistry };
