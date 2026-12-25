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
| Path | `downloads/raj-ai-debug.apk` (copy of `android/app/build/outputs/apk/debug/app-debug.apk`) |
| Size | 10,927,190 bytes (~10.4 MiB) |
| **SHA-256** | `404b2bc286a02fc70e558470da2d892e6a525feb1be0b0d3176be831ef711523` |
| Package | `com.amishraj.rajai` (versionCode 2, versionName 2.0) |
| minSdk / targetSdk | 24 / 36 |
| Native ABI | `arm64-v8a` only |
| Bundled lib | `lib/arm64-v8a/librajai_llama.so` (6,716,024 B, SHA-256 `4ff386af4c48155c638c80a990e7ae2c22d5f801aae7a3992c372d2cb2a7be48`) |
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
| GGUF parser unit tests (JVM) | **PASS** | `./gradlew :app:testDebugUnitTest` → `GgufInfoTest` 16/16 (v1/v2/v3, real Qwen header, little-endian uint64, large+nested arrays, corrupt/truncated) |
| Web/JS unit tests | **PASS** | `npm test` → 50/50 |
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

---

# Manual Verification Procedure — Vivo V2207 (vivo, arm64, ~5.8 GB RAM)

Status of this run: **NOT EXECUTED / BLOCKED** — the build sandbox has no USB
access to the phone (`adb devices` → empty) and no KVM/emulator. Every step
below must be run on the physical Vivo V2207 and each row filled in from real
evidence. Nothing is pre-marked as passing.

## What changed in this build (why re-test)

**Primary fix — little-endian GGUF decoding.** The Android parser used
`DataInputStream.readLong()` for the GGUF v2/v3 counts. `DataInputStream` is
**big-endian**, but GGUF is **little-endian**. For the official Qwen file the
header bytes are `kvCount = 1a 00 00 00 00 00 00 00` (26). Big-endian decoding
produced `0x1a00000000000000 ≈ 1.87×10¹⁸`, which failed the sanity check and
returned **"Corrupt metadata"** — the exact import error. All multi-byte reads
(`readCount`, int16/uint16, int32/uint32, int64/uint64, float, double) are now
little-endian; v1 stays 32-bit, v2/v3 use 64-bit lengths.

**Secondary fixes (low-RAM safety):**

- `GgufInfo.kt`: metadata parse is best-effort; magic+version decide validity;
  large arrays (e.g. the ~150k-token vocab) are skipped without allocating;
  `Throwable` is caught so `OutOfMemoryError` can never discard a model.
- `RajAINativePlugin.kt`: `listModels()` isolates each file in `try/catch`;
  download/import validate by **magic only**, so a good GGUF is never deleted
  because optional metadata failed to parse.

Regression coverage: `android/app/src/test/java/com/amishraj/rajai/GgufInfoTest.kt`
(16 JVM tests) includes the **real 256-byte Qwen2.5-0.5B Q4_K_M header** and
asserts `tensorCount = 291`, `kvCount = 26`, `architecture = qwen2`.

This procedure specifically verifies those fixes on real hardware.

## Artifact under test

| Field | Value |
| ----- | ----- |
| APK | `downloads/raj-ai-debug.apk` |
| SHA-256 | `404b2bc286a02fc70e558470da2d892e6a525feb1be0b0d3176be831ef711523` |
| Package | `com.amishraj.rajai` |
| Model | Qwen2.5 0.5B Instruct Q4_K_M — 491,400,032 bytes |
| URL | `https://huggingface.co/Qwen/Qwen2.5-0.5B-Instruct-GGUF/resolve/main/qwen2.5-0.5b-instruct-q4_k_m.gguf` |
| Native log tag | `RajAINative` |
| App-private model dir | `/data/data/com.amishraj.rajai/files/models/` |

## Prerequisites

1. **Install ADB** on a PC (or use Android Studio → Logcat). USB-debugging ON on
   the phone (Settings → About phone → tap Build number 7× → Developer options →
   USB debugging).
2. Connect phone by USB, accept the "Allow USB debugging" prompt, then confirm:
   ```
   adb devices          # must list the V2207 as "device"
   ```
3. Keep the phone **charging** and **screen on** during download (vivo may kill
   background work; also disable battery optimization for RAJ AI in
   Settings → Battery → RAJ AI → Allow background activity).
4. Free storage ≥ 2 GB (Settings → Storage). Confirm: `adb shell df -h /data`.

## Steps (record evidence for each)

