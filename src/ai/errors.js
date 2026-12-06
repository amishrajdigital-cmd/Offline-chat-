export class AIError extends Error {
  constructor(message, code = "AI_ERROR", status = 0) {
    super(message);
    this.name = "AIError";
    this.code = code;
    this.status = status;
  }
}

export class NoProviderError extends AIError {
  constructor() {
    super(
      "No AI model configured. Connect a local model or configure an online endpoint in Settings.",
      "NO_PROVIDER",
      0
    );
    this.name = "NoProviderError";
  }
}

export class TimeoutError extends AIError {
  constructor(timeout) {
    super(`The AI request timed out after ${Math.round(timeout / 1000)}s.`, "TIMEOUT", 0);
    this.name = "TimeoutError";
  }
}

export class CancelledError extends AIError {
  constructor() {
    super("Generation stopped.", "CANCELLED", 0);
    this.name = "CancelledError";
  }
}
