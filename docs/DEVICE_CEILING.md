# Making the device the ceiling

The developer's direction on 13 September 2026: get the best result out of the S24 and any other device, so that the physical hardware, not the software, is what limits quality. This report states where the software is the limit today, using measurements from this session, and the ordered work to move the limit onto the hardware. It extends the [research report](AMBIENT_INTERPRETER_RESEARCH.md) and does not replace its decision gates.

## What the device measurements say

| Stage | Measured on the S24 today | Verdict |
| --- | --- | --- |
| Compute | Recognizer real-time factor 0.082 on 2 CPU threads; thermal status 0 through sessions | **Not the limit.** Roughly 12x headroom is unused, and the NPU is unused entirely |
| Capture | Speech at about 20 cm arrived at -38 to -33 dBFS over a -55 to -58 dBFS floor on the unprocessed `VOICE_RECOGNITION` input | **Software limit.** The app bypassed the vendor's multi-mic, level and noise processing |
| Recognition | 36 s of steady speech (13:00:34 to 13:01:10) produced zero partials and zero finals; elsewhere 5 finals in 38 s | **Software limit.** A 2023 int8 model; the failure cannot be diagnosed without the audio |
| Endpointing | A phrase finalised about 2 s after speech on native defaults; now 0.8 s | Policy limit, partly addressed |
| Translation | ML Kit: 10 to 91 ms per phrase | Fast; quality and context are the limit, not speed |
| Playback | 0.8 to 2.7 s per phrase, one at a time, system voices | Serial output is a conversational limit |
| Group speech | One mixed stream, no separation, identity by language only | Architecture limit |

The pattern is clear: the phone has spare compute and several microphones, and the software uses one unprocessed channel, one small model on two CPU threads, and one output queue.

## Principle: measure on recordings, not impressions

Every recent change (gain, endpoint, microphone processing) was chosen by reasoning and then judged by a live impression. That cannot separate capture, model, endpoint and translation failures, and the 36 s silent stretch proves it: counts show *that* it failed, not *why*.

**Step 1 is a record-and-replay bench.** An explicit, visible opt-in in the speech test saves the exact 16 kHz PCM the recognizer received (after gain), plus the per-second level log, into app-private storage. A desktop script pulls it with adb and replays it through any candidate recognizer, front end or endpoint setting, reporting partial/final timing and text. Family audio stays local, is never uploaded, and is deleted from the phone after transfer. With that bench, each option below becomes a minutes-long comparison on identical audio instead of another spoken session.

### First bench results, 13 September 2026

`scripts/replay-recognition.py` replays a WAV through the same model and endpoint settings as the phone. On a synthesised English passage (`Microsoft Zira`, 16 kHz):

| Condition | Result |
| --- | --- |
| Speech at -20 dBFS | Word-perfect, RTF 0.04 on 2 desktop threads |
| Speech at -30 dBFS | Words lost ("LEAVES AND HALF PAST FOUR") |
| Speech at -40 or -50 dBFS | Nothing recognised |
| Speech at -40 dBFS with -55 dBFS noise | Fragment only ("HALF PASSED FOR") |
| Steady room noise alone, -45 to -25 dBFS | No words |
| Speech at -20 or -25 dBFS over -35 dBFS noise | Correct (one substitution at -25) |
| Endpoint 0.8 s versus 1.2 s | 0.8 s splits at the sentence pause; 1.2 s merges both sentences |

The recognizer's limit is absolute speech level, not signal-to-noise ratio. The phone delivered speech near -38 to -43 dBFS and `InputGain` was capped at about +13 dB by its -44 dBFS noise ceiling, landing speech at the -30 dBFS failure edge; this matches the 36 s with no output. The ceiling is now -30 dBFS with up to +30 dB gain. Transient, music and babble noise remain unmeasured; real recordings from the phone are the next input, and no Chinese synthetic voice is installed on the development computer.

### Device and candidate findings, 13 September 2026

