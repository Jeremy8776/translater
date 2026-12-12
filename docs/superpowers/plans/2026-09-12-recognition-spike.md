# Streaming Recognition Spike Implementation Plan

**Continuation status (12 September):** The [implementation and reproduction notes](../../RECOGNITION_CONTINUATION.md) supersede the source-build, model-size, Exynos and PCM-bridge assumptions below. A native ARM64 diagnostic is installed on the S24; [partial measurements](../../RECOGNITION_MEASUREMENTS.md) exist. Hardware acceptance remains incomplete. The original checklist is preserved as planning history.

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Establish, with measurements from the Galaxy S24 Plus, whether on-device streaming speech recognition can meet the latency and endurance the design requires, before any pipeline is built around it.

**Architecture:** A deliberately minimal vertical slice. sherpa-onnx is built for arm64-v8a and exposed through a thin JNI-backed native module. The existing `TranslatorAudioProbe` capture loop is reused to feed it rather than building the production capture engine. A diagnostic screen reports the numbers. Nothing here is the shipping pipeline.

**Tech Stack:** sherpa-onnx built from source with the Android NDK, streaming Zipformer bilingual zh-en model, Kotlin/Java JNI bindings, TypeScript for provisioning and the diagnostic surface.

**Scope:** Plan 2 of the rung 1 sequence in [the ambient conversation translation design](../specs/2026-09-12-ambient-conversation-translation-design.md). Plan 1 (conversation core) is merged.

---

## Why this is a spike and not a feature

The design chose on-device processing. That choice rests on an untested assumption: that
an Exynos 2400 can run streaming recognition fast enough, in enough memory, without
thermal throttling, for the length of a dinner. sherpa-onnx has no official Android
artifact and must be built from source, so the integration cost is real and is paid before
any of that is known.

If the numbers are bad, the correct response is to revisit the compute decision, not to
build a foreground service and a provisioning interface on top of an engine that cannot
hold the latency budget. This plan therefore optimises for evidence per hour, and its
deliverable is a decision, not a feature.

**Exit criteria are stated up front so the result cannot be rationalised afterwards.**

| Measure | Supports on-device | Marginal | Fails |
| --- | --- | --- | --- |
| Real-time factor, sustained | below 0.5 | 0.5 to 0.9 | at or above 1.0 |
| First partial after speech onset | under 300 ms | 300 to 700 ms | over 700 ms |
| Peak resident memory for the recogniser | under 400 MB | 400 to 700 MB | over 700 MB |
| Thermal status after 10 minutes | `NONE` or `LIGHT` | `MODERATE` | `SEVERE` or worse |
| Model load time, cold | under 3 s | 3 to 8 s | over 8 s |

A "fails" in real-time factor or thermal status blocks the on-device path on its own. Two
or more "marginal" results are a prompt to reconsider before continuing to plan 3.

---

## File Structure

| File | Responsibility |
| --- | --- |
| Create `scripts/build-sherpa-android.ps1` | Reproducible arm64-v8a build, copies `.so` files into `jniLibs/` |
| Create `src/services/modelProvisioning.ts` | Model manifest, download, integrity verification, readiness state |
| Create `native/recognition/SherpaRecognizerModule.java` | Thin bridge: load model, feed samples, emit partial and final text with timings |
| Create `native/recognition/RecognitionMetrics.java` | Real-time factor, latency, memory and thermal sampling |
| Modify `native/speech/TranslatorSpeechPackage.java` | Register the two new native modules |
| Create `src/components/RecognitionSpike.tsx` | Diagnostic surface: start, live text, live numbers |
| Modify `src/components/SettingsModal.tsx` | Mount the diagnostic surface beside the existing microphone test |
| Create `tests/model-provisioning.test.mjs` | Tests for the provisioning logic |

`native/recognition/` is a new package so the spike stays separable from the shipping
speech bridge and can be deleted wholesale if the numbers fail.

---

## Task 1: Model provisioning

