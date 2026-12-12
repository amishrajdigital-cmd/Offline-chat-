# RAJ AI

RAJ AI is a local-first, offline-capable AI assistant. Conversations are stored
on-device with IndexedDB, the app shell works offline after the first visit, and
inference runs **with llama.cpp** against real GGUF model files — on the Node
server for the web build, and **natively on-device (JNI/NDK)** inside the Android
app. No simulated answers, and no silent fallback to a remote API.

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
- **Real on-device inference in the Android app** via a bundled llama.cpp
  (`librajai_llama.so`, arm64-v8a) and a Kotlin JNI bridge — import a GGUF from
  storage or download one by URL into app-private storage, load it, and stream
  tokens without any server.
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
  app/src/main/cpp/       JNI engine + pinned llama.cpp (CMake/FetchContent)
  app/src/main/java/.../   Kotlin plugin, JNI wrapper, GGUF parser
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

Building an APK requires JDK 21 and the Android SDK/NDK. In this sandbox those
were installed (JDK 21, SDK platform 36, build-tools 36.0.0, CMake 3.22.1, NDK
28.2.13676358) and a debug APK **is** built:

```bash
npm run android:debug   # → android/app/build/outputs/apk/debug/app-debug.apk
```

The APK is ~11 MB and contains only `lib/arm64-v8a/librajai_llama.so` (stripped
to ~6.8 MB); llama.cpp is statically linked, so no extra `.so` files ship.

### Install on a phone

The debug APK is signed with the debug key, so it installs directly via `adb`
(no Play Store / release signing needed for testing):

```bash
# Enable Developer options → USB debugging on the phone, then:
adb install -r android/app/build/outputs/apk/debug/app-debug.apk
```

Or copy `app-debug.apk` to the device and open it (allow "install unknown apps"
for your file manager). Requires an **arm64-v8a** Android 7.0+ (minSdk 24)
device. First run:

1. Open **Models** and either **Import GGUF model** (pick a `.gguf` from storage)
   or **Download from URL** (paste a direct `.gguf` link).
2. Tap **Load & use** on the model, then chat. Turn on airplane mode to confirm it
   runs fully offline.

See [`docs/DEVICE_TESTING.md`](docs/DEVICE_TESTING.md) for the full on-device
verification procedure and results.

| Setting        | Value                    |
| -------------- | ------------------------ |
| App name       | RAJ AI                   |
| Application ID | `com.amishraj.rajai`     |
| minSdk         | 24                       |
| target/compile | 36                       |
| ABI            | `arm64-v8a`              |
| WebView scheme | `https`                  |

Permissions: only `INTERNET` (optional online AI) and `ACCESS_NETWORK_STATE`.
Cleartext HTTP is disabled; the Android WebView origin is `https://localhost`.

### Android project layout

```
android/app/src/main/
  AndroidManifest.xml
  cpp/
    CMakeLists.txt             pins llama.cpp v1.1.1 (FetchContent + SHA256)
    rajai_llama.cpp            JNI engine: load/generate/cancel, chat template
  java/com/amishraj/rajai/
    MainActivity.java          registers RajAINativePlugin
    RajAINativePlugin.kt       Capacitor plugin (native bridge)
    NativeInference.kt         System.loadLibrary + JNI declarations
    GgufInfo.kt                GGUF header/metadata parser + memory estimate
  res/                         app name, icons, splash, theme
  assets/public/               web build copied by `cap sync`
```

### Native engine (llama.cpp)

llama.cpp is vendored by CMake `FetchContent` and pinned to **v1.1.1**
(commit `1579b02545274244eb159d204218d8dfab37baf0`, tarball SHA256
`4dbb399c78926173db017bf6305c2293193d6701def327ecb886790ec8016862`). It is built
CPU-only, statically linked into `librajai_llama.so`. Because Bionic lacks
`posix_madvise`, the `llama` target maps `posix_madvise`/`POSIX_MADV_*` onto
`madvise`/`MADV_*`. `-O2` is forced for the `llama`/`ggml` targets even in Debug
builds so inference is usable.

Exported JNI methods (`llvm-nm` verified):

| JNI method           | Purpose                                             |
| -------------------- | --------------------------------------------------- |
| `nativeInit`         | one-time `llama_backend_init`                       |
| `nativeVersion`      | llama.cpp build/version string                      |
| `nativeLoadModel`    | load a GGUF with context/thread/GPU options         |
| `nativeUnloadModel`  | free model + context                                |
| `nativeIsLoaded`     | loaded-state check                                  |
| `nativeModelInfo`    | JSON: model/context/params                          |
| `nativeStatus`       | JSON: runtime + loaded state                        |
| `nativeCancel`       | set the cancel flag for the active generation       |
| `nativeGenerate`     | build prompt, decode, stream UTF-8 tokens to Kotlin |

### Native bridge status

`RajAINativePlugin.kt` is fully implemented against the JNI engine:

| Method                | Status                                                       |
| --------------------- | ------------------------------------------------------------ |
| `getDeviceInfo`       | implemented (real Android `Build` data)                      |
| `getAvailableMemory`  | implemented (real `ActivityManager` data)                    |
| `getModelStatus`      | implemented (real loaded-model state)                        |
| `getInferenceStatus`  | implemented (real runtime/version from `nativeVersion`)      |
| `getModelInfo`        | implemented (GGUF header parse)                              |
| `listModels`          | implemented (scans `filesDir/models`)                        |
| `pickModel`           | implemented (`ACTION_OPEN_DOCUMENT`, GGUF validation, copy)  |
| `downloadModel`       | implemented (HTTPS download → app storage, progress events)  |
| `cancelDownload`      | implemented (aborts the active download)                     |
| `deleteModel`         | implemented (path-traversal guarded)                         |
| `loadModel`           | implemented (real llama.cpp load, memory guard)              |
| `unloadModel`         | implemented (refused while generating)                       |
| `generateResponse`    | implemented (streams `generationToken`/`generationStatus`)   |
| `cancelGeneration`    | implemented (atomic cancel flag)                             |

