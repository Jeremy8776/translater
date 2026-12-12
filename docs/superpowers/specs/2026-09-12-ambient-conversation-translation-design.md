# Ambient conversation translation

Design, 12 September 2026. Supersedes the turn-based interaction model in the current app.

**Historical implementation plan.** The [product contract](../../PRODUCT_INTENT.md) and
[current research](../../AMBIENT_INTERPRETER_RESEARCH.md) supersede conflicting assumptions
below. Group/noise capability remains central, not deferred product scope. The headset/Apple
microphone assertions were incorrect, the recognition files total about 198 MB rather than
80 MB, and a fixed latency claim is not established by device evidence. Playback gating is
an experimental compromise, not an acceptable final full-duplex design.

## Premise

Place the phone on a table, wear any earbuds, and hear the people around you translated
into your ears while they hear you translated out of the phone speaker. No tapping, no
turn-taking, no mode switching. The existing app is a push-to-talk translator; every
competitor in that category is mediocre for the same reason, which is that a conversation
is not a sequence of button presses.

Apple's AirPods Live Translation is the quality benchmark. Timekettle is the example of
what not to ship.

## Scope of this document

This spec covers **rung 1 only**. The full capability ladder:

| Rung | Capability | The hard thing it adds |
| --- | --- | --- |
| **1** | Two-way, two people, quiet room, hands-free | Continuous capture, self-vs-other routing, feedback control, latency budget |
| 2 | Session endurance | 20-minute thermals, route changes, calls, lock screen, backlog |
| 3 | Three to four speakers, labelled | Streaming diarization, arrival-order identity, overlap |
| 4 | Noisy rooms | Beamforming and dereverberation front-end. Research, not build |
| 5 | Breadth | Language packs, non-Samsung hardware, iOS |

Rung 4 is unsolved for consumer hardware and is where competitors fail. Nothing in rungs
1 to 3 may depend on it.

## Confirmed product decisions

- **Two-way and ambient.** The user's speech is translated to the phone speaker; everyone
  else's is translated to the user's earbuds. Both directions run continuously.
- **On-device first.** Recognition, translation and synthesis run on the phone. Cloud is a
  later opt-in, not the v1 path.
- **Rung 1 success is two people in a quiet room, hands-free, correctly routed, under two
  seconds.**

## Research findings that constrain the design

These are load-bearing. Each one removed an option that looked attractive.

**Hardware assumptions corrected.** Use the source-backed microphone analysis in the
[research report](../../AMBIENT_INTERPRETER_RESEARCH.md). Phone capture is the initial
implementation path, not a requirement that headwear be output-only. Verify actual device
routes, exposed channels, processing and duplex behaviour before choosing an enhanced path.

**Streaming diarization is not needed at rung 1.** Sortformer solves tracking *several
unknown* speakers. Rung 1 has two speakers and one of them is the user. That is target
speaker verification: one cosine comparison against an enrolled voiceprint. A speaker
embedding model in the tens of megabytes replaces 117M parameters and 147 MB. Published
results for this exact pipeline report greater than 0.90 median accuracy at 0.95 to 0.98
specificity with cosine thresholds of 0.7 to 0.75. Sortformer moves to rung 3 where it
earns its cost.

**sherpa-onnx diarization is offline-only.** It segments, embeds and clusters a completed
recording. It cannot be used for live speaker tracking. This is a trap worth recording,
because sherpa-onnx is otherwise the right toolkit.

**One bilingual ASR model covers both speakers.** The streaming Zipformer bilingual zh-en
model's verified files total roughly 198 MB. No language switching, no
second recogniser instance, no per-utterance language identification.

**Latency is a quality trade-off to measure.** The current prototype has not established
speech-onset-to-translated-audio latency. Compare useful output, translation errors and
long-session backlog together; do not treat four seconds as a universal failure threshold.

## Architecture

### Principle: the audio path never crosses the React Native bridge

Capture, voice activity detection, speaker verification and recognition all run in native
code. Only committed text, speaker attribution and level metadata cross to JavaScript.
JavaScript owns session state, settings and the interface. Putting the bridge inside the
hot path would add latency and jitter to the one thing that cannot tolerate either.