The only part of this spike with meaningful pure logic, so it is built test-first. Models
are downloaded rather than bundled: the debug APK is already 180 MB and the recognition
model set adds roughly 80 MB.

**Files:**
- Create: `src/services/modelProvisioning.ts`
- Test: `tests/model-provisioning.test.mjs`

- [ ] **Step 1: Write the failing tests**

Create `tests/model-provisioning.test.mjs`:

```javascript
import test from 'node:test';
import assert from 'node:assert/strict';
import { sourceLoader } from './load-source.mjs';

const manifest = {
    id: 'zipformer-bilingual-zh-en',
    files: [
        { name: 'encoder.onnx', bytes: 100, sha256: 'aaa' },
        { name: 'decoder.onnx', bytes: 50, sha256: 'bbb' },
    ],
};

/** A filesystem double: records writes and reports whatever we seed into it. */
function fakeStorage(existing = {}) {
    const state = { ...existing };
    return {
        state,
        async info(name) { return state[name] ? { exists: true, size: state[name].bytes } : { exists: false, size: 0 }; },
        async digest(name) { return state[name]?.sha256 ?? ''; },
        async remove(name) { delete state[name]; },
        async download(url, name, onProgress) {
            onProgress?.(0.5);
            state[name] = { bytes: manifest.files.find(file => file.name === name).bytes, sha256: name === 'encoder.onnx' ? 'aaa' : 'bbb' };
            return true;
        },
    };
}

test('a complete verified model set reports ready without downloading', async () => {
    const storage = fakeStorage({ 'encoder.onnx': { bytes: 100, sha256: 'aaa' }, 'decoder.onnx': { bytes: 50, sha256: 'bbb' } });
    let downloads = 0;
    storage.download = async () => { downloads++; return true; };
    const { ModelProvisioner } = sourceLoader()('src/services/modelProvisioning.ts');
    const provisioner = new ModelProvisioner(manifest, storage, () => 'https://example.test/');
    assert.equal(await provisioner.isReady(), true);
    await provisioner.ensure();
    assert.equal(downloads, 0, 'a verified set is never re-downloaded');
});

test('a missing file is downloaded and progress is reported', async () => {
    const storage = fakeStorage({ 'encoder.onnx': { bytes: 100, sha256: 'aaa' } });
    const progress = [];
    const { ModelProvisioner } = sourceLoader()('src/services/modelProvisioning.ts');
    const provisioner = new ModelProvisioner(manifest, storage, () => 'https://example.test/');
    assert.equal(await provisioner.isReady(), false);
    await provisioner.ensure(update => progress.push(update.file));
    assert.equal(await provisioner.isReady(), true);
    assert.deepEqual(progress, ['decoder.onnx'], 'only the missing file was fetched');
});

test('a file whose digest does not match is discarded and fetched again', async () => {
    const storage = fakeStorage({ 'encoder.onnx': { bytes: 100, sha256: 'corrupt' }, 'decoder.onnx': { bytes: 50, sha256: 'bbb' } });
    const { ModelProvisioner } = sourceLoader()('src/services/modelProvisioning.ts');
    const provisioner = new ModelProvisioner(manifest, storage, () => 'https://example.test/');
    assert.equal(await provisioner.isReady(), false);
    await provisioner.ensure();
    assert.equal(storage.state['encoder.onnx'].sha256, 'aaa', 'the corrupt file was replaced');
});

test('a truncated file is treated as absent rather than usable', async () => {
    const storage = fakeStorage({ 'encoder.onnx': { bytes: 12, sha256: 'aaa' }, 'decoder.onnx': { bytes: 50, sha256: 'bbb' } });
    const { ModelProvisioner } = sourceLoader()('src/services/modelProvisioning.ts');
    const provisioner = new ModelProvisioner(manifest, storage, () => 'https://example.test/');
    assert.equal(await provisioner.isReady(), false);
});

test('a download that still fails verification raises rather than reporting ready', async () => {
    const storage = fakeStorage();
    storage.download = async (url, name) => { storage.state[name] = { bytes: 1, sha256: 'wrong' }; return true; };
    const { ModelProvisioner } = sourceLoader()('src/services/modelProvisioning.ts');
    const provisioner = new ModelProvisioner(manifest, storage, () => 'https://example.test/');
    await assert.rejects(() => provisioner.ensure(), /could not be verified/i);
});

test('the download url is built from the base and the file name', async () => {
    const storage = fakeStorage();
    const urls = [];
    storage.download = async (url, name) => { urls.push(url); storage.state[name] = { bytes: manifest.files.find(f => f.name === name).bytes, sha256: name === 'encoder.onnx' ? 'aaa' : 'bbb' }; return true; };
    const { ModelProvisioner } = sourceLoader()('src/services/modelProvisioning.ts');
    await new ModelProvisioner(manifest, storage, () => 'https://example.test/models/').ensure();
    assert.deepEqual(urls, ['https://example.test/models/encoder.onnx', 'https://example.test/models/decoder.onnx']);
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npm.cmd test`
Expected: FAIL, `src/services/modelProvisioning.ts` cannot be loaded. The 49 existing tests
still pass.

