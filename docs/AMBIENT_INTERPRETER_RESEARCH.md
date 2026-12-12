# Ambient conversation interpretation

## Product objective

The intended product lets a person participate in a conversation across languages while wearing ordinary headphones. It listens continuously, follows the participants, distinguishes their voices, translates coherent meaning as speech arrives, and tolerates interruption. Groups, distance and competing conversations belong in the design from the beginning. A two-person quiet-room translator is a baseline against which to measure progress.

The central engineering judgment is that this requires a coordinated audio system. Recognition, speaker tracking, acoustic separation, translation and playback must agree about people and time. Installing a better recognition model can improve words while leaving the conversation experience almost unchanged. Conversely, reducing every delay can make translations faster but less correct.

Research published through September 2026 provides concrete starting points for the difficult parts. It does not establish a ready-made, commercially deployable Chinese/English solution for every Bluetooth headset. The strongest path is to build a measurable phone implementation while testing the more capable research components against the same recordings. The [product contract](PRODUCT_INTENT.md) defines the experience; this report distinguishes published findings from proposed engineering decisions.

## Current product and hardware evidence

The primary field case is family conversation during visits to China, involving Mandarin and Henan dialect. The first acceptance corpus must therefore cover ordinary family exchanges and dialect, not only formal Mandarin, travel phrases or conference talks. This also strengthens the case for offline operation: the essential conversation path should work independently of provider connectivity or metered inference.

The repository contains continuous local recognition, incremental phrase commitment, translation, device speech synthesis and a hands-free interface. The S24 has produced local English captions and hands-free translated output. The latest reported experience was that it worked badly. The clean recognition probe measured a real-time factor of 0.082 and a 546 ms model load; its 7,238 ms first-caption measurement starts at capture activation, includes initial silence, and is not speech-onset latency. These observations are documented in [Recognition measurements](RECOGNITION_MEASUREMENTS.md).

The implementation still assigns a provisional wearer/other role from language when voice identity is unavailable. Its voice-measurement bridge is not an integrated group tracker. Playback jobs carry destination labels, but the current speech adapter follows system output. Text echo rejection compares transcripts with recently spoken translations; it is not acoustic echo cancellation. None of these mechanisms demonstrates that a four-person conversation remains intelligible while the phone speaks.

The continuation fixes translation ordering, checks downloaded language packs before capture, makes cloud fallback an explicit choice, and preserves the logical session across bounded capture renewals. Stop invalidates pending starts and translation results. Those are useful reliability improvements. They do not supply source separation, semantic streaming translation or verified audio routing. Long-session queues and transcript retention also remain unbounded; the queue threshold is a warning, not a capacity limit.

## Apple and Android: corrected assumptions