### Data flow

```mermaid
flowchart TD
    MIC[Phone microphone] --> CAP[Continuous capture, foreground service]
    CAP --> GATE{Own audio playing?}
    GATE -- yes --> DROP[Discard frames]
    GATE -- no --> VAD[Voice activity gate]
    VAD --> EMB[Speaker embedding]
    EMB --> WHO{Matches enrolled voiceprint?}
    WHO -- yes --> ASRU[Streaming recognition]
    WHO -- no --> ASRT[Streaming recognition]
    ASRU --> CU[Phrase commitment]
    ASRT --> CT[Phrase commitment]
    CU --> TU[Translate to their language]
    CT --> TT[Translate to your language]
    TU --> SPK[Phone speaker]
    TT --> EAR[Earbuds]
    CU --> UI[Live captions]
    CT --> UI
```

### Native modules

New package `com.translater.audio`. The existing `TranslatorAudioProbe` stays as the
diagnostic tool it is; this is a separate engine.

| Module | Responsibility | Depends on |
| --- | --- | --- |
| `ConversationCaptureService` | Foreground service lifecycle, notification, permission and route loss | Android service APIs |
| `AudioCaptureEngine` | `AudioRecord` loop, ring buffer, route selection, `AcousticEchoCanceler` setup | Android audio APIs |
| `PlaybackGate` | Tracks when our own synthesis is sounding; gates capture frames | `AudioCaptureEngine` |
| `VoiceActivityGate` | Silence and speech boundary detection | Silero VAD via sherpa-onnx |
| `SpeakerVerifier` | Embedding extraction, cosine match against the stored profile | 3D-Speaker embedding model via sherpa-onnx |
| `StreamingRecognizer` | sherpa-onnx streaming Zipformer wrapper, partial and final results | sherpa-onnx |
| `ConversationBridge` | React Native module surface and event emission | all of the above |

Model choices are candidates to be confirmed by benchmark on the S24 Plus, not settled
facts. The selection criteria are first-audio latency, memory peak under concurrency, and
sustained behaviour, weighed together rather than model size alone.

### JavaScript modules

| Module | Responsibility |
| --- | --- |
| `services/conversationSession.ts` | Session orchestration and state machine |
| `services/phraseCommitter.ts` | Stable phrase policy; decides what is safe to speak |
| `services/echoRejector.ts` | Text-level rejection of our own synthesis returning as a transcript |
| `services/translationEngine.ts` | Engine interface; on-device and network implementations behind it |
| `services/outputRouter.ts` | Chooses earbuds or speaker, owns the bounded synthesis queue |
| `services/speakerProfile.ts` | Voiceprint enrolment storage and lifecycle |
| `services/modelProvisioning.ts` | Model download, integrity verification, readiness state |
| `hooks/useConversation.ts` | Session state for the interface |
| `components/LiveCaptions.tsx` | Provisional and committed text, per speaker |
| `components/EnrolmentFlow.tsx` | One-time voiceprint capture |
| `screens/ConversationScreen.tsx` | The ambient session surface |

Two of the eleven currently-dead modules are candidates for revival rather than rewrite:
`modelManagerService.ts` and `ModelProvisioningOverlay.tsx`. They must be read and judged
on merit, not adopted because they exist.

Every file stays under the project's 500-line limit. Each module above has one
responsibility and can be tested without the others.

## Key design decisions

### Enrolment identifies the user

The user records roughly 15 to 20 seconds of speech once. The resulting embedding is
stored in the existing secure storage. At runtime each detected speech segment is embedded
and compared by cosine distance; above threshold it is the user and routes to the phone
speaker, below it routes to the earbuds.

Enrolment is required before a session can start, and re-enrolment must be available,
because a voiceprint captured in one environment can degrade in another. A failed match
must degrade to *treating the speaker as not-the-user*, which is the safe direction: the
worst case is hearing your own words translated in your ear, not broadcasting a stranger's
speech back at them.

### Feedback control has three independent layers

This is the largest technical risk at rung 1. The phone speaker plays translated speech
inches from the microphone that is capturing everything. Untreated it loops: speaker to
microphone to transcript to translation to speaker.