- [ ] **Step 3: Write the implementation**

Create `src/services/modelProvisioning.ts`:

```typescript
export interface ModelFile { name: string; bytes: number; sha256: string; }
export interface ModelManifest { id: string; files: ModelFile[]; }
export interface ProvisionProgress { file: string; fraction: number; }

/**
 * The filesystem operations this needs, named so the provisioner can be tested without a
 * device. The Android implementation is supplied in task 3.
 */
export interface ModelStorage {
    info(name: string): Promise<{ exists: boolean; size: number }>;
    digest(name: string): Promise<string>;
    remove(name: string): Promise<void>;
    download(url: string, name: string, onProgress?: (fraction: number) => void): Promise<boolean>;
}

/**
 * Models are downloaded rather than shipped inside the binary, so every file must be
 * proven complete and uncorrupted before a session is allowed to rely on it. A partially
 * written model would otherwise fail deep inside the recogniser with an opaque error.
 */
export class ModelProvisioner {
    constructor(
        private manifest: ModelManifest,
        private storage: ModelStorage,
        private baseUrl: () => string,
    ) {}

    /** Size is checked before the digest because it is far cheaper and catches truncation. */
    private async isValid(file: ModelFile): Promise<boolean> {
        const info = await this.storage.info(file.name);
        if (!info.exists || info.size !== file.bytes) return false;
        return await this.storage.digest(file.name) === file.sha256;
    }

    /** True only when every file in the manifest is present and verified. */
    async isReady(): Promise<boolean> {
        for (const file of this.manifest.files) {
            if (!await this.isValid(file)) return false;
        }
        return true;
    }

    /** Fetch whatever is missing or corrupt. Verified files are never re-downloaded. */
    async ensure(onProgress?: (progress: ProvisionProgress) => void): Promise<void> {
        for (const file of this.manifest.files) {
            if (await this.isValid(file)) continue;
            await this.storage.remove(file.name);
            await this.storage.download(
                this.baseUrl() + file.name,
                file.name,
                fraction => onProgress?.({ file: file.name, fraction }),
            );
            if (!await this.isValid(file)) {
                throw new Error(`The model file ${file.name} could not be verified. Check your connection and try again.`);
            }
        }
    }
}
```

- [ ] **Step 4: Run the tests to verify they pass**

Run: `npm.cmd test`
Expected: PASS, 55 tests total (49 existing plus 6 new), 0 failures.

- [ ] **Step 5: Verify typecheck and lint**

Run: `npm.cmd run typecheck` then `npm.cmd run lint`
Expected: both produce no output and exit 0.

- [ ] **Step 6: Commit**

```bash
git add src/services/modelProvisioning.ts tests/model-provisioning.test.mjs
git commit -m "feat: verify downloaded model files before a session relies on them"
```