**1. Install & startup**
```
adb install -r downloads/raj-ai-debug.apk
adb shell am start -n com.amishraj.rajai/.MainActivity
adb logcat -c && adb logcat | grep -iE "RajAINative|rajai|AndroidRuntime|FATAL"
```
- [ ] App launches to the chat screen, no crash dialog.
- [ ] Logcat shows **no** `FATAL EXCEPTION` / `AndroidRuntime`.
- Evidence: paste first ~40 logcat lines after launch.

**2. Download the Qwen model**
- In app → Settings/Models → "Download models" catalog → **Qwen2.5 0.5B Instruct**
  → Download. (Or paste the URL above into the manual-URL download box.)
- [ ] Progress advances 0→100%.
- [ ] At 100% the model appears under **Installed models** (this is the bug
      being fixed — it must NOT disappear).
- Evidence: screenshot at 100% + `adb shell ls -l /data/data/com.amishraj.rajai/files/models/`
  (debug build is debuggable, so `run-as` also works:
  `adb shell run-as com.amishraj.rajai ls -l files/models/`).

**3. Confirm 100% / file size**
```
adb shell run-as com.amishraj.rajai ls -l files/models/
```
- [ ] File exists, size **exactly 491,400,032** bytes (or the renamed copy with
      the same size), name ends `.gguf`.

**4. GGUF integrity & metadata parsing**
```
adb shell run-as com.amishraj.rajai head -c 4 files/models/<name>.gguf   # "GGUF"
```
- [ ] First 4 bytes are `GGUF`.
- [ ] In the model card, architecture shows **qwen2**, quantization **Q4_K_M**,
      context **32768** (metadata parsed OK). If metadata is partial the card
      still lists the model (best-effort fix) — note it.
- Evidence: screenshot of the model card + the `head` output.

**5. Import into Installed Models**
- If you downloaded via catalog it is already installed; otherwise use
  **Import GGUF model** and pick the file. Then pull-to-refresh / reopen the
  Models screen.
- [ ] Model listed under **Installed models** with correct size.

**6. Force-close and restart**
```
adb shell am force-stop com.amishraj.rajai
adb shell am start -n com.amishraj.rajai/.MainActivity
```
- [ ] App restarts cleanly.

**7. Persistence after restart**
- Go to Models → Installed models.
- [ ] The Qwen model is **still listed** after restart (persistence + no
      disappearing-model regression).
- Evidence: screenshot post-restart + `run-as ... ls -l files/models/`.

**8. Load & offline inference**
```
adb logcat -c && adb logcat | grep -iE "RajAINative|llama|memory|OOM"
```
- Load the model; send: "Explain photosynthesis in two sentences."
- [ ] Model loads (logcat `Model loaded successfully`), no `INSUFFICIENT_MEMORY`.
- [ ] A coherent answer streams token-by-token.
- [ ] Per-message stats show tok/s > 0.
- Evidence: screenshot of reply + logcat load lines + `adb shell dumpsys meminfo com.amishraj.rajai | grep TOTAL`.

**9. Airplane mode inference**
- Enable Airplane mode (or `adb shell svc wifi disable; adb shell svc data disable`).
- Send another prompt.
- [ ] Answer still generates fully with no network.
- Evidence: screenshot showing airplane icon + reply.

**10. Log audit**
```
adb logcat -d | grep -iE "FATAL|AndroidRuntime|OutOfMemory|RajAINative|NativeBridge|LOAD_FAILED|DOWNLOAD_FAILED"
```
- [ ] No `FATAL`, no `OutOfMemoryError`, no `listModels` rejection, no native
      bridge errors, no model-load failures during steps 1–9.
- Evidence: paste filtered logcat (whole session) here.

## Results table (fill from device)

| Check | Result | Evidence |
| ----- | ------ | -------- |
| 1 Install + startup | | |
| 2 Download reaches 100% | | |
| 2 Model stays in Installed Models | | |
| 3 File size = 491,400,032 B | | |
| 4 Magic = GGUF | | |
| 4 Metadata parsed (qwen2/Q4_K_M/32768) | | |
| 5 Imported into Installed Models | | |
| 6 Force-close + restart OK | | |
| 7 Persists after restart | | |
| 8 Load + offline inference | | |
| 9 Airplane-mode inference | | |
| 10 No crashes / OOM / bridge errors | | |

**Overall verdict:** NOT EXECUTED (blocked: no device in build sandbox). Fill in
from the Vivo V2207; only then mark DEVICE VERIFIED.