1. **`AcousticEchoCanceler`** on the capture session where the device supports it.
2. **A hard capture gate.** `PlaybackGate` discards captured frames while our own
   synthesis is sounding, plus a short tail for room decay.
3. **A text-level rejection.** Any committed transcript that closely matches text we have
   just spoken is discarded before translation.

No single layer is trusted. Layer 2 alone would deafen the system while it talks, which is
why layer 1 exists; layer 1 alone is device-dependent, which is why layers 2 and 3 exist.

The open-ear clips also leak playback into the phone microphone, but at table distance
that is the smaller signal and the same three layers cover it.

### Phrase commitment, not partial playback

Recognition partials revise. Speaking a revised partial is irreversible and misleads the
listener even when the final text is correct. Rung 1 commits on a voice-activity boundary
plus a stability window, translates the committed phrase, then speaks it. Adaptive
prefix policies are a rung 2 or 3 optimisation and are not needed to hit two seconds in a
quiet room.

### Language pair is declared at rung 1

The user sets both languages before starting. Automatic language identification on short
utterances is error-prone and buys nothing when there are two known participants. It
belongs at rung 3 with multi-speaker support.

### The translation engine is an interface from the start

`translationEngine.ts` defines the contract. Two implementations ship at rung 1: **ML Kit
on-device translation** as the default, and the **existing DeepL adapter** as an opt-in
network engine. ML Kit is the rung 1 default because criterion 9 requires a working
airplane-mode session, which a network engine cannot satisfy. Google describes ML Kit as
suited to casual translation and pivots non-English pairs through English, so its
conversational quality must be benchmarked against DeepL on real phrases rather than
assumed adequate. Higher-quality local translation, such as a quantized TranslateGemma,
is a rung 2 upgrade behind the same interface.

Building the interface now is the one piece of forward-looking structure worth the cost,
because both modes are required and retrofitting an interface around a hardwired provider
is more expensive than defining one.

### Synthesis must be verifiably offline

Offline mode cannot assume the system default voice is local. Android's `TextToSpeech`
exposes per-voice network requirements; the output stage must check them and refuse to
present a session as offline-capable when the selected voice needs a connection. Rung 1
uses device voices with that check. Bundling an offline synthesizer is a rung 2 decision
to be taken only if device voices prove inadequate on this hardware.

Synthesis runs natively rather than through `expo-speech`, because the output stage sits
in the latency path and needs frame-accurate coordination with `PlaybackGate`.

### Model delivery is a first-run download, not an APK payload

The rung 1 model set is roughly 80 MB for bilingual streaming recognition plus the VAD and
embedding models, plus ML Kit language packs. The debug APK is already 180 MB. Models are
downloaded on first run into app storage with integrity verification, resumable transfer
and a visible provisioning state, never bundled into the binary. A session cannot start
until the set it needs is present and verified.

## Error handling and failure modes

| Failure | Required behaviour |
| --- | --- |
| Microphone permission revoked mid-session | Session stops, visible recoverable state, foreground notification cleared |
| Earbuds disconnect | Session continues, output falls back to phone speaker, user is told |
| Route change mid-session | Capture continues, new route reported, no silent switch |
| Incoming call | Session suspends and resumes, microphone released |
| Synthesis queue grows | Backlog surfaced to the user. Never silently drop or summarise speech |
| Recognition stalls | Bounded timeout, visible error, session recoverable without restart |
| Translation engine fails | Phrase identity preserved, retry offered, original text retained |
| Voiceprint match ambiguous | Treat as not-the-user; route to earbuds |
| Model download interrupted or corrupt | Resumable, integrity-checked, session blocked until verified |
| Selected voice requires a connection | Session cannot be presented as offline-capable; user is told which voice and why |

Silent failure is the specific defect this project has already been bitten by. Every
failure above must produce a visible state.

## Testing strategy

**Pure logic, unit tested without hardware.** `phraseCommitter`, `outputRouter`,
`translationEngine` implementations, and the text-level echo rejection are all pure
functions over inputs and are tested in the existing `node --test` suite alongside the
current 24 tests.