---

## Task 2: Build sherpa-onnx for arm64-v8a

There is no official AAR or Maven artifact, so the shared libraries are built from source.
Only arm64-v8a is built: the target device reports that ABI and building the other three
would triple the time for no benefit.

**Files:**
- Create: `scripts/build-sherpa-android.ps1`
- Output: `android/app/src/main/jniLibs/arm64-v8a/libonnxruntime.so`
- Output: `android/app/src/main/jniLibs/arm64-v8a/libsherpa-onnx-jni.so`

- [ ] **Step 1: Confirm the NDK is present and note its version**

Run: `ls "$env:LOCALAPPDATA\Android\Sdk\ndk"`
Expected: at least one version directory. Record the version; the build script pins it.
If the directory is missing, install the NDK through Android Studio's SDK Manager before
continuing. Do not proceed without it.

- [ ] **Step 2: Write the build script**

Create `scripts/build-sherpa-android.ps1`:

```powershell
# Builds sherpa-onnx shared libraries for arm64-v8a and installs them into jniLibs.
# There is no official Maven artifact, so the sources are cloned and compiled here.
# Pinned to a tag so a rebuild months from now produces the same binaries.
param(
    [string]$Tag = 'v1.10.32',
    [string]$WorkDir = "$PSScriptRoot\..\.local\sherpa-onnx"
)
$ErrorActionPreference = 'Stop'

if (-not $env:ANDROID_NDK_HOME) {
    $ndkRoot = Join-Path $env:LOCALAPPDATA 'Android\Sdk\ndk'
    $latest = Get-ChildItem $ndkRoot -Directory | Sort-Object Name -Descending | Select-Object -First 1
    if (-not $latest) { throw 'No Android NDK found. Install it from the Android Studio SDK Manager.' }
    $env:ANDROID_NDK_HOME = $latest.FullName
}
Write-Output "Using NDK at $env:ANDROID_NDK_HOME"

if (-not (Test-Path $WorkDir)) {
    git clone --depth 1 --branch $Tag https://github.com/k2-fsa/sherpa-onnx.git $WorkDir
}

Push-Location $WorkDir
try {
    & "$WorkDir\build-android-arm64-v8a.sh"
    if ($LASTEXITCODE -ne 0) { throw "sherpa-onnx build failed with exit code $LASTEXITCODE" }
} finally { Pop-Location }

$target = Join-Path $PSScriptRoot '..\android\app\src\main\jniLibs\arm64-v8a'
New-Item -ItemType Directory -Force -Path $target | Out-Null
foreach ($lib in @('libonnxruntime.so', 'libsherpa-onnx-jni.so')) {
    $found = Get-ChildItem -Path "$WorkDir\build-android-arm64-v8a" -Filter $lib -Recurse |
        Select-Object -First 1
    if (-not $found) { throw "Build finished but $lib was not produced." }
    Copy-Item $found.FullName (Join-Path $target $lib) -Force
    Write-Output ("Installed {0} ({1:N1} MB)" -f $lib, ($found.Length / 1MB))
}
```

- [ ] **Step 3: Run the build**

Run: `powershell -ExecutionPolicy Bypass -File scripts/build-sherpa-android.ps1`
Expected: two `Installed ...` lines. `libonnxruntime.so` should be roughly 15 to 17 MB and
`libsherpa-onnx-jni.so` roughly 2 to 4 MB. The build requires the Git Bash shell that
ships with Git for Windows, because the upstream script is a shell script.

This step is slow, on the order of twenty to forty minutes on a first run. If it fails,
stop and report the error rather than attempting a workaround; a broken native build is
a blocker, not something to route around.

- [ ] **Step 4: Confirm the libraries are the right architecture**

Run: `file android/app/src/main/jniLibs/arm64-v8a/*.so`
Expected: both report `ELF 64-bit LSB shared object, ARM aarch64`.