- **`VOICE_COMMUNICATION` is silent on the S24 outside a call.** Three 30 s app recordings with call processing read -120 dBFS (digital zero) with brief -91 dBFS blips; a working microphone never does that. The default is back to `VOICE_RECOGNITION`, and the recognizer now stops with a visible error after 3 s of digital silence. `MIC` is still unmeasured on the device.
- **The 2025 Chinese streaming Zipformer CTC is not a drop-in replacement.** On the four bilingual test recordings from the pinned model's repository it rendered English as noise ("昨天是MADY", "TDIS里巴二ZDAFT特M肉") and took about twice the compute (RTF 0.065 to 0.069 against 0.033 to 0.044). It can only compete as the Chinese branch of a dual recognizer, which needs Chinese-only held-out audio to judge.

### Full pipeline on the phone from a test recording, 13 September 2026

Developer tools > Test recording makes the recognizer read `test-input/input.wav` (pushed with `python scripts/replay-recognition.py --push FILE`) at real-time pace instead of the microphone, and the conversation skips speech output, so the complete phone pipeline can be tested silently and repeatably. A 44 s bilingual conversation built from the pinned model's test recordings plus a synthesised English passage, attenuated to about -40 dBFS speech, produced 67 partials and 8 finals on the S24 (desktop replay at normal level: 65 and 8), with translations in 4 to 49 ms and mixed phrases split into per-language entries. The gain now recovers quiet speech end to end. Remaining visible faults were recognition errors on colloquial Chinese, not capture.

### Adaptive conversation surface and repeating voices, 13 September 2026

The main hands-free screen is now an adaptive conversation surface: before speech it presents a
spatial Family/You room map and one start action; after speech it contracts to prioritise the live
translation. Speaker identity is evidence-led rather than guessed from language. A pinned
Chinese-English 3D-Speaker CAMPPlus embedding model runs on each sufficiently long VAD segment,
and an online tracker requires repeated, unambiguous similarity before the UI calls a voice
repeating. Unstable segments stay `Unresolved voice`.

On the S24, the controlled 94 s `dinner-family` file completed 18 scripted turns from the start,
scored 31% overall recognition error over 217 normalised units, and surfaced three repeating family
voices. The script contains four family voices, so this is evidence that the conservative tracker
works, not evidence of perfect diarisation. The deliberate overlap still merged, and similar voices
were not always separated. With all three local models resident, the process measured about 930 MB
PSS and 1.05 GB RSS; endurance and lower-memory scheduling remain open.

The identical dinner played acoustically from the desktop speakers into the phone was unusable in
this setup. That separates the remaining frontier cleanly: the application flow, routing and
alternating-speaker identity work on controlled audio, while room capture, reverberation, masking by
playback and model robustness still prevent a sellable across-the-table experience.

**Acoustic conversation through desktop speakers at 50 cm, 13 September 2026.** A 66 s turn-taking file (English and Chinese clips, 6 s gaps) played from the PC while hands-free ran with unprocessed input, recording and spoken output. Speech reached -35 to -47 dBFS over -50 to -57 dBFS; gain added +5 to +21 dB. Desktop replay of the processed channel reproduced the phone's 12 finals exactly, so the pipeline is deterministic and the failures are acoustic and model-side:
- The Zipformer degraded badly at distance through a small speaker: "MONDAY" became "COMMAND", a Chinese clip became an invented run ("今天今天明天天际金发…"), the train sentence lost its start, and the "FREQUENTLY" clip produced nothing. SenseVoice on the same recording was also poor (7 finals, garbled English).
- **Own playback is the dominant real-world fault.** Spoken translations lasted 0.6 to 3.3 s and started 1 to 2 s after speech, so they overlapped the next speaker despite 6 s gaps. The phone's own Chinese output ("留下了一半个过去了他", "晚点") was recognised; the echo rejector kept it out of the transcript, but the overlapped incoming speech was lost. SenseVoice transcribed the mix of both voices.
- A misrecognition ("什么时态" heard as English "WHAT TIME") became a separate wrong-direction entry through language splitting.
**Echo cancellation A/B on the identical file.** With `echo` (unprocessed input plus the platform AcousticEchoCanceler, which reported enabled for the whole session) the phone's own speech never appeared in recognition (no "留下了", "晚点", "好你"), "MONDAY" was correct instead of "COMMAND", the invented Chinese run became shorter, and the previously silent "FREQUENTLY" clip produced "就是平凡的不认识你认识你记下来的 REQUI". Fragments still became entries ("M", "AS"). `echo` is now the default, lone fillers and one- or two-letter fragments are dropped before translation, and a bug that stopped the transcript following new entries (animated scrolls were judged as the reader scrolling away) is fixed. Routing the wearer's translations to earbuds would remove the echo path entirely and remains the product's intended output.