**Native boundaries, tested with fakes.** The existing pattern in `tests/load-source.mjs`
mocks native modules; the conversation bridge is mocked the same way so session
orchestration, routing and failure recovery are tested without a device.

**On-device measurement, not assertion.** Latency, thermals and battery cannot be unit
tested. Rung 1 ships with an instrumented session that records, without logging
conversation content: time from end of committed phrase to first translated audio,
recognition delay separately, queue depth over time, and route changes. These produce the
evidence for the acceptance criteria below.

**Adversarial feedback test.** A deliberate test with the phone speaker at full volume
next to the microphone, verifying no loop forms with each of the three layers individually
disabled.

## Acceptance criteria for rung 1

Measured on the Galaxy S24 Plus, not asserted.

1. One start action begins a session; no further taps are needed to converse.
2. Speech from either participant reaches captions and translated audio without tapping.
3. Median time from end of committed source phrase to first translated audio at or below
   1.5 seconds; p95 at or below 3 seconds. Recognition delay reported separately.
4. Speaker routing is correct in at least 95 percent of segments across a scripted
   ten-minute two-person exchange.
5. No feedback loop forms in the adversarial test with all three layers active.
6. No silent phrase loss, no duplicate spoken revisions, no unbounded queue.
7. A ten-minute continuous session completes with memory, battery drain and thermal state
   recorded.
8. Every failure in the table above produces a visible, recoverable state.
9. Airplane mode session works end to end with on-device models.

Criterion 3 is a target to be revised from device evidence, not a promise.

## Deferred, with reasons

- **Streaming diarization and speaker labels.** Rung 3. Needs Sortformer.
- **Inferred gender and age labels.** Requested as "woman 1, man 2". The classifiers are
  accurate, roughly 99 percent for gender, and cheap. They are deferred because a wrong
  label misgenders a real person directly into the user's ear and may be repeated aloud.
  Arrival-order and position labels are never socially wrong and are more useful for
  knowing who is speaking. If inferred attributes are added at rung 3 they should be
  opt-in with the error rate stated.
- **Overlapping speech separation.** Rung 4.
- **Automatic language identification.** Rung 3.
- **Cloud streaming engines.** Interface exists at rung 1; implementations later.
- **Splitting earbuds by language, per-ear routing.** Not required by the premise.

## Known debt this design does not address

Carried from the current codebase and tracked separately: roughly 1,300 lines of dead code
across eleven unreachable modules, the missing timeout on native recognition startup in
`TranslatorSpeechModule`, and a `StatusBarModule` render loop. The turn-based path remains
as a diagnostic fallback and should not be deleted until rung 1 is proven on hardware.

## Sources

- [Android SpeechRecognizer, not intended for continuous recognition](https://developer.android.com/reference/android/speech/SpeechRecognizer)
- [Android Bluetooth LE Audio overview](https://developer.android.com/develop/connectivity/bluetooth/ble-audio/overview)
- [Android AudioRecord](https://developer.android.com/reference/android/media/AudioRecord)
- [Apple, AirPods Pro 3 and Live Translation](https://www.apple.com/newsroom/2025/09/introducing-airpods-pro-3-the-ultimate-audio-experience/)
- [Target Speaker Identification: A Low-Latency Streaming Pipeline](https://arxiv.org/abs/2608.17972)
- [Streaming Sortformer: Speaker Cache-Based Online Speaker Diarization with Arrival-Time Ordering](https://arxiv.org/pdf/2507.18446)
- [nvidia/diar_streaming_sortformer_4spk-v2](https://huggingface.co/nvidia/diar_streaming_sortformer_4spk-v2)
- [sherpa-onnx](https://k2-fsa.github.io/sherpa/onnx/index.html)
- [ML Kit on-device translation](https://developers.google.com/ml-kit/language/translation)
- [Recent Advances in End-to-End Simultaneous Speech Translation](https://arxiv.org/pdf/2406.00497)
- [Reducing Latency in Simultaneous Machine Interpreting with LLMs](https://www.claudiofantinuoli.org/2025/08/25/reducing-latency-in-simultaneous-machine-interpreting-with-llms/)