- [ ] **Step 5: Ignore the build tree, commit the script only**

The cloned sources and build output live under `.local/`, already git-ignored. The `.so`
files are build artefacts of a pinned source tag and must not be committed.

Append to `.gitignore`:

```
# Native build artefacts, reproduced by scripts/build-sherpa-android.ps1
android/app/src/main/jniLibs/
```

```bash
git add scripts/build-sherpa-android.ps1 .gitignore
git commit -m "build: reproducible arm64-v8a sherpa-onnx build script"
```

---

## Task 3: Native recognition bridge and metrics

A deliberately thin bridge. It does not manage sessions, routing or the audio lifecycle;
those belong to the production capture engine in a later plan. It exists to feed samples
in and get text and timings out.

**Files:**
- Create: `native/recognition/SherpaRecognizerModule.java`
- Create: `native/recognition/RecognitionMetrics.java`
- Modify: `native/speech/TranslatorSpeechPackage.java`
- Modify: `plugins/with-translator-speech.cjs`
- Modify: `scripts/sync-native-speech.cjs`

- [ ] **Step 1: Write the metrics collector**

Create `native/recognition/RecognitionMetrics.java`:

```java
package com.translater.recognition;

import android.app.ActivityManager;
import android.content.Context;
import android.os.Build;
import android.os.PowerManager;
import android.os.SystemClock;
import com.facebook.react.bridge.Arguments;
import com.facebook.react.bridge.WritableMap;

/**
 * Numbers that decide whether on-device recognition is viable. Real-time factor is the
 * headline: above 1.0 the recogniser falls permanently behind the speaker and no amount
 * of buffering recovers it.
 */
public final class RecognitionMetrics {
    private final Context context;
    private long audioMs = 0;
    private long computeMs = 0;
    private long firstPartialMs = -1;
    private long speechStartedAt = -1;
    private long peakMemoryKb = 0;

    public RecognitionMetrics(Context context) { this.context = context; }

    /** Called when voice activity begins, so first-partial latency has an origin. */
    public void markSpeechStart() {
        if (speechStartedAt < 0) speechStartedAt = SystemClock.elapsedRealtime();
    }

    /** Called with the wall time spent inside the recogniser for a chunk of audio. */
    public void recordChunk(long audioDurationMs, long elapsedMs) {
        audioMs += audioDurationMs;
        computeMs += elapsedMs;
        sampleMemory();
    }

    /** Called the first time any text is produced after speech began. */
    public void markFirstPartial() {
        if (firstPartialMs < 0 && speechStartedAt >= 0) {
            firstPartialMs = SystemClock.elapsedRealtime() - speechStartedAt;
        }
    }

    /** A new utterance re-arms the latency measurement without losing the totals. */
    public void resetUtterance() { speechStartedAt = -1; firstPartialMs = -1; }

    private void sampleMemory() {
        ActivityManager manager = (ActivityManager) context.getSystemService(Context.ACTIVITY_SERVICE);
        android.os.Debug.MemoryInfo info = new android.os.Debug.MemoryInfo();
        android.os.Debug.getMemoryInfo(info);
        peakMemoryKb = Math.max(peakMemoryKb, info.getTotalPss());
        if (manager == null) return;
    }

    /** Thermal status is only available from Android 10; below that it is reported unknown. */
    private String thermalStatus() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) return "unknown";
        PowerManager power = (PowerManager) context.getSystemService(Context.POWER_SERVICE);
        if (power == null) return "unknown";
        switch (power.getCurrentThermalStatus()) {
            case PowerManager.THERMAL_STATUS_NONE: return "NONE";
            case PowerManager.THERMAL_STATUS_LIGHT: return "LIGHT";
            case PowerManager.THERMAL_STATUS_MODERATE: return "MODERATE";
            case PowerManager.THERMAL_STATUS_SEVERE: return "SEVERE";
            case PowerManager.THERMAL_STATUS_CRITICAL: return "CRITICAL";
            case PowerManager.THERMAL_STATUS_EMERGENCY: return "EMERGENCY";
            case PowerManager.THERMAL_STATUS_SHUTDOWN: return "SHUTDOWN";
            default: return "unknown";
        }
    }

    /** A snapshot for the diagnostic surface. Contains no audio and no recognised text. */
    public WritableMap snapshot() {
        WritableMap map = Arguments.createMap();
        map.putDouble("realTimeFactor", audioMs > 0 ? (double) computeMs / audioMs : 0);
        map.putDouble("audioSeconds", audioMs / 1000.0);
        map.putDouble("firstPartialMs", firstPartialMs);
        map.putDouble("peakMemoryMb", peakMemoryKb / 1024.0);
        map.putString("thermalStatus", thermalStatus());
        return map;
    }
}
```