Verification run with those fixes installed (same file, `echo` default): the canceller stayed enabled, no own-speech transcripts, "LEAVES AT HALF PAST FOUR" and "MONDAY" correct, "ALWAYS ALWAYS" correct, the Chinese "FREQUENTLY" clip mostly right, and the transcript followed every new entry. Open: the final Chinese clip (about 58 s) produced no recognition in this run, cause not yet established; single meaningful characters such as "天" still pass through by design.

**Natural-voice dinner conversation and a stuck recognizer, 13 September 2026.** `scripts/make-test-conversation.py` builds a 94 s dinner exchange with Microsoft neural voices (Xiaoxiao and Yunxi in Chinese, Ryan and Ava in English; Chinese-only, English-only and code-switched lines, including the report's seed phrases) plus a timed transcript. Clean desktop replay: English near-perfect; Chinese content right with stuttered repeats ("饭饭饭饭饭", "泡泡泡泡茶") that persist with sherpa's own resampler, so they come from the model. Through the speakers with sentence stitching and echo cancellation, the phone produced no finals from 37 s to 84 s, losing four lines. Desktop replay reproduced the gap exactly, and a fresh recognizer on the cut audio recognised those lines ("他说十五还是五十", "I HAVE ALREADY EATEN BUT I WOULD LIKE SOME TEA"). Creating a new stream at each endpoint instead of `reset()` raised the full replay from 72 partials and 13 finals to 116 and 15 and recovered the missing lines; the app now does that. The same run showed the phone's long spoken translations leaking past the platform canceller and merging with real speakers in one phrase; the echo rejector now strips only the matching stretch instead of rejecting or keeping the whole phrase.

A rerun with fresh streams and stripping captured every line (140 partials, 16 finals, including "他说十五还是五十我没听清楚" and "不是明天是后天"), and the phone's recognised playback no longer became duplicate entries. What remains is real speech garbled where it overlapped the phone's own playback. Muting recognition during playback was tried and rejected: it breaks the product's continuous-conversation requirement by discarding anyone who speaks over a translation. **Per-destination output, built 13 September 2026.** the developer's rule: the wearer ("You") hears the other party translated into their language in headphones; the other party hears the wearer's translation from the phone speaker; with no headphones connected, everything falls back to the speaker. `OfflineSpeechModule.speakTo` now synthesises each utterance to a file and plays it with `MediaPlayer.setPreferredDevice` chosen by `OutputRoutePolicy` (wired or USB first, then Bluetooth, else the speaker), and resolves with the route Android actually used. On the S24 with no headphones connected, Chinese lines were logged "for earbuds … via phone speaker" and English lines "for speaker … via phone speaker", confirming destinations and the fallback. With Bluetooth A2DP headphones connected to the S24, the next run logged Chinese lines "for earbuds … via Bluetooth headphones" and English lines "for speaker … via phone speaker" in the same session, so per-destination routing holds while Bluetooth is active. With the wearer's translations in the headphones, the Chinese lines were recognised much more cleanly ("他说十五还是五十我没听清楚楚").

**Scoring and the Bluetooth echo-cancellation trade-off.** `scripts/score-conversation.py` aligns a recording's finals to the dinner script (VAD onset) and reports per-line character (Chinese) or word (English) error, with the phone's text beside each line. It scores raw recognizer finals, before the session strips echo, so it is harsher than the screen. Over the recorded part of each run: speaker-only before the stream fix 98%, speaker-only after 103% (every line captured but heavy echo contamination), Bluetooth with `echo` 66%, Bluetooth with `speech` 79%. With Bluetooth connected, `echo` removed the phone speaker's Mandarin but the English lines at 28.8 s and 45.5 s produced nothing; `speech` recovered one ("I LOVE DOUBLENES DID YOUR MOM MAKE THEM BY HAND", 20%) but let the Mandarin playback merge into the next Chinese line. One run each is not enough to change the default. Ryan's "We are not leaving…" line was never recognised through the PC speaker in any run, so it is an acoustic/voice limit rather than a setting.

**Family dinner script and the recognizer decision, 13 September 2026.** The developer approved an 18-line family dinner script (`config/test-conversations/dinner-family.tsv`) with Mum, Dad, grandmother, their daughter and a visitor, short natural gaps, one overlap, kinship terms, numbers, negation, code-switching and Luoyang vocabulary (恁, 中, 白客气, 得劲, 木有, 明儿个, 后儿个). No Henan neural voice exists in edge-tts; the grandmother uses the Shaanxi voice (also Central Plains Mandarin) as a stand-in, so dialect pronunciation is approximate and real family recordings remain the dialect test. `scripts/acoustic-trial.ps1` runs a trial end to end over adb. With Bluetooth headphones connected, routing held (Chinese to headphones, English to the phone speaker). The streaming Zipformer missed whole English lines even though VAD found the speech in the capture, and stuttered heavily ("好好好…" 20 times). Scoring SenseVoice (with Silero VAD) on the exact processed audio the phone recognised:

| Recording | Phone raw finals | Phone screen entries | SenseVoice finals |
| --- | --- | --- | --- |
| Family dinner, `echo` | 100% | 64% | 65% |
| Family dinner, `speech` | 83% | 58% | 43% |
| Dinner, Bluetooth, `echo` | 66% | not logged | 26% |
| Dinner, Bluetooth, `speech` | 79% | not logged | 47% |

SenseVoice finals, before any of the app's echo stripping, stitching or cleanup, beat the phone's raw finals everywhere and matched or beat its screen entries. Decision: a hybrid recogniser. The streaming Zipformer keeps producing partials for live captions; Silero VAD segments speech and SenseVoice produces the committed text that is translated and spoken. The bundled sherpa-onnx 1.13.7 AAR already contains `OfflineRecognizer`, `OfflineSenseVoiceModelConfig` and `Vad`, so no runtime upgrade is needed. The earlier SenseVoice rejection (classroom clips, VAD missing -40 dBFS input) was on unprocessed or clean audio; feeding it the gained signal is what changes the result.

**Hybrid recognition on the S24, same input both ways.** The approved family dinner file was fed through Developer tools > Test recording (no sound in the room), once with the sentence model provisioned and once with it hidden:

| Path | Raw finals | Screen entries |
| --- | --- | --- |
| Streaming Zipformer only | 63% | 42% |
| Hybrid: Zipformer partials, SenseVoice sentences | 36% | 37% |

The hybrid produced 31 sentences and 30 translations with no load errors. Remaining faults: SenseVoice int8 drops letters inside English words ("HOPIG", "TDAY", "GOIG TO FNISH"), which the desktop reproduces on the clean file, so it is a model property, not the phone's audio path; and the one overlapping line (Xiaoyu over Mum) merges into Mum's sentence. Dialect vocabulary improved where SenseVoice knows the word ("路上中不中" correct) and still fails on 恁, 木有 and 明儿个.

**SenseVoice 2024-07-17 replaces 2025-09-09.** The 2025 int8 export drops letters inside English words and emits uppercase without punctuation; the 2024-07-17 int8 export, on the same files, writes "Thank you for having me.", "Did you make all of this today?" and "We are hoping to come back in October, maybe on the 15th.", with Chinese punctuation and numbers as digits. With the scorer normalising numbers (15号 = 十五号, fifteenth = 15), error rates were: family clean file 36% → 31%; family through speakers, `speech` 44% → 41%, `echo` 66% → 67%; dinner with Bluetooth, `echo` 28% → 27%, `speech` 49% → 44%. The sentence pack now pins the 2024 model (Hugging Face revision 2365bae, SHA-256 verified against the local file); Silero VAD stays pinned to the sherpa-onnx release copy that was tested. Punctuated input also gives the translator sentence boundaries it lacked.

Chinese stutter ("快快快快坐坐", "制制制制制作") is now collapsed before translation: a run of three or more identical characters becomes one, keeping genuine doubles (妈妈, 看看, 快快). With `--clean` the same rule lowers the four runs to 95%, 97%, 59% and 72%. Earlier, the rejected alternative is recorded here: The duplex fixes are, in order: route translations intended for the wearer to the earbuds, so only translations for others use the phone speaker; then play synthesised speech through the app's own audio output, which gives an exact playback reference for a proper echo canceller (the research report's "hearing while speaking" recommendation) and enables per-destination routing.