Apple's current support documentation says Live Translation uses AirPods microphones and can additionally use iPhone microphones in noisy surroundings. Downloaded language processing runs on the iPhone. When the other person lacks compatible AirPods, Apple's documented return path includes displaying text or pressing Play on the phone. That makes Apple a valuable benchmark, but not evidence that every part of the desired two-way interaction is already automatic. [1](https://support.apple.com/en-ie/123185)

Android documents bidirectional LE Audio recording, including supported stereo 32 kHz configurations. This directly contradicts a blanket claim that headset microphones cannot be accessed or must always be narrowband. It does not promise that every earbud exposes every physical ANC microphone as a separate channel. [2](https://developer.android.com/develop/connectivity/bluetooth/ble-audio/audio-recording)

Android's microphone metadata distinguishes direct audio from processed channels that may combine microphones. Active capture metadata is therefore more informative than counting microphone holes or reading a headset specification. [3](https://developer.android.com/reference/android/media/MicrophoneInfo#getChannelMapping()) The implementation recommendation is to discover and verify the actual stream, its routing and channel relationships on each device. Treat absent metadata as unknown, not as proof of either access or impossibility.

ANC has two different possible contributions to this product. Reducing the original sound at the listener's ear can make translated playback easier to understand. Microphone signals used internally by ANC could also be useful inputs, if the hardware exposes them. The first capability does not imply the second. A vendor integration may provide additional controls, but the baseline must work without assuming such integration exists.

## Research with direct relevance

### Spatial translation

Chen and colleagues' CHI 2025 Spatial Speech Translation system combines binaural separation/localisation, streaming expressive translation and spatial playback. It is unusually close to the intended experience. The prototype mounted Sonic Presence SP15C microphones on Sony WH-1000XM4 headphones and ran on Apple M2 silicon; its language directions were French, German and Spanish into English. Its listening study favoured approximately three to four seconds for most participants, illustrating a quality/timing trade-off rather than a universal one-second target. [4](https://homes.cs.washington.edu/~gshyam/Papers/spatialtranslation.pdf)

**Recommendation:** use this as a reference architecture and an acoustic upper-bound experiment. Do not describe its results as achievable with the stock Sony microphone interface or as an S24 benchmark. Preserve a separable spatial path so an accessible binaural device can improve the same app without forcing everyone to buy that device.

### Selecting the conversation

Proactive Hearing Assistants, presented at EMNLP 2025, uses the wearer's speech and conversational dynamics to identify partners. It combines a fast extraction model with slower contextual analysis. Its real-world evaluation used binaural recordings from 11 participants, totalling 6.8 hours, with two- and three-speaker conversations. [5](https://arxiv.org/abs/2511.11473)

The authors also report difficulty with dynamic exchanges, long monologues and changing membership. Their prototype uses additional microphones and circuitry. [6](https://www.washington.edu/news/2025/12/09/ai-headphones-smart-noise-cancellation-proactive-listening/)

**Recommendation:** make participant relevance a separate state from speaker identity. A recognisable voice at the next table is still irrelevant. Use conversational timing as evidence rather than an absolute rule: a waiter joining briefly, a lecturer speaking continuously, or a quiet listener must remain valid cases. An optional focus correction can help recover mistakes without requiring selection before every turn.

### Streaming speaker identity

NVIDIA's Streaming Sortformer 4spk v2.1 supplies frame-level speaker activity probabilities, including overlapping activity. Its four-speaker limit is material: the model card reports degradation beyond four speakers and warns about non-English and noisy data. At its 1.04-second configuration, the published AliMeeting far-field DER is 15.60%; NOTSOFAR single-channel DER is 17.26% for up to four speakers and 36.76% for five or more. These are dataset-specific results, not expected S24 accuracy. The weights use NVIDIA's Open Model License. [7](https://huggingface.co/nvidia/diar_streaming_sortformer_4spk-v2.1)

**Recommendation:** benchmark this as a reference for online attribution, not as a drop-in audio separator. A probability matrix cannot recover the individual words already mixed into a single recognition stream. Persistent session identities must also survive chunk boundaries, temporary absence and model resets.

JEDIS-LLM explores joint streamable recognition and diarization using a speaker-prompt cache, including pre-enrolled profiles. The paper demonstrates why sharing speaker state with recognition is a useful alternative to attaching labels after transcription. Its reported comparisons do not establish mobile suitability. [8](https://arxiv.org/abs/2511.16046)

**Recommendation:** retain a common, timestamped speaker interface so joint models can be compared later. For the immediate phone experiment, a smaller embedding model and an online identity cache may be easier to profile. Its thresholds must be calibrated with actual voices, microphones and noise; cosine similarity is not a portable percentage-confidence score.

### Simultaneous translation

Hibiki-Zero is a 3B-parameter streaming speech-and-text model that adapts how much context it waits for and transfers voice characteristics. The released model card covers French, Spanish, Portuguese and German into English, specifies one speaker/language per session as supported use, and lists CC BY-NC-SA 4.0 weights. It is therefore a research comparator, not the current Chinese/English product engine. [9](https://huggingface.co/kyutai/hibiki-zero-3b-pytorch-bf16)

For the actual language pair, the CUHKSZ IWSLT 2026 system translates unsegmented English speech into Chinese using Qwen3-Omni-30B-A3B and learned wait decisions. Its development results include 40.5 BLEU at 1.95 seconds and 42.1 BLEU at 2.16 seconds. These are speech-to-text results under the paper's evaluation conditions, with a large serving stack, not headphone speech-output latency on a phone. [10](https://aclanthology.org/2026.iwslt-1.13/)

**Recommendation:** compare context-aware incremental text translation with a direct speech translation reference. Treat a learned wait decision as a candidate replacement for the current fixed character/word threshold. Keep Chinese-to-English and English-to-Chinese as separate acceptance cases; success in one direction does not establish the reverse.

ML Kit is a practical local text baseline, but its own documentation describes translation as suitable for casual/simple use and advises evaluating quality for the application. It does not provide a simultaneous speech policy. [11](https://developers.google.com/ml-kit/language/translation) Preserve it for offline availability while measuring errors in names, numbers, negation, code-switching and conversational context.

### Realistic evaluation

The July 2026 REAL-TSE challenge explicitly evaluates English and Mandarin conversational mixtures with overlap, reverberation, noise and channel mismatch, and separates online from offline extraction. Its metrics include token error, speaker similarity and target-activity F1. This is a much closer evaluation problem than clean, artificially mixed read speech alone. [12](https://arxiv.org/abs/2607.15198)

Recent long-form speech-to-speech evaluation work aligns generated speech back to source sentences and measures both quality and latency. It reports latency accumulation that short clips can conceal. [13](https://arxiv.org/abs/2606.15059) The IWSLT 2026 simultaneous track likewise evaluates unsegmented long-form input. [14](https://iwslt.org/2026/simultaneous)

**Recommendation:** select models using a continuous-session scorecard. A convincing ten-second example is useful for debugging; it cannot decide whether the product supports a dinner conversation.

## Phone models, quantisation and operating cost

The useful distinction is local task-specific inference versus a remote general-purpose model. Modern recognisers and translators already use neural networks, including the current local recogniser. That does not imply a chatbot interaction, a network round trip or a per-minute cloud bill. Session control, queues, identity bookkeeping and audio routing should remain deterministic; acoustic processing can combine conventional DSP with small learned models.

Google's SimulTron demonstrated direct simultaneous speech-to-speech translation on a Pixel 7 Pro. Its paper reports model configurations with 148–259 MB storage and 335–562 MB memory, and evaluates int8 quantisation. Crucially, its millisecond processing figures describe frame computation; the model also waits for source context. These figures must not be advertised as end-to-end interpretation delay. Public deployable Chinese/English weights were not established by this review. [17](https://arxiv.org/pdf/2406.02133)

Qwen3-ASR offers 0.6B and 1.7B models and explicitly lists Henan among its Chinese dialects. This makes it a relevant recognition challenger for the family setting. Its published streaming path and a phone runtime are separate integration questions; dialect coverage claims require recordings from the actual target population. The model is recognition, not translation or speaker separation. [18](https://huggingface.co/Qwen/Qwen3-ASR-0.6B-hf)

TranslateGemma offers a 4B translation-specialised candidate; Google positions that size for mobile/edge inference. It is a useful quality comparator to ML Kit, with no implication that it already meets the complete S24 latency budget. [19](https://blog.google/innovation-and-ai/technology/developers-tools/translategemma/) Gemma 4's E2B/E4B releases add current mobile-oriented, multilingual audio-capable comparators; the marketing claim of near-zero latency is not a measured family-conversation result. [20](https://blog.google/innovation-and-ai/technology/developers-tools/gemma-4/)

**Recommendation:** maintain the existing Zipformer as the reproducible streaming baseline; evaluate Qwen3-ASR-0.6B for dialect recognition, a translation-specialised quantised model for meaning, and a small general multilingual model only where it beats those specialists. Sherpa also documents a bilingual streaming Paraformer, making it a lower-integration-cost recognition alternative. [21](https://k2-fsa.github.io/sherpa/onnx/pretrained_models/online-paraformer/index.html) Do not replace all stages at once, because improvements and regressions would become impossible to attribute.

| Experiment | Why it belongs | What would disqualify it |
| --- | --- | --- |
| Existing int8 streaming recogniser + ML Kit | Known local baseline and low integration cost | Persistent dialect/meaning failures on held-out family-style speech |
| Bilingual streaming Paraformer | Compatible toolkit and naturally incremental input | No recognition benefit at equal compute and delay |
| Qwen3-ASR-0.6B with a verified mobile runtime | Explicit Henan coverage and compact model family | Chunk replay overhead, excessive power, unstable streaming or no dialect gain |
| Quantised TranslateGemma-4B | Specialist translation quality comparator | Slow first useful translation, memory pressure or harmful quantisation errors |
| Small Gemma 4 model | Current mobile-oriented context/audio comparator | General fluency without better faithful translation or a viable deployment path |
| Direct simultaneous S2S research model | Measures whether the cascade itself is limiting quality/timing | Missing required language direction, unavailable weights or unsuitable sustained compute |

Quantisation is a measurement decision. As a lower-bound calculation, four billion parameters at four bits require about 2.0 GB for weights alone; at eight bits they require about 4.0 GB. Scales, unquantised tensors, activations, audio encoders, caches and runtime allocations add to that. The calculation is not an APK size or a peak-RAM forecast. Quantising weights also does not automatically accelerate every operator on the phone's CPU, GPU or NPU.

Compare the same model in higher precision and its intended mobile quantisation using identical cases. Measure recogniser error, translated meaning, speaker consistency, first useful output, total compute time, peak process memory and thermal behaviour. Keep names, quantities and negation as separate error categories so a superficially fluent smaller model cannot conceal a serious regression. Verify runtime/backend support before downloading multi-gigabyte weights or replacing the working native build.

Expected operating cost should be reported in two parts: local energy/storage and optional external services. A completely local inference path avoids provider charges per phrase; it still has model-distribution, development and battery costs. Optional cloud comparison should record actual usage under explicit consent. No provider cost estimate is justified until an engine and measured workload are selected.

Google's September 2026 Translate update already includes Android background live translation. [22](https://blog.google/products-and-platforms/products/translate/google-translate-ios-android-upgrades/) Therefore hands-free operation alone cannot establish a next-generation product. The proposed differentiators must be demonstrated in family conversation: stable group attribution, useful handling of dialect and overlap, low accumulating delay, dependable local operation and minimal attention to the phone. These are evaluation goals, not claims of superiority over products already tried.

## Proposed audio architecture

The following is a proposed design, not a description of implemented capabilities.

```mermaid
flowchart TD
    Devices[Phone and available headset inputs] --> Capture[Native capture with timestamps and route evidence]
    Capture --> Echo[Echo control with playback reference]
    Echo --> Front[Speech activity and optional separation]
    Front --> Tracks[Persistent speaker tracks and overlap state]
    Tracks --> Attention[Conversation membership and focus]
    Attention --> ASR[Per-speaker incremental recognition]
    ASR --> Context[Language and conversational context]
    Context --> Commit[Meaning-aware translation commitment]
    Commit --> Captions[Attributed live captions]
    Commit --> Scheduler[Output timing and interruption policy]
    Scheduler --> Render[Verified device routing and optional spatial rendering]
    Render --> Reference[Timestamped playback reference]
    Reference --> Echo
```

Capture should retain the information needed by later stages. Downmixing independent microphones too early prevents subsequent spatial processing from using their differences. Where only a mono stream exists, a model can attempt learned separation, but location and separation confidence need to reflect that evidence. Independently sampled phone and headset streams must not be treated as a calibrated array without measuring synchronisation, latency and drift.

Each speech segment should carry session identity, a monotonic time range, source stream, channel layout, speaker candidates and overlap status. Recognition adds provisional text and revisions; translation adds committed meaning and the source interval it covers. Keep audio on the native side and send bounded metadata/text updates to the interface. This makes errors diagnosable: a wrong translation can be traced to recognition, attribution, commitment or playback rather than merely labelled “bad AI.”

Speaker state should include a stable internal ID, several trusted embedding observations, match uncertainty, activity history and optional location. Do not continuously enrol a person from mixed or uncertain audio: that can contaminate the profile and make later errors self-reinforcing. Require clearer evidence to change identity than to maintain a plausible existing track, and test the consequences when a new person sounds similar.

Labels such as Woman 1, Man 2 and Boy 1 can be editable presentation aliases. They must remain attached to the stable person ID. If automatic descriptive suggestions are added, keep them tentative and correctable; voice alone should not produce a definitive age or demographic claim. A returning person should retain the same alias even after changing language or seat.

## Hearing while speaking

Muting recognition during translated playback creates a blind interval precisely when people may interrupt. Transcript matching can suppress recognisable feedback after the fact, but it cannot restore a quieter person whose words were masked by playback. Echo handling therefore belongs before recognition, with transcript filtering as a secondary check.

Android exposes an acoustic echo canceller tied to an AudioRecord session; availability and successful creation must be checked. [15](https://developer.android.com/reference/android/media/audiofx/AcousticEchoCanceler) WebRTC's audio processing interface accepts both capture and reverse/render streams, providing a concrete software-reference path to evaluate. [16](https://webrtc.googlesource.com/src/+/refs/heads/main/api/audio/audio_processing.h)

**Recommendation:** first compare platform echo cancellation with a controlled playback-reference implementation. To provide that reference, speech synthesis needs to expose the audio sent to playback, with timing; the current fire-and-forget system-voice abstraction is insufficient for that experiment. Verify double-talk recovery, not just that the app fails to transcribe its own voice in an otherwise silent room.

Actual routing needs its own experiment. Requesting a phone speaker or headset route is not evidence that Android accepted it, nor that two destinations can operate simultaneously on a specific handset. Record the requested and actual route, measure a known playback signal at each destination, and repeat while recording. Route switching may alter the microphone path, signal processing or playback quality. The app should report a degraded state when the intended route cannot be maintained.

## Timing and conversational context

The current phrase committer protects stable text, but stable text is not necessarily a complete meaning. “I thought we should…” may remain unchanged for a second while the decisive clause has not arrived. The proposed commitment policy should consider punctuation, grammar, ASR stability, elapsed time, translated-prefix stability and whether an interruption occurred. Compare policies on the same continuous recordings rather than choosing a delay by intuition.

Keep revisable captions separate from irreversible spoken output. A provisional translation may be rewritten on screen. Once audio has played, a later correction must either be made explicit or avoided by waiting for enough context. Maintain a committed prefix and a bounded uncommitted suffix per speaker. Reuse recent conversational context without repeatedly translating and speaking the whole history.

Latency needs several clocks: actual speech onset to first useful caption; onset to first useful translated audio; source phrase end to completion of its translation; and the age of queued material. Report median and tail values along with errors. A faster but wrong translation should not win because only first-audio time was measured. Record the target audio physically when validating end-to-end latency.

Playback also has a capacity limit. If incoming meaningful content accumulates faster than translated speech can be delivered, an indefinitely growing queue cannot remain conversational. The first policy should preserve content in captions and visibly expose lag. Research options include modest speech-rate adjustment, focus on the active participant and explicit recovery after interruptions. Dropping, merging or summarising meaning must be a deliberate visible mode, not a hidden way to improve latency figures.

## Hardware compatibility strategy

Compatibility should mean a common experience with measured capability levels. It should not mean pretending every headset provides equal acoustic information.

| Capability level | Proposed use | Evidence needed before enabling enhancement |
| --- | --- | --- |
| Ordinary headphone output and phone input | Universal development baseline | Actual input/output route, echo behaviour and usable placement |
| Headset microphone input | Wearer capture or a candidate environment input | Actual bandwidth, suppression of nearby voices and duplex behaviour |
| Multiple independent input channels | Spatial separation and direction tracking | Distinct signals, channel mapping, clock stability and geometry |
| Vendor-exposed processing or controls | Device-specific improvement within the same app | Documented interface, supported firmware and repeatable benefit |
| External calibrated binaural microphone or array | Research reference and optional enhanced hardware | End-to-end latency, portability and advantage over the baseline |

The initial capability probe should enumerate devices without recording. A separate, clearly initiated measurement can test recording formats and channel independence. Store capability evidence with device/OS versions and timestamps; invalidate it after route or firmware changes. Unknown and unsupported are different states.

Do not purchase specialised translation earbuds to compensate for a weak baseline. First determine whether the limitation is acoustic input, identity, translation, output routing or interaction timing. Hardware becomes a justified enhancement when a controlled comparison shows which failure it solves.

## Evaluation and decision gates

Create a small consented local corpus before tuning against casual impressions. Include two-, three- and four-person English/Chinese exchanges; people sharing a language; short acknowledgements; laughter; names and numbers; code-switching; interruptions; people returning after silence; and an unrelated conversation nearby. Record quiet, reverberant and noisy conditions, several distances and phone placements. Record actual conditions rather than calling an arbitrary noise playback level a calibrated signal-to-noise ratio.

Keep development and held-out speakers separate. Synthetic mixtures are useful for reproducible regressions, but retain real overlapping conversation as a separate result. Where possible, obtain individual reference tracks and timestamped speaker annotations; keep those recordings local and outside ordinary analytics. Do not enable ambient recording as part of an unattended test.

| Gate | Experiment | Required decision evidence |
| --- | --- | --- |
| A: Capture and playback | Current S24, phone input, available headset routes, playback during capture | Real routes, gaps, usable bandwidth, lost nearby speech and echo failures |
| B: Identity | Small embedding tracker versus a streaming diarization reference | Speaker-attributed error, identity swaps/minute, new-speaker delay, overlap error; held-out voices |
| C: Acoustic front end | Raw input versus enhancement, mono separation and available spatial input | Downstream recognition and attribution benefit, not only cleaner-sounding audio |
| D: Interpretation | Current cascade versus context-aware commitment and a suitable simultaneous reference | Bilingual meaning assessment, names/numbers/negation, corrections and full latency distribution |
| E: Conversation | Continuous 20-minute human session with interruptions and membership changes | Comprehension, conversational repairs, attention needed, lag growth, battery and thermals |

Recommended initial engineering targets are: no routine per-turn touch; no capture shutdown caused by playback; no silent cloud fallback; stable identity after a person returns; no hidden content loss; and explicit indication of unresolved overlap. For timing, investigate roughly two to three seconds for useful translated audio in ordinary phrases while separately reporting longer context-dependent delays. These are proposed targets to test, not demonstrated product performance or universal human preferences.

Speaker tests should include overlap when calculating diarization error and state the scoring tolerance. Also measure speaker-attributed word/character error: correct words assigned to the wrong person are a serious product failure. Compare English word error with a stated Chinese character/token protocol. Compute speed, peak process memory and energy under the complete concurrent pipeline, not from isolated models.

A candidate advances only when its improvement survives the held-out set and its added compute/latency remains acceptable. A failed gate should produce an attribution of the failure and a bounded next experiment. It should not trigger another visual redesign or an unmeasured model swap.

## Delivery priorities

First finish the S24 audio evidence: actual routes, full-duplex behaviour and useful latency. In the same development programme, establish the group/noise corpus and the identity/separation reference results. This keeps the difficult product requirements active while the existing application becomes reliable enough to evaluate.

Next replace provisional language-based identity with a measured speaker path and connect timestamped per-speaker recognition. Introduce meaning-aware commitment only with comparison recordings, since premature chunking can amplify acoustic mistakes. Finally evaluate spatial and expressive output against simpler distinct voices: the additional model cost should earn an observable improvement in following the conversation.

The remaining uncertainties are concrete: which useful microphone signals the available headset exposes; whether independent output routes can be maintained during capture on the S24; the best Chinese/English quality/latency trade-off; how group identity survives overlap; and the sustained compute budget. None is resolved by an APK build. Each has a defined experiment, and none requires assuming the whole problem is either solved or impossible.

## Offline operation during visits to China

No connectivity is a product requirement, including startup, recognition, translation and playback. Downloading a model once is useful only if every other component also works without a connection. A development app that waits for a computer-hosted JavaScript server fails this requirement even when inference is local. The acceptance artifact must therefore be a standalone Android build with its application bundle included.

The existing phone baseline remains the pinned bilingual Zipformer recognizer and downloaded ML Kit translation packs. ML Kit documents explicit model management, allowing setup before travel. Its language-pack readiness is a separate check from recognizing speech and having usable voices. The app should not initiate a model download when someone starts a conversation. [23](https://developers.google.com/ml-kit/language/translation/android)

Voice synthesis was an uncovered dependency in this cascade. The Expo adapter exposes available voice identifiers without the network requirement needed for an offline policy. Android exposes this information through `Voice.isNetworkConnectionRequired()`; a separate feature flag identifies voices still awaiting installation. The new hands-free bridge excludes those candidates, explicitly selects a remaining voice, and rejects an unavailable selection instead of asking for the system default. [24](https://developer.android.com/reference/android/speech/tts/Voice#isNetworkConnectionRequired()) [25](https://developer.android.com/reference/android/speech/tts/TextToSpeech.Engine#KEY_FEATURE_NOT_INSTALLED)

This is a software policy based on the installed engine's declarations. It does not independently audit a third-party engine's traffic or prove that its metadata is accurate. The physical acceptance check must still disable connectivity, cold-launch the app, and verify intelligible spoken output in both languages. With an external headset, turn Bluetooth back on while leaving Wi-Fi and mobile data off and record the actual output route.

### Candidate decisions

The following shortlist is a recommendation for controlled comparison, not a ranking of measured phone performance. The core model cards and Android references were refreshed on 13 September 2026; the earlier source inventory remains the prior review's evidence.

| Component | Working baseline | Next comparison | Decision criterion |
| --- | --- | --- | --- |
| Mandarin/English recognition | Installed int8 bilingual Zipformer | Streaming Paraformer in the same runtime | Lower Mandarin character error and fewer corrections at the same sustained latency |
| Henan dialect recognition | Baseline has no family-dialect acceptance result | Qwen3-ASR 0.6B | Better held-out Henan/English accuracy, with an actually functioning mobile runtime and bounded compute |
| Text translation | Downloaded ML Kit packs | Quantised TranslateGemma 4B | Better preservation of meaning, names, numbers and negation without accumulating speech delay |
| Speech output | Explicitly selected installed Android voices | A pinned bundled local TTS engine only if device voices fail acceptance | Intelligibility, time to first audio, storage and operation without network access |
| Group conversation | Single mixed recognition stream | Speaker tracking and extraction experiments already defined above | Correct attribution and recovered overlapping words, with measured phone cost |

The sherpa maintainers document a streaming Paraformer integration, reducing runtime-integration uncertainty relative to an unrelated backend. That does not establish better recognition than the current recognizer; both must receive the same recordings and endpoint policy. [21](https://k2-fsa.github.io/sherpa/onnx/pretrained_models/online-paraformer/index.html)

Qwen's 0.6B model card explicitly lists Henan alongside Mandarin/English and provides streaming and offline inference paths. Its examples use Python/Transformers or vLLM; their existence is not an Android deployment result. The advertised high batch throughput must not be interpreted as interactive phone latency. An Android candidate needs its own verified runtime, conversion and quantisation test before it can replace the phone baseline. [26](https://huggingface.co/Qwen/Qwen3-ASR-0.6B)

Google positions TranslateGemma 4B for mobile and edge use. The model card describes text-translation inputs and outputs, so direct continuous speech, diarization and echo handling remain outside that component. Evaluate complete contextual clauses first: repeatedly translating unstable fragments can erase any quality advantage. [19](https://blog.google/innovation-and-ai/technology/developers-tools/translategemma/) [27](https://huggingface.co/google/translategemma-4b-it)

For planning only, four billion parameters at four bits per weight give a nominal two billion bytes of weight payload. This is arithmetic, not a measured artifact size or RAM requirement. Quantisation metadata, unquantised tensors, runtime allocations and concurrent recognition add overhead; useful sustained performance must be measured while the whole pipeline is active. Avoid treating a model fitting into memory as a latency or battery result.

### Practical acceptance sequence

1. Prepare the recognition files, both translation packs and both voices while connected. Record versions and hashes where available. Do not clear existing app data when upgrading the test build.
2. Install a standalone test build, close the computer server, disable Wi-Fi/mobile data, and cold-launch. Confirm that startup and readiness checks finish without a network service.
3. Speak ten original English and ten Mandarin phrases with names, numbers, negation and short replies. Verify captions, translated meaning and spoken output. Record failures separately at each stage.
4. Test Henan speech supplied by consenting family speakers as a separate set. Standard Mandarin, synthesised examples and an evaluator imitating a dialect do not substitute for it.
5. Run the bounded conversation endurance test, including interruptions and translation playback during incoming speech. Record lag growth, route changes, thermal status and any missed speech. Keep group/overlap acceptance open until actual multi-person evidence exists.
6. Repeat after an app restart. A successful warm session alone does not establish travel readiness. When Bluetooth is used, verify that enabling it has not also restored Wi-Fi or mobile data.

Suggested seed phrases for step 3 include “We are not leaving until half past four,” “Did she say fifteen or fifty?”, “I have already eaten, but I would like some tea,” “不是明天，是后天”, “他说十五还是五十？”, and “等他回来再吃饭”. These are authored test fixtures, not a benchmark or a claim about Henan dialect. Use a bilingual evaluator to judge meaning and annotate which mistakes originated in recognition versus translation.

The immediate implementation closes the unchecked voice-selection path. It does not solve translation quality, stable group identities, overlapping speech or physically separate phone/earbud playback. Those remain the research programme's next decision gates, with the existing app providing a reproducible comparison baseline. Implementation and verification status are recorded in [Offline continuation](OFFLINE_CONTINUATION.md).

## Sources

Sources verified during the September 2026 review. Papers describe their own evaluation conditions; model cards describe particular releases.

1. Apple. [Use Live Translation with your AirPods](https://support.apple.com/en-ie/123185). 8 April 2026; microphone use, local processing and return playback.
2. Android Developers. [BLE Audio recording](https://developer.android.com/develop/connectivity/bluetooth/ble-audio/audio-recording). Updated 26 February 2026; supported stereo capture and device preference.
3. Android Developers. [MicrophoneInfo: channel mapping](https://developer.android.com/reference/android/media/MicrophoneInfo#getChannelMapping()). API reference; direct versus processed input.
4. Chen, Wang, He and Gollakota. [Spatial Speech Translation: Translating Across Space With Binaural Hearables](https://homes.cs.washington.edu/~gshyam/Papers/spatialtranslation.pdf). CHI 2025; sections 3–5, hardware and latency study.
5. Hu, Itani, Chen and Gollakota. [Proactive Hearing Assistants that Isolate Egocentric Conversations](https://arxiv.org/abs/2511.11473). EMNLP 2025. [Project and code](https://proactivehearing.cs.washington.edu/).
6. University of Washington. [AI headphones automatically learn who you’re talking to](https://www.washington.edu/news/2025/12/09/ai-headphones-smart-noise-cancellation-proactive-listening/). 9 December 2025, corrected 12 December; prototype limitations.
7. NVIDIA. [Streaming Sortformer Diarizer 4spk v2.1 model card](https://huggingface.co/nvidia/diar_streaming_sortformer_4spk-v2.1). Release-specific limitations, overlap scoring, benchmarks and licence.
8. Shi, Xiao, Fan, Ling and Li. [Train Short, Infer Long: Speech-LLM Enables Zero-Shot Streamable Joint ASR and Diarization on Long Audio](https://arxiv.org/abs/2511.16046). 20 November 2025; JEDIS-LLM.
9. Kyutai. [Hibiki-Zero 3B model card](https://huggingface.co/kyutai/hibiki-zero-3b-pytorch-bf16). Associated [paper](https://arxiv.org/abs/2602.11072), 11 February 2026; supported languages, inference scope and weight licence.
10. Yang and Nakamura. [CUHKSZ Simultaneous Speech Translation System for IWSLT 2026](https://aclanthology.org/2026.iwslt-1.13/). July 2026; English-to-Chinese speech-to-text results.
11. Google. [ML Kit translation](https://developers.google.com/ml-kit/language/translation). Product capabilities and quality guidance.
12. Wang et al. [SLT 2026 REAL-TSE Challenge](https://arxiv.org/abs/2607.15198). 16 July 2026; real conversational extraction and online evaluation.
13. Xue, Ouyang and Li. [A Practical Evaluation Method for Long-Form Simultaneous Speech-to-Speech Translation](https://arxiv.org/abs/2606.15059). 13 June 2026, revised 6 August; generated-speech alignment and accumulating latency.
14. IWSLT. [2026 Simultaneous ST track](https://iwslt.org/2026/simultaneous). Long-form tasks and evaluation directions.
15. Android Developers. [AcousticEchoCanceler](https://developer.android.com/reference/android/media/audiofx/AcousticEchoCanceler). Availability and capture-session attachment.
16. WebRTC project. [AudioProcessing interface](https://webrtc.googlesource.com/src/+/refs/heads/main/api/audio/audio_processing.h). Capture/render reference streams and processing configuration.
17. Agranovich et al., Google Research/DeepMind. [SimulTron: On-Device Simultaneous Speech to Speech Translation](https://arxiv.org/pdf/2406.02133). 4 June 2024; section 4 and tables 3–5, Pixel 7 Pro deployment and quantisation.
18. Qwen. [Qwen3-ASR-0.6B native Transformers model card](https://huggingface.co/Qwen/Qwen3-ASR-0.6B-hf). Associated [technical report](https://arxiv.org/abs/2601.21337), 2026; model sizes and Henan dialect coverage.
19. Vilar and Black, Google. [TranslateGemma: A new suite of open translation models](https://blog.google/innovation-and-ai/technology/developers-tools/translategemma/). 15 January 2026; specialist model sizes and intended mobile use.
20. Google. [Gemma 4: Our most capable open models to date](https://blog.google/innovation-and-ai/technology/developers-tools/gemma-4/). 2026; E2B/E4B mobile-oriented model capabilities, not a translation latency benchmark.
21. k2-fsa. [Online Paraformer models](https://k2-fsa.github.io/sherpa/onnx/pretrained_models/online-paraformer/index.html). Maintainer documentation; bilingual streaming alternative.
22. Kapur, Google. [Google Translate rolls out new upgrades for iOS and Android](https://blog.google/products-and-platforms/products/translate/google-translate-ios-android-upgrades/). 4 September 2026; Android background live translation.
23. Google. [Translate text with ML Kit on Android](https://developers.google.com/ml-kit/language/translation/android). Updated 10 September 2026, accessed 13 September; explicit model management and pre-download.
24. Android Developers. [Voice.isNetworkConnectionRequired](https://developer.android.com/reference/android/speech/tts/Voice#isNetworkConnectionRequired()). Accessed 13 September 2026; engine-reported voice locality.
25. Android Developers. [TextToSpeech.Engine.KEY_FEATURE_NOT_INSTALLED](https://developer.android.com/reference/android/speech/tts/TextToSpeech.Engine#KEY_FEATURE_NOT_INSTALLED). Accessed 13 September 2026; voice installation status. See also [TextToSpeech errors](https://developer.android.com/reference/android/speech/tts/TextToSpeech#ERROR_NOT_INSTALLED_YET).
26. Qwen. [Qwen3-ASR-0.6B model card](https://huggingface.co/Qwen/Qwen3-ASR-0.6B). Accessed 13 September 2026; Henan coverage and supported inference tooling.
27. Google. [TranslateGemma 4B model card](https://huggingface.co/google/translategemma-4b-it). Accessed 13 September 2026; text-translation model scope.
