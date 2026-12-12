# Offline continuation

## Product requirement

The developer's latest requirement is operation without internet during visits to China, for Mandarin and Henan family conversation. The natural, continuous group-conversation goal is unchanged. See [product intent](PRODUCT_INTENT.md) and the [offline research and candidate decisions](AMBIENT_INTERPRETER_RESEARCH.md#offline-operation-during-visits-to-china).

## Implemented on 13 September 2026

- Hands-free sessions check both output languages for installed local voices before opening capture. A missing voice reports a setup error. DeepL text fallback consent does not authorize cloud speech.
- `OfflineSpeechModule` uses Android voice network/installation metadata, selects the actual voice and checks the selection before speaking. It avoids a Cantonese-region substitute for the Mandarin locale. Readiness checks do not speak or request downloads.
- Playback rechecks the voice each time; Stop invalidates pending starts, resolves waiting callers and ignores callbacks belonging to older utterances. Engine startup and playback have time limits. Removed/unusable voices leave the translated text visible with an error.
- Settings shows local-voice availability by language and opens Android speech settings for installation. It refreshes on return. The generic device voice selector still controls the older tap-to-speak flow, not hands-free local speech.
- Native sync and fresh Expo prebuild copy/register the bridge and include the Android TTS service visibility query.
- The older Expo TTS path remains in the tap-to-speak flow and diagnostic probes. Its locality is not certified by the new hands-free check. Neither adapter implements independent speaker/earbud routing.

## Verification

- 174 automated tests passed, including missing-voice startup refusal, language mapping, cancellation before dispatch, Stop with an absent native callback and sanitized playback failure. The actual Java eligibility policy was compiled and exercised against online, missing, wrong-language and Cantonese-region voice cases.
- TypeScript and ESLint passed; web production export passed.
- ARM64 development and standalone release builds compiled and assembled. Both APK signatures verify and use the same debug certificate. The release APK contains `assets/index.android.bundle` (1,594,760 bytes) and ARM64 sherpa JNI; its generated `BuildConfig.DEBUG` is false and developer support follows that flag. Dependency deprecation warnings remain.
- No phone was visible in `adb devices -l` during this continuation. No APK installation, microphone recording, physical voice playback or airplane-mode validation was performed.

The JS tests mock the speech-engine boundary; the host Java test exercises the actual eligibility policy. They establish application policy and lifecycle behavior, not Samsung engine behavior or spoken translation quality. Android's voice metadata remains an engine declaration until tested physically.

Standalone test APK: [`output/Translater-offline-test-2026-09-13.apk`](../output/Translater-offline-test-2026-09-13.apk). It is built for an update of the provisioned test phone; do not treat it as a complete clean-install offline package. No device has run this artifact yet.

## Reproduction

From the app folder, run the standard checks and native sync:

```powershell
npm.cmd run typecheck
npm.cmd run lint
npm.cmd test
npm.cmd run android:sync
./android/gradlew.bat -p android :app:assembleRelease '-PreactNativeArchitectures=arm64-v8a' --console=plain
```

The existing release configuration uses the project's debug signing key. This is a personal test artifact, not a store release. A release build bundles JavaScript and disables developer support. Recognition models are provisioned separately and are not in the APK. Preserve the current app data when installing an update. The debug model installer script uses `run-as` and cannot provision a fresh non-debuggable release install; the in-app download below replaces it for clean installs.

## Clean-install speech files and voice names, 13 September 2026 (Claude)

- Settings has an **Offline speech recognition** section that downloads the pinned recognizer files from the manifest's immutable Hugging Face revision. `ModelInstaller` streams each file to `.name.part`, resumes by byte range, checks size and SHA-256 over the whole file, and only then renames it into place. A complete but wrong file is deleted; a dropped connection or cancel keeps the part. A storage check runs first. Readiness checks and conversation start never download.
- `RecognitionInstallerModule` is the Android bridge (`RecognitionInstaller`), with codes NETWORK, STORAGE, CORRUPT, BUSY mapped to guidance in `recognitionInstallService.ts`. Closing Settings cancels; a mounted conversation rechecks readiness when an install completes.
- Voice identifiers are shown as names. `voiceNames.ts` derives a stable name from the ID; gendered names only where the ID states it (Samsung `SMTf`/`SMTm`), gender-neutral otherwise, with language, region and "needs internet" for network voices.
- Verified: the host Java installer test (fresh, skip-valid, tampered, corrupt, oversize, dropped and resumed, range ignored, short body, cancelled, path traversal), 183 JS tests, typecheck, lint, and an offline `compileReleaseJavaWithJavac` after native sync. Not verified: a real download on the phone, Hugging Face redirect and range behaviour from Android, or the names against the S24's actual voice list. Later the same day a standalone release APK with these changes was installed over the existing app (`output/Translater-standalone-2026-09-13b.apk`).

## Distant speech pickup, 13 September 2026 (Claude)

The developer reported that hands-free recognition only picks up speech aimed directly at the phone. Capture used `VOICE_RECOGNITION`, which has no automatic gain, and fed raw PCM to a recognizer that does not normalise level, so speech from a metre or more arrived too quiet. `InputGain` now raises speech frames toward about -20 dBFS (at most +24 dB), never attenuates, never clips, only rises on frames 12 dB above a slowly tracked noise floor, and caps gain so room noise stays below about -44 dBFS, since amplified noise has produced invented words before. The local speech test shows the applied boost and noise floor.