SenseVoice (zh/en/ja/ko/yue int8, 2025-09-09) with Silero VAD on the same conversation was not better: English degraded ("OS S OS S", "HE DAY AFTER TOMORROW", "SHEY", "FREQUENTL", "TODAY IS零八啊"), Chinese errors moved rather than fell, there are no partials for live captions, and the VAD found nothing in the -40 dBFS copy. It was faster: finals 0.4 s after speech end against about 1.2 s, RTF 0.013. The streaming Zipformer stays. These clips are classroom-style code-switching, not family conversation; the decision should be revisited on real target recordings, which the bench is ready for.

Endpoint silence on the same 44 s conversation: 0.6 s split a Chinese sentence mid-clause ("这是第一种第第二种叫" / "呃与 ALWAYS…"); 1.0 s merged an English sentence with the Chinese reply after it ("…DAY AFTER TOMORROW是星期三"), which would translate both in one direction; 0.8 s kept both correct. 0.8 s stays.

## Ordered work

### 1. Capture: use what the hardware already does (in progress)

- Shipped: Settings choice of `call` (`VOICE_COMMUNICATION`, now the default), `speech` (`VOICE_RECOGNITION`) and `standard` (`MIC`). The source is logged per second.
- Next: attach and report `NoiseSuppressor`, `AutomaticGainControl` and `AcousticEchoCanceler` per session, as the audio probe already does for echo cancellation.
- Next: record stereo/multi-channel where the device exposes independent channels. The existing channel-independence probe decides this per device, because many phones report stereo while duplicating one microphone. Independent channels enable beamforming and direction cues later.
- Bench comparison: the three sources on the same scripted speech at 20 cm, 1 m and 2 m, measured by recognizer output, not loudness.