- [ ] **Step 2: Write the recogniser bridge**

Create `native/recognition/SherpaRecognizerModule.java`. The sherpa-onnx Kotlin and Java
API surface is fixed at the tag pinned in task 2; consult
`.local/sherpa-onnx/android/SherpaOnnx/app/src/main/java/com/k2fsa/sherpa/onnx/` for the
exact class names before writing this file, because they change between releases.

```java
package com.translater.recognition;

import com.facebook.react.bridge.Arguments;
import com.facebook.react.bridge.Promise;
import com.facebook.react.bridge.ReactApplicationContext;
import com.facebook.react.bridge.ReactContextBaseJavaModule;
import com.facebook.react.bridge.ReactMethod;
import com.facebook.react.bridge.WritableMap;
import com.facebook.react.modules.core.DeviceEventManagerModule;
import android.os.SystemClock;

/**
 * A spike bridge, not the shipping recogniser. It loads a model from a supplied directory,
 * accepts PCM from the existing probe capture loop, and emits text with timings. Session
 * lifecycle, routing and speaker attribution are deliberately absent.
 */
public final class SherpaRecognizerModule extends ReactContextBaseJavaModule {
    private RecognitionMetrics metrics;
    private Object recognizer;
    private Object stream;
    private volatile boolean running = false;

    public SherpaRecognizerModule(ReactApplicationContext context) { super(context); }

    @Override public String getName() { return "SherpaRecognizer"; }

    /** Load the model set from app storage. Reports cold load time for the exit criteria. */
    @ReactMethod
    public void load(String modelDirectory, Promise promise) {
        long started = SystemClock.elapsedRealtime();
        try {
            metrics = new RecognitionMetrics(getReactApplicationContext());
            // Construct the sherpa-onnx OnlineRecognizer using the class names confirmed
            // from the pinned checkout, pointing encoder, decoder, joiner and tokens at
            // files inside modelDirectory. Assign to this.recognizer and this.stream.
            WritableMap result = Arguments.createMap();
            result.putDouble("loadMs", SystemClock.elapsedRealtime() - started);
            promise.resolve(result);
        } catch (Exception error) {
            promise.reject("MODEL_LOAD", "The recognition model could not be loaded.");
        }
    }

    /** Feed one chunk of 16 kHz mono float samples and emit whatever text results. */
    @ReactMethod
    public void accept(com.facebook.react.bridge.ReadableArray samples, Promise promise) {
        if (recognizer == null) { promise.reject("NOT_LOADED", "Load a model before feeding audio."); return; }
        long started = SystemClock.elapsedRealtime();
        try {
            float[] pcm = new float[samples.size()];
            for (int index = 0; index < samples.size(); index++) pcm[index] = (float) samples.getDouble(index);
            metrics.markSpeechStart();
            // Feed pcm into the stream, decode while ready, then read the current result.
            String text = "";
            if (!text.isEmpty()) {
                metrics.markFirstPartial();
                WritableMap event = Arguments.createMap();
                event.putString("text", text);
                emit("onRecognitionText", event);
            }
            metrics.recordChunk(pcm.length / 16, SystemClock.elapsedRealtime() - started);
            promise.resolve(null);
        } catch (Exception error) {
            promise.reject("RECOGNITION", "Recognition failed while processing audio.");
        }
    }

    /** Current measurements. Safe to poll; contains no audio and no transcript. */
    @ReactMethod
    public void metrics(Promise promise) {
        promise.resolve(metrics == null ? Arguments.createMap() : metrics.snapshot());
    }

    /** Release the model and free its memory. */
    @ReactMethod
    public void release(Promise promise) {
        running = false;
        recognizer = null;
        stream = null;
        promise.resolve(null);
    }

    @ReactMethod public void addListener(String name) { }
    @ReactMethod public void removeListeners(double count) { }

    private void emit(String name, WritableMap data) {
        getReactApplicationContext()
            .getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter.class)
            .emit(name, data);
    }

    @Override public void invalidate() {
        recognizer = null;
        stream = null;
        super.invalidate();
    }
}
```

