import { RemoteProvider } from "./RemoteProvider.js";

/**
 * LocalProvider targets a locally-hosted [OI]-compatible runtime
 * (Ollama, llama.cpp server, LM Studio, etc.) reachable by the RAJ AI server.
 *
 * In the browser sandbox we route through the server proxy so that
 * http://127.0.0.1 runtimes on the host machine are reachable and CORS is
 * handled centrally. If no local runtime is running, checkConnection()
 * reports that clearly instead of pretending inference is available.
 */
export class LocalProvider extends RemoteProvider {
  constructor(config = {}) {
    super({ ...config, provider: "local" });
    this.name = "local";
  }

  getModelInfo() {
    return { ...super.getModelInfo(), local: true };
  }
}