### 2. Recognition: spend the unused compute

- Upgrade the runtime from sherpa-onnx 1.13.7 to 1.13.8, which lists Qualcomm QNN support for Zipformer, Paraformer and other models. [1](https://github.com/k2-fsa/sherpa-onnx/blob/master/CHANGELOG.md) The S24's Snapdragon 8 Gen 3 has a Hexagon NPU; moving the encoder there frees CPU and allows a larger model within the same latency.
- Candidates, all on the bench before any replaces the baseline:
  - **Chinese streaming Zipformer CTC, 2025-06-30**: 155 MB int8, RTF 0.14 on the reference machine, with an xlarge 728 MB variant. Chinese only. [2](https://k2-fsa.github.io/sherpa/onnx/pretrained_models/online-ctc/zipformer-ctc-models.html)
  - **Two recognizers in parallel** (a stronger Chinese model and an English model), choosing per segment by confidence. The measured headroom makes this affordable; it also removes the bilingual model's forced choice between scripts.
  - **SenseVoice zh/en/ja/ko/yue int8, 2025-09-09** with VAD-driven simulated streaming, which sherpa supports on Android and with QNN. [3](https://k2-fsa.github.io/sherpa/onnx/sense-voice/pretrained.html) Non-streaming models revise less but cover Cantonese and code-switching.
  - **Streaming Paraformer bilingual** and **Qwen3-ASR 0.6B** remain in the research report's plan, the latter for Henan dialect.
- Android's built-in `createOnDeviceSpeechRecognizer` is not a continuous engine; Google documents `SpeechRecognizer` as unsuitable for continuous use. [4](https://picovoice.ai/blog/android-speech-recognition/) It stays out of the hands-free path.

### 3. Front end: clean the signal before recognition

- sherpa-onnx ships speech enhancement and source separation models; evaluate enhancement (denoising) on the bench only by downstream recognition gain, since cleaner-sounding audio can recognise worse.
- Replace the fixed gain rules with Silero VAD (in sherpa) for speech activity, so gain, endpointing and live captions share one speech/non-speech decision.

### 4. Interpretation: translate on the go without speaking fragments

- Shipped: live on-screen translation of the words still arriving, per language run, offline engine only; mixed English/Chinese phrases split into separately translated entries.
- Spoken output still waits for a pause, because audio cannot be retracted. The next step is meaning-aware commitment (research gate D): speak a clause when its translation stops changing across successive partial translations, measured on replayed recordings.
- Parallel playback: keep captions immediate and let speech drop behind visibly instead of blocking; evaluate shorter or faster renderings only as a visible mode.
- Translation quality: TranslateGemma 4B on the NPU as the specialist challenger to ML Kit, with sentence context.

### 5. Overlap and identity: the real frontier

- One mixed microphone stream cannot give two simultaneous talkers separate transcripts. Language splitting handles quick alternation, not true overlap.
- Shipped experimentally: pinned 3D-Speaker CAMPPlus Chinese-English embeddings per VAD segment and conservative online clustering for stable identity when people alternate. The controlled S24 family replay surfaced three repeating family voices; it did not separate all four or the overlapping turn.
- Later: multi-channel beamforming where channels are independent, then learned separation. Current tiny real-time separation work targets hearable accelerators with 6 ms chunks, with no deployable Chinese/English weights established. [5](https://arxiv.org/abs/2508.03047)

### 6. Other devices

Keep one application with capability levels, as the research report specifies. Per device, the probe records: available sources and effects, independent channel count, NPU backend availability (QNN, or CPU fallback), and measured recognizer RTF. Model choice then follows capability: NPU devices run the larger model; CPU-only devices run the small one; the experience stays the same.

## When the hardware becomes the limit

Software is no longer the limit on a device when: the best available capture source and effects are selected by measurement; recognition runs the largest candidate that meets the latency budget on the fastest available backend; the bench shows remaining errors are acoustic (distance, reverberation, overlap on a single channel); and CPU/NPU utilisation or thermals, not idle headroom, bound model size. At that point, better microphones, arrays or earbuds are the justified next improvement.

## Sources

1. [sherpa-onnx changelog](https://github.com/k2-fsa/sherpa-onnx/blob/master/CHANGELOG.md)
2. [sherpa-onnx streaming Zipformer CTC models](https://k2-fsa.github.io/sherpa/onnx/pretrained_models/online-ctc/zipformer-ctc-models.html)
3. [SenseVoice pretrained models](https://k2-fsa.github.io/sherpa/onnx/sense-voice/pretrained.html)
4. [Picovoice: Android speech recognition in 2026](https://picovoice.ai/blog/android-speech-recognition/)
5. [TF-MLPNet: tiny real-time neural speech separation](https://arxiv.org/abs/2508.03047)
