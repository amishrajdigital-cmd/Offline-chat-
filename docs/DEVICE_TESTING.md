# RAJ AI — On-Device Testing Report (Phase 3)

This document records **what was actually executed** for on-device inference, what
could not be executed in this environment, and the exact procedure to complete the
hardware verification.

> **Honesty statement.** No physical Android device and no working emulator were
> available in the build sandbox. On-device token generation has **not** been
> observed on hardware here. What *was* verified is listed below, with the commands
> used. Do not treat the "Pending" rows as passing until they are run on a real
> arm64 phone.

## Environment used for this build

| Item | Value |
| ---- | ----- |
| Host | x86_64 Linux, 4 vCPU, ~19 GB RAM |
| Node | v22.23.5 |
| JDK | Temurin 21 (`/opt/jdk21`) |
| Android SDK | platform 36, build-tools 36.0.0 (`/opt/android-sdk`) |
| NDK | 28.2.13676358 |
| CMake | 3.22.1 |
| Emulator / KVM | **absent** (`/dev/kvm` missing, no emulator package) |
| Physical device | **none attached** (`adb devices` → empty) |

## Audited APK artifact (final build)

| Field | Value |
| ----- | ----- |
| Path | `android/app/build/outputs/apk/debug/app-debug.apk` |
| Size | 10,963,700 bytes (~10.5 MiB) |
| **SHA-256** | `d8899f78d209660bdd35ac979b00b9da296080b272a559df41d92e5476ddcafd` |
| Package | `com.amishraj.rajai` (versionCode 2, versionName 2.0) |
| minSdk / targetSdk | 24 / 36 |
| Native ABI | `arm64-v8a` only |
| Bundled lib | `lib/arm64-v8a/librajai_llama.so` (6,716,024 B, SHA-256 `dddb94160b50d99a6adc5d235a289367be9dfacc6e61221e2076d4692168a1e4`) |
| Signature | APK Signature Scheme **v2**, `apksigner verify` → OK |
| Permissions | `INTERNET`, `ACCESS_NETWORK_STATE` (+ generated `DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION`) |
| ELF | ELF64 AArch64, PIE, stripped; needs only `libandroid/liblog/libm/libdl/libc` |
| 16 KB page align | Yes (LOAD align `0x4000`) — Android 15+/Play compatible |

Because there is no KVM and no device, and the shipped `.so` is `arm64-v8a` only
(it cannot execute on an x86_64 host), the on-device path could not be run here.

## Verified in this environment (with evidence)

| Check | Result | How |
| ----- | ------ | --- |
| Native library compiles for arm64-v8a | **PASS** | `./gradlew :app:assembleDebug` → BUILD SUCCESSFUL |
| APK produced | **PASS** | `android/app/build/outputs/apk/debug/app-debug.apk` (~11 MB) |
| APK ships only arm64 lib | **PASS** | `unzip -l` shows `lib/arm64-v8a/librajai_llama.so` only (6,716,024 B) |
| JNI symbols exported | **PASS** | `llvm-nm -D` shows `nativeInit/LoadModel/Generate/Cancel/Status/…` |
| Plugin methods compiled | **PASS** | `strings classes*.dex` shows `downloadModel`, `cancelDownload`, `pickModel`, `nativeGenerate` |
| Permissions minimal | **PASS** | `aapt2 dump permissions` → `INTERNET`, `ACCESS_NETWORK_STATE` only |
| APK signature valid | **PASS** | `apksigner verify` → v2 scheme OK |
| Native lib is AArch64 PIE | **PASS** | `readelf -h` → ELF64 AArch64; `readelf -d` → system libs only |
| 16 KB page aligned | **PASS** | LOAD segments align `0x4000` |
| Web assets bundled | **PASS** | 49 `assets/public/*` files incl. `index.html`, `src/main.js`, `sw.js` |
| No GGUF shipped in APK | **PASS** | `unzip -Z1 \| grep .gguf` → 0 |
| Real GGUF inference (host, same llama.cpp v1.1.1 + same prompt/sampling path) | **PASS** | host build generated 11 real tokens from `SmolLM2-135M-Instruct-Q4_K_M.gguf`, exit 0 |
| Web/JS unit tests | **PASS** | `npm test` → 46/46 |
| Web production build | **PASS** | `npm run build` |
| Web server root + health | **PASS** | `GET /` and `/api/health` → 200 |

## Pending — must be run on a real arm64 device

| Check | Status |
| ----- | ------ |
| APK installs and launches | Pending (no device) |
| GGUF import from storage works | Pending |
| GGUF download-by-URL works | Pending |
| Model loads via llama.cpp on-device | Pending |
| Real on-device token generation | Pending |
| Streaming tokens appear incrementally | Pending |
| Stop/cancel keeps partial output | Pending |
| Airplane-mode inference works | Pending |
| RAM usage / tokens-per-second measured | Pending |
| No crash under low memory | Pending |

## Procedure to complete the report on hardware

Prereqs: an **arm64-v8a** Android 7.0+ (minSdk 24) phone, USB debugging on, a
`~135M–1.5B` Q4_K_M GGUF file (e.g. SmolLM2-135M/360M, Qwen2.5-0.5B).

```bash
# 1. Build (host)
npm install
npm run build
npx cap sync android
npm run android:debug

# 2. Install
adb install -r android/app/build/outputs/apk/debug/app-debug.apk
adb shell am start -n com.amishraj.rajai/.MainActivity

# 3. Watch logs while exercising the app
adb logcat -s RajAINative Capacitor/Console
```

Then in the app:

1. **Models → Import GGUF model** → pick a `.gguf`; confirm it appears with
   architecture/quantisation and a compatibility badge.
2. (Alternative) **Models → Download from URL** → paste a direct `.gguf` link;
   confirm the progress bar advances to 100% and the model appears.
3. Tap **Load & use**; confirm status pill shows **Loading model → Local ready**.
4. Send a prompt; confirm tokens stream in, and the per-message `tok/s` appears.
5. Press **Stop** mid-generation; confirm the partial answer is kept.
6. **Enable airplane mode**, send another prompt; confirm it still answers
   (fully offline) — status pill reads **Offline ready**.
7. Record RAM and speed:
   ```bash
   adb shell dumpsys meminfo com.amishraj.rajai | grep -iE 'TOTAL|Native Heap'
   ```
8. Unload the model, then delete it; confirm no crash and storage is freed.

### Results template (fill in on device)

| Metric | Value |
| ------ | ----- |
| Device / SoC | |
| Android version / SDK | |
| Model file / size | |
| Load time | |
| Tokens generated | |
| Generation time | |
| Tokens per second | |
| Peak RAM (meminfo TOTAL PSS) | |
| Airplane-mode result | |
| Crashes observed | |

## Known limitations affecting on-device testing

- Only `arm64-v8a` is packaged; x86_64 emulators cannot run this APK.
- Debug-signed APK only; not a Play Store release build.
- Model download is **HTTPS-only** (cleartext HTTP is disabled app-wide), direct
  URL — no in-app curated catalog on Android yet.
- Download, import and load share one background executor, so a long download
  blocks a concurrent model load (they serialize).