Model import validates the GGUF magic and architecture before copying the file
into app-private storage (`filesDir/models`). A load is refused if the estimated
model size exceeds ~85% of available memory, and load/unload while busy are
rejected with clear errors. The JS side (`src/services/nativeBridge.js`) never
simulates tokens: if the plugin rejects or is missing, inference fails with a
clear error. Remote AI stays a separate provider and is never a silent fallback.

### Hybrid inference architecture

```
LocalProvider
   └─ InferenceEngine (src/ai/inference/)
        ├─ HttpInferenceEngine   → /api/local/* (Node + llama.cpp, web/server)
        └─ NativeInferenceEngine → RajAINative plugin → JNI llama.cpp (Android)
RemoteProvider → /api/chat → server-side AI_API_KEY (never exposed)
```

The engine is selected by `runtime: "auto" | "http" | "native"` in Settings
(auto = native when the plugin exists, otherwise HTTP).

### Online mode on Android

The Android WebView has no bundled Node server. For optional remote AI (or HTTP
local inference), set the **RAJ AI backend URL** in Android Settings → Server;
API keys remain on that backend (`AI_API_KEY`), never in the app. On-device local
inference needs no backend at all.

## Tests

```bash
npm test                     # 45 Node unit tests (web + JS engine boundary)
```

Android instrumentation tests (require a connected device/emulator):

```bash
cd android && ./gradlew connectedDebugAndroidTest
```

`android/app/src/androidTest/.../NativeEngineTest.kt` checks that the native
library loads, reports a version, and exposes its API. Token-generation tests
skip gracefully when no GGUF is present on the device.

## Offline behaviour

- The Service Worker caches the app shell (HTML, CSS, JS modules, manifest, icons)
  and uses a network-first strategy for code/navigation, so updates are picked up.
- Navigating offline serves the cached shell, falling back to `offline.html`.
- API responses are **never** cached.
- Conversations and messages remain readable and editable offline. With a model
  loaded, local inference keeps working without internet access.

## Android on-device inference (implemented)

On-device inference is live: llama.cpp v1.1.1 is compiled into
`librajai_llama.so` for `arm64-v8a` and driven through a Kotlin JNI bridge, so
the Android app runs GGUF models with no server and no network.

Flow: `LocalProvider` → `NativeInferenceEngine` → `RajAINativePlugin.kt` →
`NativeInference.kt` → `librajai_llama.so` (`nativeGenerate`). Tokens are streamed
back as `generationToken` events; Stop calls `nativeCancel`.

Model files: import a `.gguf` via **Models → Import GGUF model** (system document
picker) **or download one by URL** via **Models → Download from URL**. Both paths
validate the GGUF magic + architecture and copy the file into app-private
storage (`filesDir/models`); no model ships inside the APK. Downloading is the
only online step — once the file is on the device, loading and generation are
fully offline.

Low-memory guidance for phones: Q4_K_M quantisation, 0.5B–1.5B parameter models,
context 1024–2048, 1–2 threads, memory-mapped weights, and a single sequence. The
plugin refuses to load a model estimated to exceed ~85% of available RAM.

### Verification status

- **Native compilation:** verified — `assembleDebug` produced `app-debug.apk`
  (arm64-v8a, ~11 MB) with the JNI symbols and the `downloadModel`/
  `cancelDownload` plugin methods present.
- **Real inference:** verified on the host — the same llama.cpp v1.1.1 and the
  same prompt/sampling path used by the JNI code generated real tokens from
  `SmolLM2-135M-Instruct-Q4_K_M.gguf` (11 tokens, exit 0).
- **On-device generation:** not executed in this sandbox — there is no KVM, no
  emulator, and no ARM device, and an arm64 `.so` cannot run on the x86_64 host.
  See [`docs/DEVICE_TESTING.md`](docs/DEVICE_TESTING.md) for the exact procedure
  and the report of what was (and was not) verified on hardware.

## Limitations

- The web build still runs inference on the Node server; the browser does not run
  a model in-tab. Native inference is Android-only.
- On-device token generation was not executed in this sandbox (no KVM/ARM
  device); compilation, APK packaging, native download wiring, and real GGUF
  inference on the host were verified, but hardware confirmation is pending. Run
  the procedure in `docs/DEVICE_TESTING.md` on a real arm64 phone.
- Only `arm64-v8a` is built; add `armeabi-v7a`/`x86_64` filters if needed (each
  adds a statically linked llama.cpp, growing the APK).
- On Android, model **download** takes a direct URL (e.g. a Hugging Face `.gguf`
  link); the curated catalog with sizes/RAM hints is a web/server feature.
- Service Worker requires a secure context (HTTPS or localhost); it works on the
  preview host and on localhost.
- Export/import is JSON only. No cloud sync, voice, or multimodal features yet.

## Roadmap (Phase 4+)

1. Confirm on-device generation on real arm64 hardware; add `armeabi-v7a`/`x86_64`.
2. Bring the curated catalog (with size/RAM hints) into the native download UI.
3. Sign and release the APK; add voice I/O, tool calling, and sync.
