# Live interpretation through ordinary earbuds

Later direction and implementation: see [the ambient conversation design](docs/superpowers/specs/2026-09-12-ambient-conversation-translation-design.md) and [the verified recognition continuation](docs/RECOGNITION_CONTINUATION.md). The older implementation boundary below describes the earlier turn-based foundation.

Implementation update, 12 September 2026: the browser now has real DeepL typed translation through a credential-isolating local connection. The Android build includes a bounded native microphone probe for route and level evidence. See [HARDWARE_TEST.md](HARDWARE_TEST.md). Continuous interpretation, offline engines and speaker tracking remain unimplemented.

## Product contract

Confirmed on 11 September 2026: The developer wants a live interpreter that works with ordinary earbuds and on the phone, with both offline and online modes. He will first test a Samsung Galaxy S24 Plus and 1MORE ear clips. He wears both clips and wants nearby people's speech translated into his ears.

The first experience is continuous listening for the wearer. Starting a session should be a single action. Manual speaker turns and repeated record/translate/play cycles are fallback behaviours, not the target experience.

Chinese → English is an assumption inherited from the current project. Do not treat the full language list in the UI as proof of equivalent speech-model quality. Exact phone chipset, Android version, ear clip model, microphone route and language priorities still need device verification.

## Processing design

```mermaid
flowchart LR
    M[Selected microphone] --> C[Continuous native audio capture]
    C --> V[Speech detection and streaming recognition]
    V --> S[Stable phrase commitment]
    S --> L[Local translation engine]
    S --> O[Online translation engine]
    L --> Q[Bounded speech queue]
    O --> Q
    Q --> T[Local speech synthesis]
    T --> E[Earbud output]
    S --> H[Live captions and history]
```

The offline mode must keep audio and text on the device after model downloads. Online mode must explain which data reaches which provider. Automatic switching to cloud processing must be opt-in.

Keep original captions provisional while recognition changes. Translate committed phrases with a short context window. Never read every revised partial result aloud. Incremental playback is irreversible, so committing too early can mislead the listener even when the final text is correct.

Audio capture must continue while synthesis plays. Open ear clips can leak playback back into the microphone; echo control and route-specific testing are required. A growing playback queue must be detected and surfaced. Never silently discard or summarize spoken content to conceal lag.

The user's phone is the compute target. Standard earbuds are audio peripherals; this project does not imply installing models or arbitrary firmware on the ear clips.

## Candidate engines to benchmark

| Stage | Candidate | Evidence and unresolved work |
| --- | --- | --- |
| Streaming speech recognition | sherpa-onnx with a language-appropriate streaming model | The project supplies offline Android streaming examples and bilingual Chinese/English models. Verify accents, background noise, code switching and sustained speed on this S24 Plus. |
| Lightweight offline translation baseline | ML Kit translation | Runs locally after model downloads. Google describes it as suitable for casual/simple translation and notes English pivots for non-English pairs. Benchmark actual conversation quality. |
| Higher-quality local translation candidate | Quantized TranslateGemma 4B | Google targets mobile/edge deployment. That is not proof of acceptable concurrent ASR + translation + TTS latency or thermal behaviour on this phone. |
| Online translation | Existing DeepL adapter behind an engine interface | Current service translates completed text. A streaming capture pipeline and stable phrase policy are still needed. |
| Speech output | Device voices initially; evaluate a bundled offline synthesizer if necessary | Device voice availability and network requirements vary. Offline mode must require verified offline voices, never assume the system default is local. |

Avoid selecting an engine solely from model size or desktop benchmarks. Runtime support, memory peaks, first-audio latency and 20-minute behaviour matter together.

## Audio compatibility

Start by comparing **phone microphone → ear clips** with **ear clip microphone → ear clips** on the actual hardware. Prefer the route that captures the other person's speech most accurately; do not assume a wearable microphone designed for calls will capture surrounding speakers well.

Android's Bluetooth documentation distinguishes classic Bluetooth from LE Audio. Classic Bluetooth reduces output quality while a Bluetooth microphone is in use. A Bluetooth version number alone does not prove LE Audio support. Inspect the actual device routes and supported communication devices.

The first milestone does not require splitting the earbuds or assigning a separate language to each ear. Other phones, headphone types, phone-speaker playback and iOS are later compatibility targets, not capabilities to advertise before testing.

## Delivery sequence

1. **Instrument audio on the S24 Plus.** Native continuous capture, device route selector and route-change events; record levels and timings without logging conversation content. Verify reconnects, incoming calls, lock screen and permission revocation. Background capture requires Android foreground-service lifecycle work.
2. **Prove live captions.** Local streaming recognition in the chosen pair, stable phrase events, silence handling and noisy-room tests. Keep capture running throughout.
3. **Add both translation modes.** Downloadable offline engine with integrity checks and an explicit online provider. Preserve phrase identity across engine errors and retries.
4. **Deliver translated audio to the ear clips.** Local synthesis, continued capture during playback, echo handling, bounded queue and visible lag feedback.
5. **Benchmark and expand.** Measure Chinese/English first, then add language packs and other devices with evidence.

The legacy Android SpeechRecognizer adapter remains a diagnostic/turn-based fallback. Android explicitly states this API is not intended for continuous recognition. Repeatedly restarting it does not turn it into the target streaming engine.

## Acceptance measurements

Proposed engineering targets, not measured performance:

- One start action; nearby speech reaches captions and translated playback without repeated taps.
- Measure end-of-committed-source-phrase to first translated audio separately from recognition delay and full-sentence completion time.
- Initial target: median ≤ 1.5 seconds and p95 ≤ 3 seconds after a stable phrase, to be revised from device evidence.
- No self-translation loop, silent phrase loss, duplicate spoken revisions or unbounded playback backlog.
- Both modes tested explicitly, including airplane mode with downloaded local models.
- A continuous 20-minute session with memory, battery, thermal state and delay recorded.
- Interrupted Bluetooth routes and permission failures produce a visible, recoverable state.
- Text quality evaluated by bilingual review of actual phrases, with special attention to negation, names, dates and numbers.

## Current implementation boundary

The app has a safer turn-based fallback and a readable interface. It does not yet implement the continuous native capture / local streaming recognition / local translation pipeline above. No real-device or earbud tests have run. Java/Kotlin compilation and mocked regression tests are useful foundation checks, not evidence of live translation quality.

## Primary sources checked

- [Android SpeechRecognizer restrictions](https://developer.android.com/reference/android/speech/SpeechRecognizer)
- [Android Bluetooth LE Audio and routing APIs](https://developer.android.com/develop/connectivity/bluetooth/ble-audio/overview)
- [sherpa-onnx Android builds](https://k2-fsa.github.io/sherpa/onnx/android/build-sherpa-onnx.html)
- [Offline sherpa-onnx Android examples](https://k2-fsa.github.io/sherpa/onnx/android/prebuilt-apk.html)
- [ML Kit on-device translation and limitations](https://developers.google.com/ml-kit/language/translation)
- [Google TranslateGemma announcement and mobile positioning](https://blog.google/innovation-and-ai/technology/developers-tools/translategemma/)


