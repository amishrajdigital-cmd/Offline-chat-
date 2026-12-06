# RAJ AI

RAJ AI is a local-first, offline-capable AI assistant web app. Conversations are
stored on-device with IndexedDB, the app shell works offline after the first visit,
and inference is delegated to a configurable AI endpoint through a modular provider
architecture.

> RAJ AI does **not** fake AI responses. If no inference engine is configured or
> reachable, the app says so clearly. Local inference requires a real runtime
> (Ollama, llama.cpp, LM Studio, etc.) to be running.

## Features

- Modern, mobile-first chat UI with dark mode (light mode supported).
- Persistent conversation history in IndexedDB (with graceful in-memory fallback).
- Multiple conversations: create, rename, delete, search.
- Export / import conversations as JSON.
- Offline application shell via a Service Worker + PWA manifest.
- Modular AI provider architecture (`remote` and `local` adapters).
- Streaming responses with stop / regenerate / copy.
- API keys stay on the server — they are never exposed to the browser.
- Clear distinction between offline, unconfigured, unreachable, and generating states.

## Architecture

```
server.js                 Node HTTP server: static files + secure AI proxy
src/
  main.js                 Bootstrap
  app/                    App shell, state store, hash router
  components/             Sidebar, chat, input, settings, model selector, status
  ai/                     AIManager, ProviderRegistry, Base/Remote/Local providers
  storage/                IndexedDB database + conversations/messages/settings
  offline/                Network status, service worker registration, cache manager
  services/               API client, export/import
  styles/                 main / chat / responsive CSS
public/                   manifest, service worker, offline page, icons
scripts/build.js          Copies the app into dist/ for production
tests/                    Node test-runner unit tests
```

### AI request flow

1. The browser sends chat messages to `POST /api/chat` on the RAJ AI server.
2. The server resolves the endpoint (`AI_BASE_URL` or the base URL saved in
   Settings), the model, and the API key from `AI_API_KEY`.
3. The server calls the upstream `[OI]-compatible` `/chat/completions` endpoint and
   streams normalized `data: {"delta": "..."}` events back to the browser.
4. The API key never leaves the server.

## Requirements

- Node.js 18+ (Node 22 recommended). No third-party runtime dependencies.

## Installation

```bash
npm install
```

## Configuration

Copy `.env.example` to `.env` and fill in values (or edit the existing `.env`):

```bash
cp .env.example .env
```

| Variable          | Description                                                        |
| ----------------- | ------------------------------------------------------------------ |
| `PORT`            | Server port (default `4000`).                                      |
| `NODE_ENV`        | `development` or `production`.                                     |
| `AI_PROVIDER`     | `none`, `remote`, or `local`.                                      |
| `AI_BASE_URL`     | `[OI]`-compatible API root, e.g. `https://api.openai.com/v1`.      |
| `AI_MODEL`        | Model identifier, e.g. `gpt-4o-mini`.                              |
| `AI_API_KEY`      | Server-side API key. **Never** committed to git.                   |
| `REQUEST_TIMEOUT` | Upstream request timeout in milliseconds (default `60000`).        |

You can also configure the provider, base URL, model, timeout, and streaming from
the in-app **Settings** screen. The base URL and model are sent to the server with
each request; the API key is always read from the server environment only.

### Local runtime example (Ollama)

```bash
ollama serve            # exposes http://127.0.0.1:11434
ollama pull llama3.2
# .env
AI_PROVIDER=local
AI_BASE_URL=http://127.0.0.1:11434/v1
AI_MODEL=llama3.2
```

## Run

Development (serves source directly):

```bash
npm run dev
```

Production build + start:

```bash
npm run build
npm start
```

The server binds to `0.0.0.0` and listens on `process.env.PORT || 4000`.
Open `http://<host>:4000/`.

## Tests

```bash
npm test
```

## Offline behaviour

- The Service Worker caches the app shell (HTML, CSS, JS modules, manifest, icons).
- Navigating offline serves the cached shell, falling back to `offline.html`.
- API responses are **never** cached.
- Conversations and messages remain readable and editable offline; actual AI
  responses require a reachable inference endpoint.

## Limitations

- In the current sandbox there is no on-device LLM bundled. Local inference is an
  adapter for an external local runtime (Ollama / llama.cpp / LM Studio). Until one
  is configured and reachable, the app reports "No AI model configured".
- Service Worker requires a secure context (HTTPS or localhost); it works on the
  preview host and on localhost.
- Export/import is JSON only. No cloud sync, voice, or multimodal features yet.

## Roadmap (not yet implemented)

Android APK packaging, bundled on-device inference, voice I/O, tool calling, custom
system prompts, encrypted local storage, and conversation synchronization.
