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
  ai/inference/           InferenceEngine boundary: HTTP server + native plugin
  storage/                IndexedDB database + conversations/messages/settings
  offline/                Network status, service worker registration, cache manager
  services/               API clients (api.js, localApi.js), export/import
  styles/                 main / chat / responsive CSS
public/                   manifest, service worker, offline page, icons
scripts/build.js          Copies the app into dist/ for production
models/                   GGUF model files (gitignored)
tests/                    Node test-runner unit tests
capacitor.config.json     Capacitor app id / name / webDir / scheme
android/                  Native Android project (package com.amishraj.rajai)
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

- Node.js 18+ (Node 22 required for the Capacitor 8 CLI).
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

## Android app (Capacitor)

RAJ AI ships as a Capacitor 8 hybrid app: the existing vanilla-JS frontend is
copied into `android/app/src/main/assets/public` and runs in a WebView, while a
Kotlin plugin provides the bridge for on-device inference.

```bash
npm install            # installs @capacitor/core, @capacitor/android, @capacitor/app, @capacitor/cli
npm run build          # build dist/
npx cap sync android   # or: npm run cap:sync
npm run cap:open       # open android/ in Android Studio
npm run android:debug  # cd android && ./gradlew assembleDebug
```

Building an APK requires a JDK 21 and the Android SDK (compileSdk 36). Those are
not installed in this sandbox, so no APK is produced here — the project is
generated and synced but not compiled.

| Setting        | Value                    |
| -------------- | ------------------------ |
| App name       | RAJ AI                   |
| Application ID | `com.amishraj.rajai`     |
| minSdk         | 24                       |
| target/compile | 36                       |
| WebView scheme | `https`                  |

Permissions: only `INTERNET` (optional online AI) and `ACCESS_NETWORK_STATE`.
Cleartext HTTP is disabled; the Android WebView origin is `https://localhost`.

### Android project layout

```
android/app/src/main/
  AndroidManifest.xml
  java/com/amishraj/rajai/
    MainActivity.java          registers RajAINativePlugin
    RajAINativePlugin.kt       Kotlin Capacitor plugin (native bridge)
  res/                         app name, icons, splash, theme
  assets/public/               web build copied by `cap sync`
```

### Native bridge status (important)

`RajAINativePlugin.kt` implements the interface but **llama.cpp is not integrated
yet**:

| Method                | Status                                        |
| --------------------- | --------------------------------------------- |
| `getDeviceInfo`       | implemented (real Android `Build` data)       |
| `getAvailableMemory`  | implemented (real `ActivityManager` data)     |
| `getModelStatus`      | implemented (reports no model)                |
| `getInferenceStatus`  | implemented (reports runtime unavailable)     |
| `loadModel`           | interface only — rejects `NOT_IMPLEMENTED`     |
| `unloadModel`         | interface only — rejects `NOT_IMPLEMENTED`     |
| `generateResponse`    | interface only — rejects `NOT_IMPLEMENTED`     |
| `cancelGeneration`    | implemented safely (reports `cancelled: false`)|

The JavaScript side (`src/services/nativeBridge.js`) never simulates tokens: if
the plugin rejects or is missing, inference fails with a clear error. Remote AI
stays a separate provider and is never used as a silent fallback.

### Hybrid inference architecture

```
LocalProvider
   └─ InferenceEngine (src/ai/inference/)
        ├─ HttpInferenceEngine   → /api/local/* (Node + llama.cpp, web/server)
        └─ NativeInferenceEngine → RajAINative plugin (Android, Phase 2)
RemoteProvider → /api/chat → server-side AI_API_KEY (never exposed)
```

The engine is selected by `runtime: "auto" | "http" | "native"` in Settings
(auto = native when the plugin exists, otherwise HTTP).

### Online mode on Android

The Android WebView has no bundled Node server. For optional remote AI (or HTTP
local inference), set the **RAJ AI backend URL** in Android Settings → Server;
API keys remain on that backend (`AI_API_KEY`), never in the app.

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
- The Android project is generated and synced, but **no APK has been built** in
  this environment (no JDK/Android SDK), and llama.cpp is **not** integrated into
  the Kotlin plugin yet. Native inference does not work until Phase 2.
- Android model download/import UI is not wired to native storage yet.
- Service Worker requires a secure context (HTTPS or localhost); it works on the
  preview host and on localhost.
- Export/import is JSON only. No cloud sync, voice, or multimodal features yet.

## Roadmap (Phase 2+)

1. Build llama.cpp for Android (`arm64-v8a`, `armeabi-v7a`) with the NDK and add
   JNI `loadModel` / `generateResponse` / `cancelGeneration`.
2. Stream tokens from the plugin to `NativeInferenceEngine`.
3. Native GGUF download/import into app-private storage.
4. Sign and release the APK, then add voice I/O, tool calling, and sync.