Verified by a host Java test on synthetic levels (distant tone raised, noise not raised, close speech untouched, no clipping) and the full suite. Not verified: real distant speech, noisy rooms or reverberation on the S24. Gain cannot recover speech masked by noise or echo; if pickup is still poor at the table, the next step is the acoustic front-end comparison (gate C), including the `MIC` and `UNPROCESSED` sources.

### First device evidence and latency, 13 September 2026

A logged S24 session (`adb logcat -s TranslaterAudio`) showed the pipeline working: 12 partials and 5 finals in 38 s, thermal status 0. At about 20 cm, per-second speech level before gain was only -38 to -33 dBFS over a -55 dBFS floor, so `VOICE_RECOGNITION` capture is quiet on this device; gain applied +5 to +12 dB. A phrase finalised about 2 s after speech, consistent with sherpa's native trailing-silence rule. The developer reported the session as slow.

Changes: the speech-ended endpoint rule is now 0.8 s (rules 1 and 3 explicit at sherpa's defaults); hands-free shows the live uncommitted hypothesis ("Hearing: …"); a startup digital-silence bug in `InputGain` that disabled its noise ceiling is fixed; content-free timing lines (`[timing] translation … ms`, `speech waited … ms, played … ms`) go to `ReactNativeJS`. Risk: pauses over 0.8 s inside a sentence now split it. Translation and playback latency remain unmeasured until the next logged session.

### Live translation, language runs and microphone processing, 13 September 2026

The next logged session measured translation at 10 to 91 ms and playback at 0.8 to 2.7 s with no queue wait, so delay was the endpoint plus speaking whole phrases. It also showed 36 s of steady speech with zero recognizer output, undiagnosable from counts alone. The developer asked for translation on the go and per-language handling when people talk over each other.

- `LiveCaption` translates the uncommitted hypothesis on screen as it arrives (latest wins, stale results dropped, offline engine only). Spoken output still waits for a committed phrase.
- `splitByLanguage` splits a phrase into English/Chinese runs; the session translates each run in its own direction. Runs under two units are absorbed, so borrowed words stay put. True simultaneous speech on one channel is not separated.
- Settings > Microphone chooses `call` (`VOICE_COMMUNICATION`, default), `speech` (`VOICE_RECOGNITION`) or `standard` (`MIC`); the log line reports the source. Unmeasured against each other.
- 195 tests, typecheck, lint pass; installed as `output/Translater-standalone-2026-09-13f.apk`.

The plan to make the hardware the limit, starting with a record-and-replay bench, is in [Device ceiling](DEVICE_CEILING.md).

### Replay bench, silent-capture fix and shorter Settings, 13 September 2026

- Record and replay: Settings > Developer tools > "Save audio for replay testing" writes stereo WAV (raw, processed) plus timed events to the app's external files directory; `python scripts/replay-recognition.py --pull` copies and deletes them, and replays any WAV (`--ctc DIR` for a streaming Zipformer CTC candidate). Bench findings and the device silence finding are in [Device ceiling](DEVICE_CEILING.md).
- `InputGain` now allows +30 dB with a -30 dBFS noise ceiling, from bench evidence that absolute speech level, not noise, limits the recognizer.
- Call processing returned digital silence on the S24; the default is unprocessed speech again, and sustained digital silence stops recognition with a visible error.
- Settings now shows only offline readiness and appearance; Take turns mode, DeepL and Developer tools are collapsed and do not mount until opened. Copy is one line per item.
- 198 tests, typecheck, lint pass; installed as `output/Translater-standalone-2026-09-13j.apk`. No acoustic playback was used for device tests at the developer's request.

## Physical next step

### Connected S24 follow-up, 13 September 2026

The SM-S9260 reconnected over USB. Before updating, all four recognition files in the installed app's private storage matched the pinned SHA-256 hashes. The standalone APK installed successfully with `adb install -r`, without uninstalling or clearing data. It launched into the hands-free screen. Settings reported English/Chinese translation packs and installed local voices for both languages.

Wi-Fi and mobile data were temporarily disabled (both system values read 0), and Android reported `Active default network: none`. The app was force-stopped and cold-launched successfully. DeepL fallback was visibly unchecked. The offline Settings view retained the translation-pack readiness and English local-voice result. A user-initiated spoken test is pending; no audible-output or translation-accuracy pass is implied by these setup observations. Connectivity restoration will be recorded after the test.

With the S24 connected, first verify existing model files and installed translation packs. Install the same-signed update without uninstalling or clearing data. Download English and Mandarin voices in Android settings if missing. With Wi-Fi and mobile data off, cold-launch and test both directions, followed by a bounded continuous session. The acceptance sequence and authored seed phrases are in the research report.

The next model work is a same-corpus streaming Paraformer comparison and a mobile-runtime feasibility check for Qwen3-ASR 0.6B. TranslateGemma 4B is the text-quality challenger. None was downloaded or run in this continuation, and no new quality/latency result is claimed.