The two commented regions are the only places where sherpa-onnx types appear. Fill them
using the class names read from the pinned checkout in step 2's preamble. If the API has
changed such that this shape does not fit, stop and report rather than restructuring the
bridge, because a changed API may also change the performance characteristics being
measured.

- [ ] **Step 3: Register the new modules**

Modify `native/speech/TranslatorSpeechPackage.java`, replacing the `createNativeModules`
body so all four modules are registered:

```java
    @Override public List<NativeModule> createNativeModules(ReactApplicationContext context) {
        return Arrays.asList(
            new TranslatorSpeechModule(context),
            new TranslatorAudioProbe(context),
            new com.translater.recognition.SherpaRecognizerModule(context));
    }
```

- [ ] **Step 4: Extend the source sync to cover the new package**

In `plugins/with-translator-speech.cjs`, change `copySources` so it also copies the
recognition package:

```javascript
/** Keep project-owned Java sources reproducible after Expo prebuild. */
function copySources(root) {
    const groups = [
        { from: 'native/speech', to: 'android/app/src/main/java/com/translater/speech',
          files: ['TranslatorSpeechModule.java', 'TranslatorSpeechPackage.java', 'TranslatorAudioProbe.java'] },
        { from: 'native/recognition', to: 'android/app/src/main/java/com/translater/recognition',
          files: ['SherpaRecognizerModule.java', 'RecognitionMetrics.java'] },
    ];
    for (const group of groups) {
        const destination = path.join(root, group.to);
        fs.mkdirSync(destination, { recursive: true });
        for (const filename of group.files) {
            fs.copyFileSync(path.join(root, group.from, filename), path.join(destination, filename));
        }
    }
}
```

- [ ] **Step 5: Sync and compile**

Run: `npm.cmd run android:sync`
Then: `cd android; ./gradlew assembleDebug`
Expected: `BUILD SUCCESSFUL`. A Java compilation error here means the sherpa-onnx class
names in step 2 were wrong; re-read them from the pinned checkout.

- [ ] **Step 6: Commit**

```bash
git add native/recognition plugins/with-translator-speech.cjs native/speech/TranslatorSpeechPackage.java
git commit -m "feat: thin sherpa-onnx recognition bridge with viability metrics"
```

---

## Task 4: Diagnostic surface and measurement run

**Files:**
- Create: `src/components/RecognitionSpike.tsx`
- Modify: `src/components/SettingsModal.tsx`

- [ ] **Step 1: Write the diagnostic component**

Create `src/components/RecognitionSpike.tsx`. It must follow the project's theme rules:
no hard-coded colours, spacing or type sizes, all values from `useAppTheme`. Model it on
the existing `AudioProbe.tsx`, which already demonstrates the pattern for a native-backed
diagnostic panel with `AppState` teardown and the permission helper.

It renders:
- A provisioning state driven by `ModelProvisioner`, with per-file progress.
- A start and stop control for a measurement run.
- Live recognised text, marked clearly as diagnostic output.
- The five exit-criteria numbers, each labelled with its threshold so the reading can be
  judged on screen rather than transcribed and interpreted later.

