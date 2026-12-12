# Recognition spike continuation, 12 September 2026

## Starting point and current scope

Claude completed the four conversation-core commits through `feb2e3d`: phrase commitment,
text echo rejection, the translation engine interface, and a speech output queue. They
were not connected to the active turn-based screen. The baseline had 49 passing tests.

This continuation adds a separate **foreground-only local Chinese/English recognition
test** under Settings. It is an experiment for plan 2, not the completed ambient interpreter.
It keeps capture and inference native and sends only captions and measurements to React
Native. Tests stop after 30 seconds or ten minutes, on Stop, or when the app backgrounds
or Settings closes. No translation, speaker attribution, or speech output runs in the test.
A separate model check loads and releases the recognizer without opening the microphone.

## Verified changes to assumptions

- The attached phone identifies as **SM-S9260, SM8650, Android 16**. The plan's Exynos 2400
  assumption does not apply to this device.
- The upstream project publishes an official Android AAR. The pinned runtime is
  **sherpa-onnx 1.13.7**, using the package that statically links ONNX Runtime on ARM64.
  Its SHA-256 is checked before every native sync. A source build is unnecessary for this spike.
- The selected int8 bilingual model's four required files total **198,270,793 bytes**,
  about 198 MB, rather than the plan's 80 MB estimate. The user authorised this download.
  All files were downloaded and verified against the pinned revision and SHA-256 digests.
- The existing app also depends on ONNX Runtime. The upstream AAR's x86 build includes
  another `libonnxruntime.so`. This spike explicitly builds/packages **ARM64 only** to
  avoid merging incompatible emulator libraries. Other ABIs need a separate integration check.

Upstream evidence: [official release](https://github.com/k2-fsa/sherpa-onnx/releases/tag/v1.13.7),
[pinned model repository](https://huggingface.co/csukuangfj/sherpa-onnx-streaming-zipformer-bilingual-zh-en-2023-02-20/tree/98590b7ed6443e77b714204da2757d75e1a642f4).

## Implementation

- `config/recognition-model.json` pins filenames, sizes, revision, download origin and hashes.
- `scripts/prepare-recognition-runtime.ps1` fetches and verifies the official 38 MB AAR.
- `scripts/prepare-recognition-models.ps1` resumes partial transfers, verifies size and
  SHA-256, and promotes only verified files. A corrupt partial is retained for inspection.
- `scripts/install-recognition-models.ps1` copies the verified set into the debug app's
  private files via USB. It does not record audio. The temporary device staging copy is
  retained; together with the private copy it uses about 397 MB on the phone.
- `RecognitionModel.java` rechecks every digest before calling the actual pinned JNI API.
- `SherpaRecognizerModule.java` loads the bilingual CPU model, selects phone input,
  captures 16 kHz mono PCM, streams recognition on a worker, reports endpoint results,
  and releases native resources after stopping. PCM is never passed through JavaScript.
- `RecognitionMetrics.java` reports decode work/audio time, model load and verification
  time, first partial since capture start, sampled peak **whole-process PSS**, and thermal status.
- `RecognitionService` guards permission/start/stop races and rejects stale native events
  using session identity. `RecognitionSpike` displays the test separately in Settings.
- Expo prebuild and the existing source-sync script reproduce Java registration, assets,
  the verified runtime dependency and ARM64 packaging. Models are not bundled in the APK.

For this experiment, provisioning is deliberately performed by the development computer.
The original plan's generic TypeScript provisioner is superseded here by actual verified
file preparation plus native verification. First-run in-app downloads, storage management
and a production model provisioning interface remain work for the production pipeline.

## Conversation core corrections

Offline selection now refuses a cloud engine unless `allowCloudFallback` is explicitly true.
An ended speech queue rejects new jobs without incrementing its depth. Backlog callbacks
also report recovery so warnings can clear when playback catches up.

The existing phrase policy and echo heuristic still need adversarial evaluation before
production use. In particular, whitespace tokenization is not sufficient for Chinese
incremental phrases. This spike displays recognizer partials and endpoint captions directly;
it does not claim to have solved stable incremental translation.

## Reproduce

Run from the app folder:

```powershell
./scripts/prepare-recognition-runtime.ps1
./scripts/prepare-recognition-models.ps1
npm.cmd run android:sync
./android/gradlew.bat -p android :app:assembleDebug '-PreactNativeArchitectures=arm64-v8a' --console=plain
adb install -r android/app/build/outputs/apk/debug/app-debug.apk
./scripts/install-recognition-models.ps1
adb reverse tcp:8083 tcp:8083
```

Use the existing Expo server on 8083. The current checkout's registered scheme is
`exp+translaterapp`, and its development URL is:
`exp+translaterapp://expo-development-client/?url=http%3A%2F%2Flocalhost%3A8083`.
This remains a development APK requiring Metro. A fresh prebuild may derive a different
scheme; inspect the generated manifest instead of assuming one.

Open Settings, scroll to **Local speech test**, and use **Check model without microphone**
first. Then, when ready to supply speech, start the 30-second test. Keep the app foreground.
Use only one microphone diagnostic at a time. For endurance testing select ten minutes.

## Validation and limits

- 62 automated tests passed, covering new recognition permission/load cancellation,
  event/session identity, errors, bounded duration, build reproducibility, manifest pins,
  offline fallback consent and queue recovery, alongside existing translation tests.
- TypeScript and ESLint passed. Web export passed.
- The ARM64 debug APK assembled successfully; dependency deprecation warnings remain.
- The APK and verified model set were installed on the connected S24 without clearing app data.
- On the phone, a short run showed a 617 ms model load, 3.2 seconds of captured audio, 0.073 RTF, 730 MB whole-app PSS and the built-in microphone route. No caption was reported. See [hardware observations](RECOGNITION_MEASUREMENTS.md).
- Live speech transcription accuracy, speech-onset latency, ten-minute endurance,
  battery/thermal behaviour under conversation, and earbud output still need measurements.

The first-partial number includes silence before speaking; it is **not speech-onset latency**.
PSS includes Expo, React Native and the rest of the process; it is **not recognizer-only RSS**.
Model load timing follows integrity verification, which warms filesystem caches; it is not
an independently controlled cold-disk benchmark. RTF excludes blocking microphone reads
and the final synthetic-silence flush, and must be considered alongside elapsed/audio time
and any actual loss. These observations cannot yet decide the plan's five exit criteria.

## Next work

1. Verify real recognition on Chinese and English speech, retain a content-free measurement
   record, then run the bounded endurance test on the S24.
2. Measure onset latency with an explicit acoustic reference and establish a memory baseline
   before interpreting the plan's acceptance thresholds.
3. Based on those results, implement production capture/session lifecycle, ML Kit translation,
   verified offline TTS, enrolment and native output routing.
4. Resolve the design's capture-gating tradeoff: discarding microphone frames throughout
   playback loses nearby speech. A running AudioRecord alone is not uninterrupted listening.
   Do not claim simultaneous interpretation without acoustic and interruption evidence.

