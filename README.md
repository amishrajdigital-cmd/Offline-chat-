# RAJ AI

RAJ AI is a local-first, offline-capable AI assistant. Conversations are stored
on-device with IndexedDB, the app shell works offline after the first visit, and
inference runs **on the server with llama.cpp** against real GGUF model files —
no simulated answers, and no silent fallback to a remote API.

> RAJ AI does **not** fake AI responses. If no model is loaded, it says so. In
> offline mode the browser talks only to `/api/local/chat`; it never silently
> reaches out to an internet provider.

## Features

- Modern, mobile-first chat UI with dark mode (light mode supported).
- Persistent conversation history in IndexedDB (with graceful in-memory fallback).
- Multiple conversations: create, rename, delete, search.
- Export / import conversations as JSON.
- Offline application shell via a Service Worker + PWA manifest.
- **Built-in local inference** via `node-llama-cpp` (llama.cpp) with real GGUF
  models: download from a curated catalog, import a local `.gguf`, load/unload,
  stream tokens, and cancel generation.
- Model manager UI with runtime/backend info, compatibility and RAM checks,
  download progress, and per-model context/thread tuning.
- Modular AI provider architecture (`remote` for an external [OI]-compatible
  endpoint, `local` for on-device llama.cpp).
- Streaming responses with stop / regenerate / copy.
- API keys stay on the server — they are never exposed to the browser.
- Clear distinction between offline, no-model, unreachable, and generating states.

## Architecture

```
server.js                 Node HTTP server: static files, AI proxy, local LLM API
server/llm/
  gguf.js                 GGUF v1–v3 header/metadata parser + memory estimate
  catalog.js              Curated Hugging Face GGUF catalog + URL allowlist
  models.js               List/inspect/import/delete models, path-traversal guard
  config.js               Persisted engine settings (.raj-local.json)
  downloader.js           Streaming download with progress, cancel, validation
  engine.js               llama.cpp runtime: load/unload, chat, streaming, cancel
src/
  main.js                 Bootstrap
  app/                    App shell, state store, hash router
  components/             Sidebar, chat, input, settings, model selector/manager, status
  ai/                     AIManager, ProviderRegistry, Base/Remote/Local providers
  storage/                IndexedDB database + conversations/messages/settings
  offline/                Network status, service worker registration, cache manager
  services/               API clients (api.js, localApi.js), export/import
  styles/                 main / chat / responsive CSS
public/                   manifest, service worker, offline page, icons
scripts/build.js          Copies the app into dist/ for production
models/                   GGUF model files (gitignored)
tests/                    Node test-runner unit tests
```

### Local inference request flow

1. The browser sends chat messages to `POST /api/local/chat` (JSON body, streamed
   NDJSON response). This is the only path used when a local model is selected.
2. The server loads the selected GGUF model into `node-llama-cpp` (llama.cpp),
   builds a chat session with the conversation history, and streams tokens back.
3. The browser renders tokens as they arrive; Stop aborts via `/api/local/cancel`
   and keeps the partial output.
4. Model files never leave the machine, and no external API is contacted.

### Remote (optional) request flow

If you configure `AI_PROVIDER=remote`/`local` with an external [OI]-compatible
endpoint, the browser can use `POST /api/chat` instead; the server proxies the
request and keeps `AI_API_KEY` server-side. The built-in GGUF inference above
does not need this.

## Requirements

- Node.js 18+ (Node 22 recommended).
- For local inference: a platform supported by `node-llama-cpp` (prebuilt
  binaries are downloaded on install). CPU works; Vulkan/CUDA/Metal are used
  automatically when available.

## Installation

```bash
npm install
```

## Configuration

Copy `.env.example` to `.env` and adjust (or edit the existing `.env`):

```bash
cp .env.example .env
```

| Variable          | Description                                                          |
| ----------------- | -------------------------------------------------------------------- |
| `PORT`            | Server port (default `4000`).                                        |
| `NODE_ENV`        | `development` or `production`.                                       |
| `AI_PROVIDER`     | `none`, `remote`, or `local` for the external proxy.                 |
| `AI_BASE_URL`     | `[OI]`-compatible API root for the remote proxy, if used.            |
| `AI_MODEL`        | Model identifier for the remote proxy, if used.                      |
| `AI_API_KEY`      | Server-side API key for the remote proxy. **Never** committed.       |
| `REQUEST_TIMEOUT` | Upstream request timeout in ms (default `60000`).                    |
| `RAJ_MODELS_DIR`  | Directory for GGUF models (default `./models`).                      |
| `RAJ_LLM_GPU`     | Backend preference: `auto` (default), `vulkan`, `cuda`, `metal`, `cpu`.|
| `RAJ_SERVE`       | `dist` to serve the production build instead of `src`.               |

Local model settings (selected model, context size, threads, auto-load) are
persisted in `models/.raj-local.json` and can be changed in **Settings → Local
model**.

### Models

- Open **Settings → Local model → Model manager** to browse the curated catalog,
  download a GGUF, import a local `.gguf` file, or load/unload a model.
- Or drop a `.gguf` file into `models/` and use **Import** / the catalog list.
- Downloaded/imported models are validated (GGUF magic + architecture) before
  they can be loaded.

Small models (e.g. SmolLM2-135M/360M, Qwen2.5-0.5B, TinyLlama Q4_K_M) are best
for low-memory machines and phones. Larger models need more RAM.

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

- The Service Worker caches the app shell (HTML, CSS, JS modules, manifest, icons)
  and uses a network-first strategy for code/navigation, so updates are picked up.
- Navigating offline serves the cached shell, falling back to `offline.html`.
- API responses are **never** cached.
- Conversations and messages remain readable and editable offline. With a model
  loaded, local inference keeps working without internet access.

## Android integration (on-device)

The current Node server provides local inference for the web app on a host
machine. Shipping real on-device inference inside an Android APK requires
wrapping the same llama.cpp engine natively; two viable paths:

1. **llama.cpp `.so` via JNI/NDK** — build `libllama`/`libggml` for Android
   ABIs (`arm64-v8a`, `armeabi-v7a`) and expose a small JNI bridge
   (`loadModel`, `generate`, `cancel`). Ship the GGUF in app-private storage
   (`context.getFilesDir()`), or download on first run. Stream tokens to a
   WebView/Capacitor bridge that replaces `LocalProvider`'s HTTP call.
2. **llama.cpp server on localhost** — bundle a `llama-server` binary, run it on
   `127.0.0.1` inside the app, and point the WebView's local provider at it. The
   existing `/api/local/chat` client contract maps almost directly.

Low-memory guidance for phones: Q4_K_M quantisation, 0.5B–1.5B parameter models,
context 1024–2048, 1–2 threads, memory-mapped weights, and a single sequence.

## Limitations

- On-device inference in this sandbox runs on the Node server via llama.cpp; the
  web client does not itself run a model in the browser.
- No Android APK is built here; the JNI/Capacitor path above is the integration
  route, not yet implemented.
- Service Worker requires a secure context (HTTPS or localhost); it works on the
  preview host and on localhost.
- Export/import is JSON only. No cloud sync, voice, or multimodal features yet.

## Roadmap (not yet implemented)

Android APK packaging with bundled on-device inference, voice I/O, tool calling,
custom system prompts, encrypted local storage, and conversation synchronization.