- [ ] **Step 2: Mount it in settings**

In `src/components/SettingsModal.tsx`, import `RecognitionSpike` and render it directly
after the existing `<AudioProbe />`, so both diagnostics live together.

- [ ] **Step 3: Verify typecheck and lint**

Run: `npm.cmd run typecheck` then `npm.cmd run lint`
Expected: both exit 0 with no output.

- [ ] **Step 4: Install and provision on the device**

```bash
adb install -r -d android/app/build/outputs/apk/debug/app-debug.apk
adb reverse tcp:8081 tcp:8081
adb shell am start -n com.translater.app/.MainActivity
```

Open Settings, scroll to the recognition spike, and let the model download complete.
Expected: every file verifies and the panel reports ready.

- [ ] **Step 5: Take the cold-load and latency measurements**

With the phone on a table in a quiet room, run three short sessions of roughly thirty
seconds each, speaking normally in English and then in Chinese.

Record for each: cold load time, first-partial latency, sustained real-time factor.

- [ ] **Step 6: Take the endurance measurement**

Run one continuous ten-minute session. Sample the numbers at one, five and ten minutes.

```bash
adb shell dumpsys thermalservice | grep -i "Thermal Status"
adb shell dumpsys meminfo com.translater.app | grep -i "TOTAL PSS"
adb shell dumpsys batterystats --charged com.translater.app | head -20
```

Record thermal status, peak memory and battery drain across the run.

- [ ] **Step 7: Write up the result against the exit criteria**

Create `docs/superpowers/specs/2026-09-12-recognition-spike-results.md` containing the
measured table beside the thresholds at the top of this plan, the device state during the
runs, and one of three conclusions: proceed on-device, proceed with named reservations, or
revisit the compute decision.

Report honestly. A marginal or failing result here is the plan working, not the plan
failing.

- [ ] **Step 8: Commit**

```bash
git add src/components/RecognitionSpike.tsx src/components/SettingsModal.tsx docs/superpowers/specs/2026-09-12-recognition-spike-results.md
git commit -m "feat: on-device recognition spike with measured viability results"
```

---

## Definition of done

- [ ] 55 tests pass under `npm.cmd test`; typecheck and lint exit 0.
- [ ] The build script reproduces both `.so` files for arm64-v8a from a pinned source tag.
- [ ] The debug APK builds and installs with the recognition bridge registered.
- [ ] All five exit-criteria measurements are recorded from the S24 Plus.
- [ ] A written conclusion exists recommending one of the three paths.
- [ ] The turn-based screen still behaves exactly as it did before this plan.

## What this plan deliberately leaves out

- **The production capture engine.** The existing probe capture is reused. The foreground
  service, route management and playback gate come after the numbers justify them.
- **Speaker verification and enrolment.** Nothing here distinguishes voices.
- **Translation.** Recognition only; the engine interface from plan 1 is untouched.
- **Other ABIs.** arm64-v8a alone. The target device reports that ABI.
- **Model licence review.** Required before shipping, not before measuring.

## Risks

**The sherpa-onnx build fails or the API has moved.** Most likely blocker. Mitigated by
pinning a tag and by reading the class names from the checkout rather than from memory.
If the build cannot be made to work, an unofficial Maven artifact exists
(`com.bihe0832.android:lib-sherpa-onnx`) but it is third-party and would need its
provenance checked before use.

**The numbers land in the marginal band.** Then the honest answer is a follow-up spike
against a smaller model or a quantized variant, not a decision made on optimism.

**Feeding PCM through the React Native bridge distorts the measurement.** This spike moves
samples across the bridge for simplicity, which the design forbids in the shipping
pipeline. Real-time factor is measured inside the native module and so is unaffected, but
first-partial latency will read slightly worse here than in production. Note this beside
the recorded figure rather than silently discounting it.

