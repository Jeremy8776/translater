# Fluid interpretation: research and proposed design

13 September 2026. The developer's direction after live testing: conversations are fluid, not slow, and the app must keep up. He reports partial detections, mistranslations and poor timing. This report ties each symptom to measured evidence from today's speaker trials, summarises what current systems do, and proposes an interpreter design built from parts that already run on the S24. It extends the [research report](AMBIENT_INTERPRETER_RESEARCH.md) and [device ceiling](DEVICE_CEILING.md); it does not replace their gates.

## Symptoms and their measured causes

Trials played `family-clean` (16 lines, standard Mandarin and English, no dialect or overlap) from the desktop speaker into the S24 in hands-free mode. The same audio decoded cleanly scores 1% error, so everything below is lost in the room and the pipeline.

| Symptom | Evidence | Cause |
| --- | --- | --- |
| Partial detections | Fixed timing: "Hello!", "I love dumplings.", "我妈包" and two whole Chinese lines missing; 35% error | The phone's own translation is playing when the next person starts. Raw recogniser output contains almost every spoken translation ("Sleep early this evening", "我们早餐后要离开"), so the platform echo canceller removes little and the loudspeaker masks the talker |
| Partial detections | "Thank." and "It is not too cold today" as separate phrases | Silero VAD closes a segment after 0.4 s of silence, so one sentence becomes fragments that are recognised and translated alone |
| Mistranslations | 红烧肉 as "burned meat", "How many did you make?" as 你有多少钱？, "，你们明几点？" as "Do you miss?" | ML Kit is a casual-quality translator, and it receives fragments and echo-damaged text with no conversational context |
| Poor timing | Translation starts 2 to 4 s after a line begins and plays 1 to 4.7 s | Nothing is committed until the VAD segment ends; the whole sentence is translated, then synthesised as one utterance by system TTS, serially |
| Echo loops | "Mother, he said that you can thank you." became an entry | Sentence text arrived 8 s after its audio, past every time window; fixed by judging echo on the audio's own time span (built today) |

Making the harness wait for each translation (the reactive trial) scored 40% error and is not the target: real people do not pause for the phone.

Measured on the phone today: SenseVoice decodes a sentence in 58 to 127 ms and speaker embeddings take 39 to 108 ms. Recognition compute is not the bottleneck; waiting for segment ends and serial playback are.

## What current systems do

- **Apple AirPods Live Translation** runs recognition and translation on the iPhone with AirPods beamforming microphones; reported end-to-end latency is about 1.2 to 1.8 s. [1](https://www.macrumors.com/how-to/ios-26-use-live-translation-with-airpods/) [2](https://electronics.alibaba.com/question/airpods-live-translation-which-models-work-how-to-use-it)
- **Pixel 10 Voice Translate** runs three co-designed on-device models including Gemini Nano, waits for a pause, and masks the original voice while relaying translation. [3](https://www.androidauthority.com/pixel-10-live-translate-3588125/)
- **Samsung Interpreter** runs basic pairs on-device on the S24 NPU with downloaded packs. [4](https://www.livelingo.io/guides/samsung-interpreter-app)
- **Qwen3.5-LiveTranslate-Flash** (cloud) reaches about 2.8 s using semantic unit prediction to handle Chinese/English reordering. [5](https://www.marktechpost.com/2026/05/20/alibaba-qwen-team-introduces-qwen3-5-livetranslate-flash-real-time-multimodal-interpretation-across-60-languages-at-2-8-second-latency/)
- **Timekettle W4** isolates the wearer with a bone-conduction sensor, a hardware answer to "who is speaking". [6](https://www.timekettle.co/blogs/tips-and-tricks/how-timekettle-w4-achieves-98-translation-accuracy-with-bone-conduction-technology)

Research on timing converges on revisable hypotheses with a committed stable prefix:

- **LocalAgreement** (Whisper-Streaming): re-decode a growing window and commit only what consecutive decodes agree on; 3.3 s latency on long-form speech with an offline model. [7](https://arxiv.org/abs/2307.14743)
- **Longest common prefix and anchor tokens** as the append-only emission policy preferred in deployment, since flicker disrupts listeners. [8](https://arxiv.org/abs/2607.13158) [9](https://arxiv.org/pdf/2606.03967)
- **Dynamic Lagging** (September 2026): commit translated tokens by calibrated confidence, beating wait-k on English to Mandarin. [10](https://arxiv.org/html/2609.05799)
- **Hierarchical Policy Optimization**: English to Chinese at 1.5 s by reusing the KV cache across turns. [11](https://arxiv.org/pdf/2604.21045)
- **Self-speculative biased decoding** reuses the previous translation as a draft, so re-translation stays cheap. [12](https://arxiv.org/html/2509.21740)
- **Semantic endpointing** (Next-Turn, Phoenix-VAD) decides a turn ended from content, not a silence timer. [13](https://arxiv.org/pdf/2606.18094) [14](https://arxiv.org/html/2509.20410)

## What can run on the S24 now

| Need | Candidate | Evidence | Open question |
| --- | --- | --- | --- |
| Fast accurate text | SenseVoice 2024 (current) | 58 to 127 ms per sentence on the S24 today | Accuracy on short rolling windows |
| Dialect-capable text | Qwen3-ASR 0.6B int8, FunASR-Nano int8 | Both packaged for Android in sherpa-onnx; 1.13.8 released 10 September 2026 [15](https://k2-fsa.github.io/sherpa/onnx/qwen3-asr/index.html) [16](https://k2-fsa.github.io/sherpa/onnx/funasr-nano/index.html) [17](https://github.com/k2-fsa/sherpa-onnx/releases) | Phone speed; autoregressive decode is slower than SenseVoice |
| Better translation | HY-MT1.5-1.8B | About 1 GB after quantisation, 0.18 s for a 50-token Chinese input on phones, context and terminology prompts; 2-bit 574 MB and 1.25-bit 440 MB variants [18](https://huggingface.co/tencent/HY-MT1.5-1.8B) [19](https://www.marktechpost.com/2026/01/04/tencent-researchers-release-tencent-hy-mt1-5-a-new-translation-models-featuring-1-8b-and-7b-models-designed-for-seamless-on-device-and-cloud-deployment/) | Licence checked 13 September 2026: the Tencent HY Community License states it "does not apply in the European Union, United Kingdom and South Korea". Excluded wherever the app is used in those territories |
| Speech translation in one model | Gemma 4 E2B | ASR and speech translation, 30 s audio limit, 25 tokens per audio second; llama.cpp and LiteRT-LM run it [20](https://ai.google.dev/gemma/docs/capabilities/audio) | No streaming; a comparator, not the core |
| Echo removal with our own reference | WebRTC AEC3 (audio processing module) | Buildable for Android with the NDK [21](https://gitlab.freedesktop.org/pulseaudio/webrtc-audio-processing/); tiny neural post-filters exist (EchoFree, 278K parameters) [22](https://arxiv.org/abs/2508.06271) | Delay alignment between our playback and capture |
| Speech output we control | Android TTS `synthesizeToFile` (current), Kokoro multi-lang int8 via sherpa | We already synthesise to a file before playing, so the exact waveform exists [23](https://k2-fsa.github.io/sherpa/onnx/tts/pretrained_models/kokoro.html) | Kokoro is too slow (desktop RTF 0.64 to 0.92); Matcha and Piper pass, see Neural voices measured, 8 December 2026 |

## Proposed design: a rolling interpreter

The distinctive idea is that the phone knows every sample it speaks and every word it has committed. The design uses both facts instead of treating its own voice and its own earlier guesses as noise.

### 1. Hear through our own voice

Play translations through an `AudioTrack` we feed from the synthesised PCM, and give the same PCM, time-aligned, to WebRTC AEC3 as the far-end reference before recognition. The platform canceller cannot do this well because it sees the device mix after vendor processing; we have the clean source. Keep the span gate and text stripping as the second and third layers. Route the wearer's translations to earbuds when connected, which removes half the echo physically.

Gate: on the fixed-timing `family-clean` trial, raw recogniser output contains no spoken translations, and the line starts lost today ("Hello!", "我妈包") are recovered.

### 2. Rolling recognition with agreement commits

Replace "wait for the VAD segment to end" with a rolling window. Every 400 to 600 ms, re-decode the current utterance (up to about 8 s) with SenseVoice, and commit the longest prefix that two consecutive decodes agree on (LocalAgreement-2). The uncommitted tail stays on screen as a live caption. VAD then only bounds the window; a 0.4 s breath no longer splits a sentence, and committed text starts flowing within about a second of speech. Measured decode cost makes this affordable: two decodes per second at about 100 ms each.

Gate: on replayed recordings, fewer fragment entries, no loss of line starts, and median time from speech onset to first committed words under 1.5 s.

### 3. Clause translation with conversation context

Translate committed text at clause boundaries (punctuation from SenseVoice, or a short stable pause), with the previous two or three exchanges as context and a family glossary (names, kinship terms). Re-translate the growing clause and emit only the stable prefix of the translation, so meaning is not spoken before the verb arrives. Start with ML Kit behind the same interface, then compare HY-MT1.5-1.8B on the same recordings once its licence and Android runtime are confirmed.

Gate: a bilingual meaning check on the scripted lines (names, numbers, negation, questions) beats ML Kit, with translation compute under 300 ms per clause on the phone.

### 4. Speak clause by clause

Speak each translated clause as soon as it is stable instead of whole sentences at the end. A scheduler keeps a small queue per destination, raises speech rate modestly (up to about 1.25x) when a backlog forms, and yields at a clause boundary when a new person starts talking. Everything spoken is also on screen, so nothing is silently dropped.

Gate: translated audio for an ordinary line starts within about 2 s of speech onset, and backlog does not grow over a 10-minute fixed-timing session.

### 5. Score fluid conversation

Score with fixed timing (people do not wait), including lines that overlap the phone's playback. Report recognition error, translation meaning errors, onset-to-caption, onset-to-audio and backlog growth. The reactive harness remains only as a diagnostic. Real recordings from live sessions (Settings > Developer tools > Save audio for replay testing) are the acceptance set; synthetic speaker trials are the regression set.

## Progress, 13 September 2026

Built:

- **Reference echo cancellation.** `PcmPlayer` plays synthesised speech through `AudioTrack` and passes each 10 ms frame to `EchoCanceller`, a JNI bridge to WebRTC AEC3 (freedesktop `webrtc-audio-processing` v2.1, built by `scripts/build-echo-canceller.ps1`). Capture is cancelled before gain and recognition. The raw microphone stays in channel 0 of replay recordings.
- **Rolling recognition.** `RollingRecognizer` re-decodes the utterance every 500 ms with SenseVoice. `RollingCommit` (host-tested) releases agreed words at clause marks with the audio's time span. The VAD silence limit rose from 0.4 to 0.8 s, since commits no longer wait for it. `scripts/rolling-recognition.py` is the desktop reference.
- **Language gate removed.** It dropped any speech in the playing language that overlapped playback, which deleted people who answered while the phone spoke (the developer's report, confirmed below). Text stripping remains as the backstop behind acoustic cancellation.

Measured on `family-clean` with fixed timing through the desktop speaker (error rates; lower is better):

| Configuration | Recogniser output | Screen |
| --- | --- | --- |
| Platform canceller, pause-based sentences | 70% | 35% |
| AEC3 suppressed output, language gate | 42% | 61% |

Desktop replay of the second recording: raw microphone 72%, AEC3 output 41%, rolling clauses on the AEC3 output 31%. The drop from 42% to 61% on screen was the language gate. The AEC3 suppressor still removed "吃不完明天接着吃" while the phone spoke, so recognition now takes the linear canceller output (`GetLinearAecOutput`) instead; that change awaits its trial.

Rolling clauses on the clean file: 1% error; first committed text a median 1.4 s after each line starts, against 2.0 s when waiting for the pause.

Later trials, same script and timing, screen error:

| Configuration | Screen |
| --- | --- |
| Rolling recognition, AEC3 stacked on the platform canceller | 48% |
| Plus reference frames released by AudioTrack/AudioRecord timestamps | 57% |
| Same build, speech input (the app's canceller alone) | 37% |
| Linear AEC3 output | no recognition: the linear frames read as digital silence (-120 dBFS), so it stays off |

Desktop replay confirms the phone's rolling logic matches the reference script (34% against the phone's 37% on the last recording), so remaining losses are acoustic. The second sentence of a two-sentence line was masked because the phone spoke the first clause's translation while the same person kept talking. Playback now waits for the voice detector to report a gap (up to 4 s; `quietGate.ts`), captions do not wait, and speech input is the default microphone setting. The reported ERLE statistic stayed at 0 to 2 dB throughout and is not a usable health signal.

The quiet gate alone changed little (36%). Its timing log showed the real limit: each clause was spoken as its own utterance at normal pace, 4 to 6.6 s each, about 100 s of speech for a 118 s conversation. Queue wait grew from 0 to 25 s, so the phone was talking almost continuously, masking the next speaker and translating things said long before. The output queue now speaks queued translations for the same listener and voice as one utterance, raises the pace from 1.1x towards 1.5x with the backlog (`speechRate`), and the quiet wait is capped at 1.5 s. Nothing is dropped; captions stay immediate.

With the scheduler, queue wait stayed under about 7.5 s instead of growing, but screen error stayed near 39%: the phone still speaks for most of a fixed-timing conversation through its own loudspeaker. Playback now also pauses while the voice detector hears someone (`RoomActivity`, at most 3 s per utterance); that build has not been trialled yet.

Repeated words ("爬山。 山。", "breakfast. breakfast.") came from how rolling recognition remembered what it had committed. A word count broke when decodes re-split tokens, and a text length broke when a later decode inserted a character before committed words ("太好了需要…"). `RollingCommit` now finds the end of committed text by matching its last few characters near their expected position. On the recording that showed the repeat, it no longer occurs and error is unchanged; the clean script still scores 1%.

### Translation candidate: Hy-MT2-1.8B, 13 September 2026

Tencent's Hy-MT2 family (May 2026) is Apache 2.0 on Hugging Face, including 2-bit (601 MB) and 1.25-bit GGUF builds, unlike HY-MT1.5's licence, which excludes the UK and EU. `scripts/translation-bench.py` ran `Hy-MT2-1.8B-Q4_K_M.gguf` (1.13 GB, llama-cpp-python 0.3.35; 0.3.8 cannot load the `hunyuan-dense` architecture) on 4 desktop threads over 94 lines: the phone's recorded ML Kit translations and the `family-clean` script.

| Source | ML Kit on the phone | Hy-MT2 |
| --- | --- | --- |
| 晚上包的红烧肉炖了2个小时。 | The red burned meat in the evening is stewed for 2 hours. | The red pork cooked at night was simmered for 2 hours. |
| 你想喝茶还是喝不汁？ (misrecognised) | Do you want to drink tea or drink? | Do you want tea or juice? |
| 太好需要我们一起去爬山。 (misrecognised) | Too good, we need us to climb together. | It's great that we can go mountain climbing together. |
| 我妈包了一百多个呢。 | My mother has more than 100 packs. (earlier trial) | My mom made over a hundred of them. |
| How many did you make? | 你做了多少钱。 (earlier trial) | 你做了多少个？ |

Hy-MT2 was better on most lines and recovered meaning from some recognition errors. It still made literal errors ("我们今晚根本无法完成它们", "请只提供茶"). Giving the previous two lines as context changed wording without a clear gain and added about 200 ms. Median 248 ms, worst 743 ms per line on the desktop.

The 2-bit builds (601 MB and 440 MB) need Tencent's STQ kernel from llama.cpp PR #19357, still an unmerged draft on 13 September 2026, so the app uses the Q4_K_M file. It runs in the app through llama.cpp b10948 (`scripts/build-translator.ps1`, `LlmTranslatorModule`), with ML Kit as fallback for failed phrases and other language pairs and still used for live captions. On the S24 with 4 threads: model load 2.3 s on first use, then 0.24 to 0.78 s per phrase (the first phrase 1.9 s). Memory use beside the recognisers is not yet measured.

Full phone pipeline, silent (`family-clean` pushed as the test recording, nothing spoken): screen recognition error 4% (one English line lost "It is not too cold"); Hy-MT2 loaded in 1.1 s and translated each clause in 0.25 to 1.03 s, mostly under 0.6 s. Translations kept meaning throughout ("The dumplings were made in the morning, and the braised pork was cooked for two hours.", "你做了多少个？", "Do you want tea or juice?"). Remaining slips are literal wording ("My mom packed over 100.", "我们今晚永远无法完成它们。", "请只提供茶。").

### Dialect recognition candidates, 13 September 2026

The family speaks Henan dialect, where SenseVoice already fails on the synthetic family script (恁, 木有, 明儿个).

| Model | Licence | Dialect evidence | App runtime |
| --- | --- | --- | --- |
| Dolphin-CN-Dialect 0.1B / 0.4B (Dataocean AI with Tsinghua, May 2026) | Apache 2.0 | 22 dialects scored separately; Henan 3.31% CER and 5.74% average for 0.4B, against 18.80% for SenseVoice-S and 10.04% for Qwen3-ASR-1.7B on the same table; streaming and non-streaming variants | PyTorch only; sherpa-onnx's Dolphin CTC recogniser covers the older multilingual models, not these dialect checkpoints |
| Qwen3-ASR-0.6B | Apache 2.0 | Henan listed; 7.08% CER on KeSpeech, 18.24% averaged over 22 dialects (no Henan figure) | sherpa-onnx int8 package, about 966 MB, offline recogniser with VAD, supports hotwords (useful for family names and kinship terms); the app's sherpa-onnx 1.13.7 already includes it |
| SenseVoice-Small (current) | Model licence | 17.85% Sichuan, 12.57% Taiwanese in FunAudioLLM tables | In the app |

Desktop bench, same VAD phrases and scorer (`scripts/replay-recognition.py --qwen3-asr`, 4 threads, stutter collapsed):

| Script | SenseVoice 2024 | Qwen3-ASR-0.6B int8 | Dolphin-CN-Dialect base streaming (PyTorch) |
| --- | --- | --- | --- |
| `dinner-family` (dialect lines, overlap) | 32% | 27%, RTF 0.10 | 50%, RTF 0.05 |
| `family-clean` | 1% | 1%, RTF 0.06 | 28%, RTF 0.03 |

Dolphin-CN-Dialect 0.1B streaming (`scripts/dolphin-bench.py`, same Silero phrases, 4 threads, attention rescoring) is ruled out. It is a Chinese model: English lines come back as upper-case fragments or Chinese syllables ("I am dragon tomorrow morning", "我要 living啊"), so every English line scores 38 to 100%. The language token changes nothing (forcing `zh` and leaving it unset gave identical output). Its standard Mandarin is clean (0% on 11 of 13 family-clean Chinese lines) and it beat both on 坐这儿坐这儿 (12%), but on the other dialect lines it was no better than Qwen3-ASR: 恁来啦 50%, 得劲不得劲 33% (heard 得金), 明儿个就走 67%, and it lost "the developer" (詹阿米). The paper's gains are for the 0.4B model, a 1.78 GB PyTorch file with no export, which is too large beside Hy-MT2.

Qwen3-ASR as the rolling recogniser, 13 September 2026. It returns no timestamps, so `RollingCommit` now spreads its tokens evenly for clause spans and never moves the window; guessed cuts repeated words on the desktop ("这儿，这儿"). Desktop rolling bench (`scripts/rolling-recognition.py --qwen3-asr --realtime 1`, clauses): its words were close to perfect on `dinner-family` (那来啦路上中不中, 得劲不得劲, "the developer", every English line 0 to 20%), but decodes of 0.44 to 0.51 s mean made commits late enough to land in the next speaker's window, scoring 37% against SenseVoice's 23%; at twice the decode time the backlog grew until whole lines shifted. On the S24 (developer candidate pushed to `files/recognition-candidates/qwen3-asr`, silent test recording): decodes took 0.5 to 1.8 s per window, against 52 to 79 ms for SenseVoice, and they grow with the utterance because the window never moves. The screen transcript read correctly, but each entry appeared about one line late (109% by line window), and Hy-MT2 slowed to 0.42 to 1.53 s per clause while sharing the CPU. Memory peaked at 4.22 GB PSS against 2.95 GB with SenseVoice, still climbing through the session. Qwen3-ASR cannot be the live recogniser on this phone. The candidate files were removed from the phone afterwards. What it could still do is correct a finished utterance in the background (for the transcript, not for speech already spoken), or run only when SenseVoice's output looks like dialect; both are untested.

### Everyday cadence and soft speech, 14 September 2026

The developer's live test failed on both languages with everyday cadence and loose articulation: wrong words, missing phrases, sentences chopped or merged, and lag. Nothing was recorded, so the failure was rebuilt on the desktop with `config/test-conversations/family-casual.tsv` (contractions, fillers, 0.2 to 0.4 s turn gaps, two overlaps) and `make-test-conversation.py --casual` (30% faster speech, gaps capped at 0.4 s, and an across-the-table layer: consonants rolled off above 2.5 kHz, 0.12 s room reverb, room noise at `--snr`). A first version measured speech level on samples above 0.01, which after the level drop caught only peaks and buried speech in noise; level now comes from 20 ms frames.

- Silero VAD is the main failure. On the clean casual script it flags 80% of frames. Noise alone barely matters (84% at 5 dB SNR) and neither does muffling or reverb alone, but muffled reverberant speech with room noise collapses it: 74% at 25 dB, 10% at 15 dB, 2% at 5 dB (threshold 0.3 only reaches 36% at 15 dB). The rolling recogniser decodes only while Silero reports speech, so whole turns vanish.
- An adaptive energy detector (noise floor tracked per frame, open 9 dB above it, 0.5 s hold) covers 98% of speech frames at 15 dB and 95% at 10 dB, but stays open through 48% of the non-speech frames at 15 dB (short turn gaps and reverb tails count as non-speech here, so this overstates it).
- SenseVoice itself degrades but stays usable when given correct cuts at 15 dB: most Chinese lines keep their meaning (快进来快进吧, 炖个来小时, 喝好汁), English loses short words ("Mary, no way we're never got to any that", "Just eat fine").
- With 0.2 to 0.4 s turn gaps, a 1.4 s commit delay puts text into the next speaker's scoring window, so part of the chopping in scores is attribution by emission time rather than recognition.
- sherpa-onnx 1.13.7 already contains `OfflineSpeechDenoiser` and `OnlineSpeechDenoiser` (GTCRN, DPDFNet); no denoiser model is on disk yet.

Measured next (`scripts/rolling-recognition.py`, clauses, `--realtime 1`; the stress file is `family-casual --casual --snr=15`):

| Detection | Casual, clean | Casual, muffled room 15 dB | dinner-family | family-clean |
| --- | --- | --- | --- | --- |
| Silero on raw audio, 0.8 s silence, 30 s window (app today) | 28% | 84% | 23%, worst 4.0 s | 1%, worst 4.5 s |
| Silero or energy gate, 8 s window | 17% | 68% | | |
| GTCRN denoised audio fed to recognition | 17% | 81 to 97% | | |
| Silero on a GTCRN-denoised copy, recogniser on the original, 0.8 s silence, 8 s window | 6% | 54% | | |
| Same with 0.3 s silence | 6% | **34%** | 23%, worst 2.5 s | 1%, worst 2.2 s |

- GTCRN (`gtcrn_simple.onnx`, 0.5 MB, streaming 256-sample frames, RTF 0.034 on one desktop thread) lifts Silero from 35% to 84% of speech on the stress file and leaves clean speech unchanged, but SenseVoice reads denoised speech worse (34% at line cuts on the original, 34% with 30 or 50% denoised mixed in, 41% fully denoised). So the denoiser only decides when someone is talking.
- 34% is what SenseVoice scores on the same stress audio with perfect line cuts, so detection is no longer the loss there; recognition of soft, reverberant speech is.
- The energy gate is harmful once detection is good: it holds utterances open through turn gaps, so only the 8 s cap ends them, mid-phrase (95%).
- 0.8 s minimum silence merged speakers separated by everyday 0.2 to 0.4 s turn gaps into one window of mixed voices and languages. Commits no longer wait for pauses, so a 0.3 s pause ends the window without losing words; the held-out scripts did not change score and their worst delay fell.
- Language detection was not at fault: on whole lines SenseVoice never picked a language outside English and Chinese; the Korean output came from windows cut mid-phrase.

On the S24 (silent test recordings, 14 September 2026), scored over the whole conversation in order, because with 0.2 to 0.4 s turn gaps the 0.5 to 1.6 s translation step places nearly every screen entry in the next speaker's line window:

| Build | Casual, muffled room 15 dB | Casual, clean |
| --- | --- | --- |
| Previous detection (Silero on raw audio, 0.8 s, 30 s) | 88%: 4 entries in 47 s | |
| GTCRN-detected, 0.3 s, 8 s (`RollingRecognizer`, model in APK assets) | **40%**, 18 entries | **7%** |

Rolling decodes stayed at 48 to 227 ms; app CPU sat at 55 to 100% of 800% through the conversation with 365 to 521% peaks while Hy-MT2 loads and translates; resident memory 2.7 to 2.8 GB, as before. The remaining stress-file loss is recognition of soft, reverberant speech (34% even with perfect cuts on the desktop) and lateness of entries relative to fast turns.

Direction: stop letting Silero alone decide whether anyone is talking.

### Real session on the S24, 14 September 2026

First recording of real use (`session-1789381673120-speech`, 120 s, GTCRN build): The developer speaking English at normal cadence, an English TV on in the background, translations played from the phone speaker. His English came through mostly right ("European Union gets a lot of that dirty work done", "There is a TV playing in the background"). The failures were Chinese lines that nobody in the room said:

- The phone hearing its own Chinese speech. Streaming captions and SenseVoice both produced Chinese during and after playback (你好没关没关系姐姐, 我爱你, 你睡觉了睡了吗, 大果没有内部). The only Chinese audio in the room was the phone's; it came back so distorted that `EchoRejector` matched only 3 of 11 lines even with playback timing assumed generously. AEC3's echo return loss enhancement statistic read about 0 dB in this session and in every recording since 13 September, including trials where our canceller measurably helped, so that number does not show whether cancellation works.
- English picked up as another language. Of 19 speech segments SenseVoice picked Cantonese once ("Hello" as 系女; forced English gives "Hello") and Japanese once (a noise); the streaming caption for the first said "HELLO". sherpa-onnx 1.13.7 reads SenseVoice's language from a config its SenseVoice recogniser cannot change at runtime (no `SetConfig` override), so re-decoding in the right language would need a second model. `LanguageGuard` instead keeps an off-pair pick only when the streaming captions showed Chinese characters during the window, and drops it otherwise.
- Voiceprints do not separate the phone's voice from the developer's reliably here: his clear stretches score 0.77 to 0.83 against his average, but his speech over the TV only 0.42 to 0.44, level with one echo stretch (0.43); other echo stretches score 0.03 to 0.34.

Replay recordings now mark playback (`playback` events with start, text and end from `OfflineSpeechModule`), so the next real session shows exactly when the phone spoke; an echo filter that keeps people who talk over the phone needs that timing.

### Playback-marked speaker trials and conversation modes, 14 September 2026

Speaker trial with playback marks (`family-casual` through the desktop speakers, phone speaker playback, `session-1789385272233`): rolling recognition committed the echo of long translations in clause-sized pieces (在开车早餐的限制全额签字提出意 while the phone said 这种茶很好。我早上在开车。早餐的限制。), which `EchoRejector`'s whole-utterance comparison cannot match, while genuine same-language speech overlapped playback constantly (饺子早上包的 during Chinese playback). Measuring each committed clause against the text playing at that moment separated the two offline: both real echoes scored 53 to 67% playback coverage and 0% script, no genuine line was flagged. `EchoRejector` now drops a clause that begins during playback or within 300 ms after it and is at least half made of runs from that playback (two or more Chinese characters, or English words of three or more letters, with at least three characters or two words matched). Speech that begins after playback ends is never judged by this rule. Output that was never played (speaker off, test input) is forgotten.

Conversation modes replace Talk/Turns: Face to face splits the screen (the far half rotated for the other person, each half showing only what the other person said, translated) and Focus shows your words large in their language while theirs go to your headphones; a speaker toggle keeps translations off the phone speaker, and with it off headphone-bound speech plays only on connected headphones (`OutputRoutePolicy` `earbuds-private`), never falling back to the speaker.

Open issues from the trials on these builds:

- Accuracy in speaker trials fell: whole-conversation raw error 49% on the playback-marks build, 75% and 78% on the two trials since (same script, same room). Recognition itself is the loss, before the new JS echo rule; `LanguageGuard` dropped only two decodes. Not yet explained; acoustic trials vary between runs, so this needs repeats before a cause is assigned.
  - Desktop replay of the three recordings (`rolling-recognition.py --clauses --silence 0.3 --max-utterance 8`, Silero on a GTCRN-denoised copy, as the app), scored in order against `family-casual`: 54%, 64% and 80%, against the phone's 49%, 75% and 78%. The phone's recognition logic reproduces on the desktop, so the loss is in the recorded audio, not a regression in `RollingRecognizer`.
  - Trial 2 (`session-1789386533956`) is the one that ended early; it lacks the script's last line, which accounts for 2 points (73% without it). A 7.2 s merged English playback (14.8 to 22.0 s) covered "Oh wow, that smells so good…" and the next Chinese line; the desktop could not recover them either. Streaming captions ran through that stretch as one 20 s caption that never ended.
  - Trial 3 (`session-1789387427689`) opened with English that is not in the script ("…has been reduced to 20 bus…", 7.8 s) and its Chinese translation came back as recognised speech: an outside source was audible in the room.
  - Phone speaker level was the same in all three (raw 90th percentile -29 to -30 dBFS during playback); the quiet floor during playback was 5 to 7 dB higher in trials 2 and 3 (raw 20th percentile -45 and -43 against -50 dBFS).
- Spoken output cannot keep up with fast turns: translations waited 10 to 19 s in the queue, five or six were waiting mid-conversation, each took 4 to 10 s to speak, and each also waited up to 1.5 s for a gap that a continuous conversation rarely gives. Louder, longer overlapping playback also masks the people talking.
  - Cause, from the playback marks of the three speaker trials: one serial line served both listeners, and playback languages strictly alternated (English to the headphones, Chinese to the speaker, and so on), so queued translations for the same listener were never adjacent and never merged. The phone played for 53 of 70 s, 37 of 54 s and 51 of 77 s (70 to 76%), one utterance at a time. Pace increases cannot fix alternation.
  - Change, as this design always specified: `OutputQueue` keeps one lane per destination, so headphone and speaker translations play at the same time, each merging and pacing its own backlog. Natively, `OfflineSpeechModule` tracks each utterance separately; the engine queues synthesis and `PlaybackTurns` makes only utterances on the same device take turns (with no headphones both lanes share the speaker in order). Only output the microphones can hear feeds the echo canceller (`OutputRoutePolicy.feedsEchoReference`), so headphone audio no longer interleaves into its single reference. Installed on the S24.
  - First speaker trial on this build (`session-1789406424198`, no headphones on the phone, so both lanes took turns on the phone speaker as designed: 11 playbacks, none overlapping): 82% in order on the phone and 82% on desktop replay of the same recording, so the audio decides it. The script's speech arrived about 9 dB quieter than in the 49% trial (raw 90th percentile outside playback -42 against -33 dBFS; first 10 s -43 against -31), and alignment found speech 6.9 s in against 1.7 s. The desktop playback level or device changed between trials, so this run is not a baseline, and with no headphones connected it cannot show the concurrent lanes either.
  - With 1MORE S22 headphones connected and the desktop speakers restored (`session-1789407202002`, `headphones-1`): whole conversation in order 29% raw, 31% on screen, against 49 to 78% in the earlier speaker trials. 17 translations were spoken (9 to the headphones, 8 to the phone speaker) against 10; queue waits were 0 to 6.2 s for the headphones and 0 to 3.3 s for the speaker, against 10 to 19 s; headphone and speaker playback overlapped for 30 s of the 72 s session, and playback ended at 67 s. The phone speaker played 53% of the session. Repeat (`session-1789407375920`, `headphones-2`): 34% raw, 35% on screen, 16 translations (9 headphones, 7 speaker), queue waits 0 to 5.3 s except one headphone wait of 9.8 s.
  - A mid-trial Bluetooth connection (`session-1789406889165`) ended the conversation: the connection popup paused the activity, and both `SherpaRecognizerModule.onHostPause` and the `AppState` listener in `useConversation` stop capture whenever the app is not active. Listening while another screen is in front would need a microphone foreground service with a visible notification.
- One speaker trial ended with the app on an empty resting screen before the session should have stopped; a repeat with live log capture ran to the end with no crash or process kill, so it is unreproduced. Candidates, to be measured on the casual stress file: energy-or-Silero gating with utterances bounded by clause commits and a maximum window instead of VAD silence, and an online denoiser before both detection and recognition.

### Listen: Chinese to English one way, 14 September 2026

The developer narrowed the focus to perfecting one direction first: Chinese heard in the room, English in the wearer's headphones and on screen, with nothing played from the phone speaker (two-way remains a product requirement). This removes the phone's own voice from the room, so echo, playback masking and per-decode language picks (Cantonese and Japanese on real audio) stop mattering.

Test set: `config/test-conversations/family-zh.tsv`, 18 lines by five voices (one Shaanxi-accented voice for dialect words), names, kinship terms, dates and times, three overlaps, with a reference English translation per line. Scored in conversation order on the desktop (`rolling-recognition.py --clauses --realtime 1`, Silero on a GTCRN-denoised copy):

| Change | Clean | Across the table, 15 dB |
| --- | --- | --- |
| App settings (auto language, 0.3 s pause, 8 s window) | 9% | 44% |
| SenseVoice fixed to Chinese | 9% | 44% |
| SenseVoice 2025-09-09 | 9% | 45% |
| Agreement over 3 decodes, or a 12 s window | 9% | 44% |
| Pause ending an utterance 0.4 / 0.5 / **0.7** / 1.0 s | 8 / 7 / **7** / 6% | 40 / 38 / **36** / 44% |
| Dolphin-CN-Dialect on Silero phrases | | 65% |
| SenseVoice on perfect line cuts (ceiling) | | 35% |

At 0.7 s the rolling recogniser is within a point of SenseVoice's own ceiling on this audio; what remains is hearing soft, reverberant speech, worst on the dialect voice (恁都饿了吧 as 那都过里吧, 得劲不得劲 as 得接不得接) and short replies.

Translation (`translation-bench.py --script family-zh`, Hy-MT2 Q4 on the reference Chinese): without context most lines were right but pronouns and tense slipped ("那天我正好休息，我去接吧" as "That day I was off work, so I went to pick him up") and dialect was read as Mandarin (得劲不得劲 as "is it effective", 中中中 as "Mmhm"). The previous two lines as context fixed pronouns and tense; a short Henan glossary in the prompt fixed the dialect words ("Is it tasty or not?", "Okay"). With both, 17 of 18 lines kept their meaning, median 539 ms on 8 desktop threads.

Built: a Listen mode (first in the mode switch) where SenseVoice loads with language `zh` and a 0.7 s pause (`RollingRecognizer.LISTEN_SILENCE`), phrases are not split by script (so "the developer 喝啥" stays one line), direction is fixed, every translation goes to headphones only (`earbuds-private`), and the screen shows English large with the Chinese as heard beneath. Translation requests now carry the previous two lines in the same language in every mode, and `TranslationPrompt` adds the glossary for Chinese to English. Stutter collapsing (three identical characters to one, added for the streaming caption model) no longer touches sentence-model text, where it deleted 来来来 and 中中中.

Silent on-phone test of Listen (family-zh pushed as test input, `session-1789408760393-file`): recognition 8% in order (desktop 7%), 32 entries for 18 lines because commits are clause by clause, 来来来 and 中中中 kept ("Okay, okay, okay."). Two translation faults: the model translated its context ("中午吃的撒" as "The dumplings are about to be cooked. You must be hungry now."), and each clause took 1.6 to 2.8 s against 0.4 to 1.5 s before, because the full glossary and context made every prompt about 117 tokens.

Prompt variants on that session's 32 clauses, desktop, 4 threads, greedy decoding with repetition penalty 1.05 as on the phone:

| Prompt | Mean prompt | Mean time | Notes |
| --- | --- | --- | --- |
| Full glossary, plain context (as built) | 117 tokens | 582 ms | "中午吃的撒" as "The dumplings eaten at noon.": context leaks in |
| **Matched glossary entries, context labelled 前文（仅供参考，不要翻译）** | **43** | **395 ms** | no leak; "Where did she get in?", "She is studying medicine", "OK, OK, OK" |
| Previous lines as earlier chat turns (sampled run) | 78 | 794 ms | pronouns mixed ("should I drink") |
| Matched glossary entries, no context | 22 | 342 ms | "Where did you get in?", "Zhong zhong zhong" |

`TranslationPrompt` now uses the second: only dialect words present in the line or its context are explained, and context is marked reference only.

On the phone with that prompt (`session-1789409418497-file`, silent test input): translation median 927 ms per clause (489 to 1557 ms) against about 2.2 s, recognition still 8%, and no context leak ("中午吃的撒", itself misheard for 啥, as "Sand is eaten at noon"). A new leak: the glossary was translated. "中中中，" became "Okay, okay, okay; what = what; white = don't." because 啥 and 白 (from 白酒) in the context added their entries, and the model rendered the list.

Replacing the glossary with a rewrite of unambiguous dialect words in the translator's input (恁→你们, 得劲→好吃, 木有→没有, 明儿个/后儿个/夜儿个/今儿个→明天/后天/昨天/今天, and 中 standing alone as 行: 中, 中中中, 中不中, never 中午), context still reference only. Desktop, greedy, 4 threads:

| Input | Installed prompt (matched glossary) | Rewrite |
| --- | --- | --- |
| Phone session's 32 clauses | 43 tokens, 388 ms | 38 tokens, 295 ms |
| family-zh reference lines | 64 tokens, 607 ms | 51 tokens, 492 ms |

Meanings matched or improved ("恁都饿了吧" as "Are you all hungry?", "中中中，那就喝茶" as "Okay, then let's have tea") and no glossary text can reach the output. 得劲→好 gave a vague "How's that?", so 得劲 is rewritten as 好吃, right at meals and wrong where it means comfortable. `TranslationPrompt.plain` implements it; the screen keeps the words as heard.

On the phone with the rewrite (`session-1789409772129-file`): no glossary leak ("中中中，" as "Okay, okay, okay."), median 892 ms, but the garbled clause "中午吃的撒。" still rendered its context ("It's time to eat lunch. Alright, you must be hungry now."). Every leak was far longer than its source, so `TranslationPrompt.suspicious` flags an English translation with more than 1.5 words per Chinese character plus two, and `LlmTranslatorModule` translates that clause again without context. Next run (`session-1789410090527-file`): one clause retried ("The food eaten at noon."), no leaks in 32 entries, recognition 8%, translation median 929 ms (539 to 2085 ms, the maximum being the retry).

Focus mode was removed at the developer's direction (14 September 2026): Listen replaces it. The modes are Listen, Face to face and Type.

Across the table on the phone (`family-zh-casual`, silent test input): the first run stopped 20 s in because the phone was tapped mid-session; switching mode unmounted the conversation, ending it and discarding its transcript, which also explains the earlier "empty resting screen". Mode and language controls are now locked while a conversation starts or listens. Rerun (`session-1789410616723-file`, 27 touches during the session, all ignored): full length, recognition 43% in order against 36% on the desktop, translation median 1037 ms. The length guard missed a leak: "那天我这好就不题，我就接吧。" (12 characters) as "On the afternoon of the 18th at around 3 PM, Gao Hong Station." (11 words), a copy of the two translations before it. Every leak seen so far repeats earlier translations, which only the session knows, so the guard moved there: `repeatsEarlier` flags a translation containing at least 60% of the words of one of the previous two translations (three words or more), and `ConversationSession` retranslates that clause without context. The native length guard was removed. Rerun (`session-1789410937436-file`): 28 translator calls for 27 entries, one retry, the leaked clause now rendered as itself ("That day, I won't mention my good state; I'll just continue."), no leaks, translation median 869 ms (480 to 2040), recognition 43%.

### Listen: recognisers, gain, live rooms and speech delay, 14 September 2026

Perfect line cuts on family-zh (desktop, 4 threads; RTF is decode time over audio time):

| Recogniser | Clean | Across the table | RTF | Size |
| --- | --- | --- | --- | --- |
| SenseVoice int8 2024-07-17 (app) | 6% | 35% | 0.02 | 228 MB |
| Paraformer-zh int8 2025-10-07 | 7% | 42% | 0.02 | 238 MB |
| FireRedASR2 CTC int8 | 4% | 35% | 0.17 | 776 MB |
| **FireRedASR2 AED int8** | **1%** | **23%** | 0.28 | 1.23 GB |
| FunASR-Nano int8 | 3% | 37% | 0.15 | about 1 GB |

FireRedASR2 AED recognised the dialect voice (恁都饿了吧, 那天我正好休息我去接吧) where SenseVoice failed; its phone speed and memory beside Hy-MT2 are unmeasured.

The phone scored 43% on the across-the-table file against 36% for the desktop reference. A slower decoder does not explain it (36% with decode time charged at 3 and 5 times). Replaying the phone's own recording: raw channel 38%, processed channel 41%. InputGain was the cause: recognising gained audio scored 42% against 35-36% ungained on the desktop, while SenseVoice barely cared about level (37% at -10 dB, 38% at -20 dB). Detection is better with gain (38% against 40% at -20 dB when only detection changed). SenseVoice now decodes the audio before gain and detection hears the gained copy; the phone then scored 38%.

Live room, Listen, family-zh through the desktop speakers, 1MORE S22 headphones on the phone: first run 20% in order, but the first line was lost because InputGain rose 15% a frame from +0 dB and took about 3 s to reach +23 dB, so detection never heard it. The first speech frame now sets the gain directly. Second run: first line kept, 32% in order (live runs vary), committed text finished a median 0.3 s after each line (90th percentile 2.3 s), screen entries 1.6 s (3.4 s), translation queue wait plus model a median 1.2 s (2.8 s).

`scripts/score-latency.py` aligns committed text to the whole script and reports when each line's last matched unit arrived after the line was spoken (absolute values run about 0.7 s early because synthesised lines end in silence). With it, the pause ending an utterance in Listen is 0.5 s rather than 0.7 s: 0.7 s gained 2 points but finished slow lines 0.3 s later and merged speakers into one entry in the live room.

Speech in headphones fell 5 to 11 s behind (The developer: "massive delay between whats being said and the tts"). Each spoken translation waited up to 1.5 s for a gap in the room, was ducked for nearly its whole length, and held the queue after its audio ended: a 1.5 s line took 4.9 s between playback marks, and longer lines 1.8 to 2.0 s more than their audio, because PcmPlayer waited for the Bluetooth head position to reach the last frame with a 3 s limit. Listen no longer waits for a gap, headphones are never ducked, and the drain waits only for the unplayed audio plus 250 ms.

Third live run with those changes (`session-1789413573982-speech`): 11% in order, 12% on screen, entries finished a median 3.6 s after each line. Speech was still late: the drain log read "head 0 of 99232" for every utterance, so on the 1MORE S22 over Bluetooth the head position never moves, every utterance still waited the 3 s limit, and each held the speech queue for its audio plus 3 s (4.1 s of audio over 7.0 s), leaving the next translation waiting 4 to 7 s. The drain now judges remaining audio by the clock: audio length minus the time since play(), plus 250 ms.

Fourth live run (`session-1789413793657-speech`): drains of 262 to 383 ms, queue waits 0 to 3.05 s (against 4 to 11 s), 21 translations spoken against 10, playback marks matching audio length, recognition 16% in order, screen entries finished a median 1.6 s after each line (90th percentile 3.0 s).

FireRedASR2 AED on the S24 as the rolling recogniser (developer candidate in `recognition-candidates/fire-red-asr2`, silent across-the-table input, `session-1789414070093-file`): 21% in order against 38% for SenseVoice on the same input, including 那天我正好休息我去接吧 and 奶奶我们中午就吃了点面条早就饿了 exactly. Decodes took a median 1353 ms (90th percentile 1945 ms, maximum 2783 ms) for a median 2.2 s window, against 48 to 227 ms for SenseVoice, so screen entries finished a median 5.5 s after each line (90th percentile 6.2 s, worst 9.3 s). App memory peaked at 4.06 GB PSS against about 2.9 GB with SenseVoice. Desktop rolling bench at real-time cost: 3% clean, 27% across the table. As a rolling recogniser it is too slow for fluid conversation on this phone; a single decode per finished utterance is the next thing measured.

Decoding once per utterance (`rolling-recognition.py --finish-only`), desktop with decode time charged at the phone's measured speed (2.4 times for FireRed, 2 times for SenseVoice), 0.5 s pause, 8 s window; latency is when a line's last unit was committed after the line was spoken, running about 0.7 s early:

| Recogniser and mode | Clean | Across the table | Line finished, median / 90th percentile |
| --- | --- | --- | --- |
| FireRedASR2 AED, rolling | 2% | 24% | 3.1 / 5.5 s |
| FireRedASR2 AED, once per utterance | 2% | 24% | 2.2 / 3.8 s |
| SenseVoice, rolling | 7% | 38% | 0.1 / 0.4 s |
| SenseVoice, once per utterance | 7% | 35% | 0.1 / 0.4 s, worst 3.2 s |

Rolling agreement buys a slow recogniser nothing and builds a backlog, so candidates (FireRed, Qwen3) now decode once per utterance on the phone; SenseVoice keeps rolling for its short worst case.

On the S24, FireRed once per utterance (`session-1789414704061-file`, silent across-the-table input), against SenseVoice rolling on the same input (`session-1789412685532-file`):

| | SenseVoice rolling | FireRedASR2 AED once per utterance |
| --- | --- | --- |
| In order | 38% | 21% |
| Committed text finished, median / 90th percentile / worst | 0.4 / 0.6 / 2.8 s | 1.4 / 2.0 / 5.2 s |
| Screen entry finished, median / 90th percentile / worst | 1.3 / 3.3 / 5.0 s | 2.8 / 4.5 / 7.5 s |
| Decode | 48 to 227 ms | median 1271 ms, maximum 2050 ms for up to 5.8 s of audio |
| Peak app memory | about 2.9 GB | 3.86 GB |

FireRed makes 45% fewer recognition errors for about 1 to 1.5 s more delay per line; the choice is the developer's.

The developer chose FireRed. It ships as the Chinese listening pack (`config/listen-model.json`, pinned to one Hugging Face commit with sizes and SHA-256, installed from Settings into `recognition-models/`), used by Listen when present; Face to face keeps SenseVoice. First live room trial with the pack (`session-1789415192479-speech`): the log confirmed the listening pack, but decoding once per utterance with an 8 s window waited for pauses that a busy table does not give, so entries merged two or three speakers ("…得劲不得劲对了你舅舅说下个礼拜三要来洛阳") and finished a median 6.4 s late (90th percentile 11.0 s); 26% in order with three lines missing, decodes a median 1.8 s, peak memory 4.04 GB, and one entry was a bare "<sil>" token (now removed in `cleanRecognized`).

Two fixes were measured on the desktop at the phone's decode speed, including a replay of that room recording:

- SenseVoice segmenting and FireRed re-decoding each committed clause's span (`rolling-recognition.py --refine-fire-red`) was worse: clean 10% against 7%, across the table 43% against 38%, room 21% against 22%, plus 1.3 to 2.2 s. SenseVoice timestamps cut clauses mid-syllable, so FireRed repeated edge words ("高铁 / 高铁东站").
- Bounding the utterance instead:

| FireRed once per utterance | Room recording | Across the table |
| --- | --- | --- |
| 0.5 s pause, 8 s window | 15%, 3.0 / 7.0 s | 24%, 2.2 / 3.8 s |
| **0.5 s pause, 4 s window** | **15%, 0.6 / 2.2 s** | **26%, 2.0 / 2.9 s** |
| 0.3 s pause, 4 s window | 16%, 0.3 / 1.9 s | 32%, 1.5 / 2.8 s |
| 0.5 s pause, 6 s window | 19%, 1.6 / 5.4 s | 24%, 2.0 / 3.7 s |

(accuracy in order; line finished median / 90th percentile.) SenseVoice rolling on the room recording scored 22%. FireRed now cuts at 4 s when nobody pauses; SenseVoice keeps 8 s.

Live room with the 4 s window (`session-1789416068927-speech`): 23% in order (19% on screen), committed text finished a median 1.6 s after each line (90th percentile 3.2 s) against 3.5 s (8.7 s) with the 8 s window, screen entries 3.5 s (7.0 s) against 6.4 s (11.0 s); decodes a median 1381 ms, speech queue waits a median 1371 ms, peak memory 3.85 GB. Dialect and names came through ("嫩都饿了吧中午吃的啥" as "Are you all hungry? What did you eat for lunch?", and the visitor's name in capitals). SenseVoice's live entries were 1.6 s (3.0 s), so FireRed still costs about 2 s on screen; translation and the speech queue are now the larger share of it.

### Male and female voices, 14 September 2026

The developer asked for translations to be spoken in a male or female voice matching the speaker. Voice gender was judged from pitch on the first 1.5 s of each scripted line (the app would judge a clause early). A `voices-zh` set adds 14 labelled Chinese voices (6 male including a child's voice, 8 female including the Liaoning and Shaanxi dialect voices).

| Estimator | voices-zh | voices-zh across the table | family-zh | Room recording |
| --- | --- | --- | --- | --- |
| Autocorrelation, 165 Hz | 12 of 14 right | 11 of 14 | 14 of 18 | 13 of 18 (octave errors: 74 Hz for a woman, 314 Hz for a man) |
| YIN, 165 Hz | 11 right, 2 wrong, 1 undecided | 7 right, 1 wrong, 6 undecided | 14 right, 4 wrong | 6 right, 1 wrong, 11 undecided |

Adult men read 106 to 163 Hz and women 208 to 340 Hz. Nearly every error is Yunxi, a young male voice at 168 to 246 Hz, or Yunxia, a child's voice at 246 to 400 Hz: pitch cannot separate those from women. YIN abstains rather than pick a harmonic, which suits pooling a speaker's clauses: an abstention can fall back to their earlier clauses, a wrong verdict gives them the wrong voice. `PitchGender` implements it.

The S24's speech engine is Google's (`com.google.android.tts`, the only engine). Installed offline voices: US English `iob`, `iog`, `iol`, `iom`, `sfg`, `tpc`, `tpd`, `tpf` and `msm00013`; British English `gba`, `gbb`, `gbc`, `gbd`, `gbg`, `rjs`; Mandarin `ccc`, `ccd`, `cce`, `ssa`. Android reports no gender for them, and the app took the first match by name (`en-US-language`). Their genders are measured rather than assumed: a developer-only probe (`files/voice-probe.txt`) renders one sentence per voice to a file without playing it. Median pitch (YIN, autocorrelation agreeing within 15 Hz):

| Locale | Male | Female |
| --- | --- | --- |
| US English | `iol` 139 Hz, `iom` 142, `tpd` 136, `tpc` 152 | `iog` 246 (also `en-US-language` and `msm00013`, the voice the app has always used), `sfg` 222, `tpf` 216, `iob` 206 |
| British English | `gbd` 108, `rjs` 132, `gbb` 154 | `gba` 219 (also `en-GB-language`), `gbc` 200, `gbg` 232 |
| Mandarin | `ccd` 158, `cce` 165 | `ccc` 225, `ssa` 271 |

Every translation has so far been spoken in a female voice.

Built: `RollingRecognizer` estimates each committed clause's pitch with `PitchGender` (YIN at 8 kHz) and sends it with the text; `genderFromPitch` in the session turns it into `voiceGender` when at least 12 frames were voiced; the speech job carries it, queued lines merge only within one voice gender, and `VoiceGenderPolicy` picks `en-us-x-iol` for men and `en-us-x-iog` for women (then the other measured voices of that gender), keeping the default when the gender is unknown or no such voice is installed.

Silent phone test with FireRed (`session-1789417558708-file`, family-zh): recognition 4% in order. Every clause from the three female voices was judged female; Yunjian's clauses were judged male four times and undecided once ("他们几号到"); all four of Yunxi's clauses were judged female, as his 168 to 246 Hz pitch predicted; one two-character clause ("好吃") was undecided.

Listen now speaks during test-recording runs, since its speech only ever goes to headphones. Next silent run (`session-1789417833456-file`, no headphones connected, so nothing played): recognition 4%, and the phone log confirmed the choice per utterance: 17 for `en-us-x-iog-local` (female), 4 for `en-us-x-iol-local` (male), 2 for the default `en-US-language` (undecided).

### Listen, English to Chinese, 14 September 2026

The developer's approach: perfect each one-way channel, then two-way. `config/test-conversations/family-en.tsv`: 16 lines by four US and British voices (casual phrasing, a Chinese name, kinship terms, dates), with reference Chinese.

Perfect line cuts: SenseVoice fixed to English 3% clean, 35% across the table; SenseVoice auto 2% and 39%; FireRedASR2 3% and 67%, drifting into invented Chinese on soft English ("WHAT TIME ARE YOU LIVING蜘蛛侠很忙"). FireRed is now loaded only when listening for Chinese.

Rolling SenseVoice-English at phone speed (in order; line finished median / 90th percentile): 0.3 s pause 4% clean, 35% across the table (0.2 / 0.5 s); 0.5 s 3%, 32% (0.5 / 0.7 s); 0.7 s 3%, 36% (0.5 / 1.6 s, one line lost). The 0.5 s Listen pause suits both directions.

Hy-MT2 English to Chinese, greedy: with the previous two lines as reference-only context it kept numbers and dates ("这里肯定有一百个", "十五号" where no context gave "第十五天") at 844 ms mean against 710 ms; both lost food context in "We're never going to finish all of this tonight" ("完成所有事情") and wrote Xiaoyu as 小宇. `repeatsEarlier` now compares Chinese by character pairs, since a whole Chinese sentence was one word and the leak guard could never fire for this direction.

On the S24 (silent test input, languages swapped with `acoustic-trial.ps1 -Swap`, SenseVoice-English): clean `family-en` 5% in order, screen entries finished a median 1.1 s after each line (90th percentile 1.7 s); across the table 38% (desktop 32%), 1.3 s (1.9 s). Chinese voices were chosen by gender: `cmn-cn-x-ccd` for men and `cmn-cn-x-ssa` for women, and on the clean run about 2 of 30 decided clauses got the wrong one. Clause commits at every comma split lines into separate entries and utterances ("Okay," / "everyone," / "let's eat before it gets cold."), as Chinese did with "奶奶，" and "妈，".

Holding every piece for a join window (`stitchMs`) had made 30 of 31 turns slower, so only short pieces (three words or characters at most) wait now (`shortStitchMs`). With an 0.8 s window English went from 33 to 31 entries ("No way, That's brilliant.", "Okay, everyone,") with latency unchanged, but most fragments stayed alone. Time from a short piece to the next commit on the S24: pieces ending in a comma ("Wow,", "Seriously, though,", "No way,", "Honestly,", "Okay,", "everyone,") were continued after 0.5 to 1.6 s; short complete sentences ("Good idea.", "Which university?", "Henan University.", "after breakfast.") were followed after 1.4 to 4.2 s, usually by another speaker. Only short pieces ending in a comma now wait, for up to 1.7 s. FireRed writes no punctuation, so its pieces are never held.

With that rule (`session-1789420940170-file`, clean `family-en`): 30 entries, recognition 5%; "Wow, it smells amazing in here.", "Seriously, though, how many did she make?" (说真的，她做了多少个呢？), "No way, That's brilliant." and "Honestly, I could eat another 10 of these." (说实话，我还能再吃10个。) each became one entry; screen entries finished a median 1.3 s after each line (90th percentile 1.8 s) against 1.1 s (1.6 s). "Okay," joined "everyone," but the joined piece was released instead of waiting for "let's eat before it gets cold."; a joined piece that still ends mid-clause now keeps waiting.

Open: Yunxi-like young male voices and children read as female by pitch; judging a speaker's gender across all their clauses through the voiceprint tracker would keep one person's voice consistent but would not fix a high-pitched man.

### Abstention was giving men a woman's voice, 16 September 2026

The developer reported that male and female voices were wrong, and separately that his chosen voices were not
used. They are one fault. `scripts/pitch-bench.py` scores the shipped `PitchGender` on the 14 labelled
voices, clean and through `across_the_table`, with non-speech controls; it reproduced the table above
exactly (11 right, 2 wrong, 1 undecided clean).

| PitchGender | voices-zh clean | Across the table |
| --- | --- | --- |
| YIN, first dip under 0.15 only | 11 right, 2 wrong, 1 undecided | 8 right, 2 wrong, 4 undecided |
| YIN with the paper's step 4, bounded | 12 right, 2 wrong, 0 undecided | 12 right, 2 wrong, 0 undecided |

Every failure was a man. Across the table the six male voices scored 0 right, 2 wrong and 4 undecided
while all eight female voices were right, and the men's voiced-frame counts were 4, 7, 7 and 10 against
the 12 needed. The room noise `across_the_table` adds is loudest low down, exactly where a man's
fundamental sits, so YIN's cumulative mean normalised difference never dipped under its 0.15 threshold
and those frames were discarded. An undecided clause keeps the phone's default voice, which is
`en-US-language` (`iog`, 246 Hz, a woman's), so men were being given a woman's voice by abstention alone.

Step 4 of the paper (de Cheveigne and Kawahara) takes the global minimum when nothing passes the
threshold. Unconditionally that judged white noise as a 122 Hz man, so it is bounded by how aperiodic the
frame is: the labelled voices across a table read 0.13 to 0.56, worst of them the men, while white noise
and room rumble read 0.86 and 0.88, and a 50 Hz hum is refused outright. `APERIODIC_MAX` sits at 0.7, in
that gap. The two remaining errors are Yunxi and Yunxia, the pair pitch cannot separate. A sustained music
chord is still judged (0.42 aperiodicity, genuinely periodic); keeping music out belongs to the voice
detector, not to pitch.

The second half of the fault: `useConversation` looked the chosen voice up by the speaker's gender, so a
clause with no verdict passed no choice to native at all and fell through to the default voice. Settings
were therefore ignored exactly as often as the pitch abstained, which in a live room was 11 of 18 clauses.
`chosenVoiceFor` now falls back to the women's choice when there is no verdict: the same voice the app
would have used anyway, but the one that was actually picked.

`PitchGenderTest` existed but was never in the host runner, so none of this was caught; it runs now.

### Listen in a live room, both directions, 15 September 2026

Clean files played through the desktop speakers into the S24, everyday echo cancellation, no headphones connected so nothing was spoken aloud.

English to Chinese (`session-1789465790211-speech`, `family-en`, SenseVoice-English, short-piece joining): recognition 10% in order, screen entries finished a median 0.9 s after each line (90th percentile 1.4 s, worst 2.1 s), no line lost. Joining held live: "Seriously, though," and "how many did you make." became one entry (说真的，你做了多少个呢？). No entry mixed speakers; the per-window screen score (109%) only reflects entries landing one window late. Misheard: "Xiaoyu" as "It's down", "auntie" as "Any"; "finish all of this tonight" still translated as work (完成所有工作).

Chinese to English (`session-1789465974985-speech`, `family-zh`, FireRedASR2): recognition 22% in order for finals, 21% for entries, against 23% in the last live run; entries finished a median 2.4 s after each line (90th percentile 4.3 s, worst 7.6 s), 2 lines lost, against about 1.6 s before. Most of the extra delay is one translation of 5.4 s (usual 0.9 to 1.7 s) that the next line queued behind; the log does not say whether the leak retry fired or the recogniser competed for CPU, so retries should be logged. The joining rule cannot be the cause, since FireRed pieces carry no commas. Misheard: "对了，你舅舅说下个礼拜三要来洛阳" as "锻炼正常", "几号到" as "警告道", and "奶奶" attached to the end of the previous speaker's line.

Open for Listen: the phone scores 43% on the across-the-table file against 36% for the desktop reference with the same settings (CPU contention with Hy-MT2 is a candidate, unmeasured); misheard names ("jerry美" for the developer, "It's down" for Xiaoyu); occasional slow translations stalling the Chinese queue; and a test with real people in a real room.

### Detection decides hard audio, 16 September 2026

Scored in conversation order on the desktop at the phone's decode speed (`rolling-recognition.py --realtime 1`,
`score-latency.py`), Silero on a GTCRN copy denoised frame by frame as the phone does, 0.5 s pause, 4 s window.
FireRed decodes each utterance once (`--finish-only`), as the phone does; English rolls with SenseVoice.

| Setting | Across the table, 15 dB | Clean Chinese | English |
| --- | --- | --- | --- |
| Detection on the plain channel (what earlier benches did) | 38% | | |
| Detection on the denoised copy (what the phone does) | 26%, median 0.7 s | 3%, 0.3 s | 3%, -0.2 s |
| Recogniser fed the denoised audio too | 40%, 3 lines lost | | |
| Silero **or** a level gate (hybrid), 0.5 s | **22%**, 0.7 s | **2%**, 0.7 s | 7% |
| Hybrid, 0.7 s | 24%, 90th 2.6 s | | |
| Silero only, 0.3 s | 32% | | |
| Silero only, 0.7 s | 25%, 90th 2.8 s | | |

- **Detection, not the model, is most of the hard-audio loss**: the same FireRed decode goes 38% to 26% purely by
  detecting on the denoised copy, and to 22% by opening an utterance when either Silero or a level gate hears speech.
- **Denoised audio is worse to recognise**, now confirmed for FireRed (40%, three lines lost) as it was for SenseVoice.
  GTCRN stays detection-only.
- **On the bench the gate helped only where an utterance is decoded once.** Rolling English went 3% to 7% with it,
  because a re-decoding recogniser recovers a late onset while a decode-once recogniser cannot. It was built,
  A/B tested on the phone, and removed: see below.
- The earlier note that the energy gate is harmful was measured with SenseVoice rolling and an 8 s window; it holds
  there and not here.

On the phone the gate lost, so it was removed. Silent digital input, `family-zh-casual`, same build except the
gate (`score-latency.py`, in order): gate off 22% with entries at a 90th percentile of 1.7 s and nothing lost; gate on
the detection copy 24%, 3.2 s, one line lost; gate on the recogniser's own pre-gain signal as the bench does 23%,
2.9 s; a repeat of that 23%, 3.1 s. Recognition differences are inside run-to-run noise, the added delay is not: the
gate holds an utterance open through turn gaps, which the 8 s-window note above already recorded. Two lessons kept:
a desktop win on synthetic audio is not a phone win, and a level gate cannot sit downstream of InputGain, which moves
the signal 20 to 30 dB.

Sources: [Silero VAD](https://github.com/snakers4/silero-vad); GTCRN, [Rong et al.](https://arxiv.org/abs/2306.10231);
[FireRedASR2S technical report](https://huggingface.co/papers/2603.10420) (3.05% CER on Mandarin benchmarks, 11.67%
across 19 dialect and accent sets, so dialect and room audio, not the model, are the limit here);
[FireRedASR2-AED model card](https://huggingface.co/FireRedTeam/FireRedASR2-AED);
LocalAgreement commits, [Macháček et al. 2023](https://arxiv.org/abs/2307.14743);
combining recognisers, [ROVER, Fiscus 1997](https://ieeexplore.ieee.org/document/659110/) (up to about 5% relative over
the best single system), which is the obvious route if a second opinion on silent decodes is ever needed.

### How much room noise Listen survives, 16 September 2026

Desktop speakers into the S24, `family-zh`, current build. The signal-to-noise ratio is read from the app's own
level line (`input` against `noise`) rather than assumed, and playback volume is the only thing changed.

| SNR at the microphone | Recognition, in order | Entries behind speech |
| --- | --- | --- |
| 12 to 17 dB | 8% | median 0.5 s finals |
| 10 to 14 dB | 10% and 11% over two runs | median 1.6 to 2.0 s |
| 7 to 11 dB | 19% | median 1.4 s finals |
| about 5 dB (`family-zh-casual`, noise already mixed in) | 75%, 10 of 18 lines produced nothing | 6.2 s |
| about 2 dB | nothing recognised at all | |

- **Listen is reliable above about 12 dB at the microphone and collapses below about 7 dB.** That is the operating
  envelope to design around, not a property of any one model: the same audio digitally, without the room, scores 22%
  where the room gives 75%.
- **The earlier live room run at 22% (15 September) was a bad run**, not a regression: two repeats of the same build
  and script today gave 10% and 11% with nothing lost. Acoustic trials vary, so a single run decides nothing.
- Short tail windows still decode as silence (4 in a clean run, 13 in the 5 dB run), but with enough signal they cost
  nothing: no line was lost in either 10% run.
- What this points at, in order: get the microphone closer to the speaker (a phone on the table beats a phone in a
  pocket), then a multi-microphone front end, since at 5 dB the single channel simply does not carry the words. GTCRN
  denoising is already ruled out for recognition itself, twice.

### What sets translation time, 16 September 2026

Each translation now logs its output length as well as its duration, because one 14-character line took 10.7 s
where its neighbours took about 1.1 s and nothing else was logged during it. With that in place, on the S24 a
12-character Chinese line produces 50 to 70 characters of English in about 1.5 s, so generation runs at roughly
40 characters a second and duration tracks output length. Hy-MT2 is decoded greedily on 4 threads.

Threads, on `family-zh-casual` through silent digital input, same build otherwise (median of 19 calls, and screen
entries in order):

| llama.cpp threads | Model per call | Entry finished after the line | Recognition |
| --- | --- | --- | --- |
| 3 | 1.48 s | median 2.8 s, 90th 4.0 s | 22% |
| **4 (kept)** | 1.42 s | median 2.9 s, 90th 4.6 s | 22% |
| 6 | 3.33 s | median 15.8 s, 90th 19.6 s | 22% |

Six threads is not faster but far slower: FireRed decodes on its own thread at the same time, and the S24's cores
are already busy, so the two contend. Three and four are the same within noise, so four stays. Recognition is
untouched by any of this, as expected.

### Where the Chinese Listen loss is, 16 September 2026

The live room run of 15 September scored 22% in order on the phone while its own recording, replayed with the
phone's settings, scores 7 to 8%. Ruled out, each by replaying that recording: the cutoff length (decode once
per utterance at phone speed, 4 s 8% at a median 0.2 s, 6 s 7% at 1.1 s, 8 s 6% at 1.8 s, so 4 s stays), decode
speed (charging 2x and 3x leaves error at 8% and only adds latency), the audio channel (the recorder stores what
the recogniser decoded), and detection (Silero on a GTCRN copy, denoised whole-file or frame by frame with the
streaming denoiser as the phone does: 7%, same text). An earlier sweep that rolled the recogniser was discarded:
the phone decodes FireRed once per utterance, so it measured something the phone never does.

What the phone lost were three whole utterances recorded as `<sil>` that the same audio decodes as speech
(爸，他明天要开车…, 对了，你舅舅说…, 表妹今年考上大学了). Finishing decodes now log their window, and a short
tail window does return silence: `decode finish window 1200 ms, 19200 samples, 5 chars, silence`.

Silent digital input, same script and build (`session-1789554767727-file`): recognition 4% in order, finals
finished a median 0.8 s after each line (90th 1.5 s), screen entries 2.1 s (90th 3.2 s, worst 4.9 s). So
translation adds about 1.3 s: Hy-MT2 took 0.7 to 1.9 s per line, and the one line that repeated its context cost
both attempts, 1.92 s then 1.91 s, which the timing log now reports. The room, not the pipeline, is what
separates 4% from 22%; a live speaker run is needed to chase it further.

Qwen3-ASR gained on the dialect lines (恁来啦 25% against 50%, 得劲不得劲 0% against 25%, 坐这儿 25% against 25%, 明儿个就走 50% against 75%) and wrote the visitor's English name correctly; both merged the overlapping turn. Hotwords made it print the hotword list over silent audio, sherpa-onnx issue #3509, fixed by PR #3907 (merged 31 August 2026), which the app's 1.13.7 runtime predates. Phone speed and memory are unmeasured: its 721 MB autoregressive decoder would sit beside Hy-MT2 (1.13 GB) and the current recognisers.

Sources: [Dolphin-CN-Dialect](https://arxiv.org/html/2605.08961), [DataoceanAI models](https://huggingface.co/DataoceanAI), [Qwen3-ASR report](https://arxiv.org/html/2601.21337v1), [sherpa-onnx Qwen3-ASR](https://k2-fsa.github.io/sherpa/onnx/qwen3-asr/pretrained.html). Published dialect sets are not the family; real family recordings decide.

Speech output: Android's system voice synthesises an utterance in about 440 ms (RTF 0.058) in VoicePing's benchmark, while Kokoro int8 ran at RTF 2.4 on Android, so a neural voice would be slower, not faster. The 4 to 6 s per translation measured on the S24 is spoken length, which the scheduler's merging and pace address. [VoicePing](https://voiceping.net/en/blog/research-offline-tts-eval/), [Picovoice](https://picovoice.ai/blog/on-device-tts/)

Echo: WebRTC added a neural residual echo estimator to AEC3 in late 2025, but no trained model is published; a developer asking which model file it expects had no answer. [discuss-webrtc](https://groups.google.com/g/discuss-webrtc/c/8Hx3RGtTY8s)

### Phone memory with every model loaded, 13 September 2026

`dumpsys meminfo` every 5 s during a silent test-recording session (streaming Zipformer, SenseVoice, voiceprints, AEC3, Hy-MT2 Q4_K_M): about 260 MB PSS while idle in the app, 2.87 to 2.95 GB PSS once the conversation ran (native heap 1.65 GB, most of it the translation model), falling to 2.6 GB after the session. The S24 reports 11.35 GB total and 3.63 GB available at the end. A further dialect recogniser fits only with care: Qwen3-ASR int8 would add roughly 1 GB, Dolphin-CN-Dialect base about 0.45 GB before export overhead.

### Overlapping speech, 13 September 2026

No deployable phone solution for two people talking at once was found. sherpa-onnx's source separation models (Spleeter, UVR) split music from vocals, not talkers; its diarization (pyannote segmentation plus the embedding models already in the app) labels speakers but does not recover overlapped words. An August 2026 target-speaker pipeline built on Diart and pyannote reached about 1 s latency but its authors say that latency "poses an obstacle" to parsing overlapping speech, and its code is only on request. TF-MLPNet separates speech in 6 ms chunks on a hearable accelerator, with no weights published. An ONNX port of pyannote 3.1 (MIT) handles overlap only offline. Overlap stays an open research gate; the practical lever remains a second input (earbud microphones or a separate phone) rather than a model. Sources: [target speaker pipeline](https://arxiv.org/html/2608.17972v1), [TF-MLPNet](https://arxiv.org/abs/2508.03047), [pyannote-onnx-extended](https://github.com/samson6460/pyannote-onnx-extended), [sherpa-onnx separation](https://k2-fsa.github.io/sherpa/onnx/source-separation/index.html).

Dolphin-CN-Dialect's 0.1B streaming checkpoint is a 447 MB PyTorch file (`base.cn.streaming.pt`) run through the `dataoceanai-dolphin` package; the 0.4B streaming file is 1.78 GB. Neither has an ONNX or sherpa-onnx export yet.

### Speaker trial with Hy-MT2 and pausing playback, 13 September 2026

Screen error 73%, not comparable with earlier runs: the raw microphone channel contains English speech that is not in the script ("Awesome, and then this is a called Donna."), so other audio was playing in the room during the last lines. Two findings still hold. Hy-MT2 translated each clause in 0.29 to 1.41 s on the phone. Pausing playback while someone talked made lag worse: utterances stretched to 5.6 to 15.2 s and queue wait reached 17.9 s, because every pause in a fixed-timing conversation adds to the backlog. Playback now lowers its level to 35% while the voice detector hears speech instead of pausing, scaling the echo reference by the same gain; a `playback ducked` timing line reports how much of each utterance was lowered. Not yet trialled.

### Dolphin-CN-Dialect 0.4B measured and rejected, 8 December 2026

The 0.4B checkpoint was left open in September for a packaging reason that has since gone: it was a
1.78 GB PyTorch file with no export, too large beside Hy-MT2. There is now a GGUF conversion of
`small.cn.streaming` (258 MB Q4_K, 443 MB Q8_0) verified stage by stage against the upstream package,
and a C++ ggml runtime for it with an Android NDK build. Published Henan character error is 3.31% for
0.4B against 16.34% for SenseVoice-S, so it was the largest single accuracy lever in the plan.

`scripts/lines-bench.py` decodes one scripted line per WAV, one decode each, which isolates the model
from detection and windowing, and scores with `score-conversation.py`'s units and edit distance. Clean
lines are the generator's own `family-zh-lines`. Across-the-table lines are new: the generator writes
`NAME-lines` before the room is applied, so those clips are clean however the mix was made, and the
`cut` step slices the processed `family-zh-casual-16k.wav` at each line's own span instead, keeping the
muffling, reverb tail, room noise and any overlapping neighbour.

| Recogniser, 18 lines of family-zh | Clean | Across the table, 15 dB | Decode per line, median | Size |
| --- | --- | --- | --- | --- |
| **FireRedASR2 AED int8 (app)** | **3%** | **26%** | 1.75 s clean, 1.24 s table | 1.23 GB |
| SenseVoice 2024 int8, fixed to zh | 8% | 39% | 0.21 s / 0.13 s | 228 MB |
| Dolphin-CN-Dialect 0.4B streaming | 9% | 50% | 0.59 s clean, re-timed alone (see below) | 1.78 GB, 258 MB as Q4_K |

This harness scores two to four points harsher than the September table (FireRed 1% and 23%,
SenseVoice 6% and 35%), consistently across models, so the ordering is what it reports. The decode
times in the FireRed and SenseVoice rows were taken while other jobs may have been running, so read
them as loose.

Dolphin is rejected on accuracy alone:

- **It collapses in the room.** 50% against FireRed's 26% on the same cuts, and worse than SenseVoice
  at 39%. Clean, it scores 9% against FireRed's 3% and SenseVoice's 8%. It matches FireRed on 14 of
  18 clean lines and loses exactly the dialect material it was fetched
  for: 得劲不得劲 as 得金不得金, 以后咱家有个医生 as 又被一省, 那就 as 那酒, and the visitor's name as JIMMY,
  where FireRed writes all four correctly. Forcing the region token to HENAN changed nothing (9%,
  identical text to the predicted region, and SHAANXI, which matches the fixture's stand-in voice,
  scored the same), so the model's own region prediction was not the fault.

**Speed does not count against it. An earlier version of this section said it did, and that claim is
withdrawn.** The first timing (RTF 0.70 to 0.82, a median 2.65 s per clean line, and a projected
"3 to 5 s per utterance" on the phone) was taken with other jobs running on the desktop. Re-timed
alone on the 18 clean `family-zh` lines, 4 desktop threads, fp32 PyTorch: 11.0 s of decode for 66.6 s
of audio, RTF 0.165, a median 0.59 s per line. FireRedASR2 int8 through sherpa-onnx 1.13.7 on the same
desktop and lines gave RTF 0.53, and that run may also have had company, so the comparison is loose.
On the desktop Dolphin is not slower than FireRed and may be faster. Its phone speed is unknown: no
ONNX export or Android runtime was tried, so nothing here predicts it.

Limits of this result:

- Only `small.cn.streaming` was tested. The non-streaming `small.cn` checkpoint, which is probably
  what the paper's Henan figure describes, was not. This is an open caveat. It is not by itself a
  reason to reopen the stage.
- The across-the-table lines were not re-timed, only the clean ones.

The fixture is synthetic: muffling, reverb and noise applied in software, and a Shaanxi TTS voice
standing in for Henan. FireRed was chosen on that same fixture, so the comparison is like for like, but
it cannot rule out that real close-miked Henan speech would favour Dolphin, which is what its published
numbers measure. That question needs real family recordings, not another synthetic run, so Dolphin
stays rejected and is not worth an arm64 ggml runtime now.

Hotword biasing engages and does not rescue it. `small.cn.streaming` documents encoder-level
contextual biasing, and its checkpoint carries the 39 `context_module` tensors the loader looks for;
`model.context_module` is attached after load. The first attempt passed a 17-phrase family list
(names, kinship terms, 洛阳, 得劲, 恁) as `hotwords` with `use_deep_biasing` and
`use_two_stage_filter`, and returned text identical to the unbiased run on all 18 lines. That was the
filter, not the biasing: with `use_two_stage_filter=False` two of the 18 lines change (lines 7 and
14). The dialect word is still not repaired: line 7 still reads 得筋不得筋 for 得劲不得劲. So biasing
works as a mechanism and does not fix the errors that matter here.

Worth keeping from the attempt: the app's own runtime has a cheaper equivalent for the same errors.
sherpa-onnx's `from_fire_red_asr` accepts
`hr_dict_dir`, `hr_lexicon` and `hr_rule_fsts`, a homophone replacer, plus `rule_fsts`. The recurring
faults are homophone-shaped (得金 for 得劲, 车站见 for 车站接, 考上哪了 for 考上哪儿了), so a family
dictionary belongs there rather than in a JavaScript repair pass.

Sources: [Dolphin-CN-Dialect paper](https://arxiv.org/abs/2605.08961);
[small.cn.streaming](https://huggingface.co/DataoceanAI1/dolphin-cn-dialect-small-streaming), Apache 2.0;
[GGUF conversion](https://huggingface.co/cstr/dolphin-cn-dialect-small-streaming-GGUF);
[CrispASR](https://github.com/CrispStrobe/CrispASR), the ggml runtime with `build-android.sh`.

### Runtime 1.13.7 to 2.0.2, 8 December 2026

The pinned sherpa-onnx AAR moved to 2.0.2 (`sherpa-onnx-static-link-onnxruntime-2.0.2.aar`, SHA-256
`cb735648…c0cb`, checked by `prepare-recognition-runtime.ps1` and again at sync). The Java surface is
additive: against 1.13.7 no class was removed or renamed, every config the app constructs kept its
shape, and the one changed constructor (`OfflineRecognizerConfig` gained a trailing FST decoder field)
is built here with the no-argument constructor and setters. No source changed beyond the pin.

Silent digital input on the S24, `family-zh`, Listen with the FireRed listening pack, same build
otherwise. The 1.13.7 column is `session-1789554767727-file`, re-scored today with the same commands:

| | 1.13.7 | 2.0.2, run 1 | 2.0.2, run 2 |
| --- | --- | --- | --- |
| Finals, in order | 4% | 4% | 4% |
| Finals finished after the line, median / 90th / worst | 0.8 / 1.5 / 2.1 s | 0.6 / 1.3 / 1.6 s | 0.7 / 1.3 / 1.6 s |
| Screen entries, in order | 4% | 4% | 4% |
| Entries finished, median / 90th / worst | 2.1 / 3.2 / 4.9 s | 1.8 / 2.7 / 3.8 s | 1.9 / 3.0 / 3.9 s |
| FireRed finish decode, median / max | 1271 / 2050 ms | 915 / 1482 ms | 932 / 1533 ms |
| Lines lost | 0 | 0 | 0 |

(`session-1796754834908-file` and `session-1796755068453-file`.) Recognition is unchanged and FireRed
finish decodes measured about 27% faster after the upgrade (median 1271 ms to about 920 ms over two
runs); the worst screen entry is about a second earlier. The cause is not isolated. The release adds
a dynamic KV cache for FireRedASR2, which is a plausible reason, but there was no same-day A/B against
1.13.7: the 1.13.7 column is a September session re-scored, and the phone's state differs between
September and December. Treat the speed-up as measured and its cause as open. Peak app memory sampled every 4 s through
run 2 was 3.18 GB PSS. September recorded 3.86 GB with the same models, but on the across-the-table
script, so that difference is suggestive and not a like-for-like saving.

**The NPU is not reachable from this AAR.** The published static-link package contains no QNN
libraries and no `QnnConfig` class, although the 2.0.2 notes mention exposing one. Running SenseVoice
or FireRed on the Hexagon NPU would need Qualcomm's QNN SDK libraries in the APK and QNN-compiled
exports of the models, and no such export is published for either. The CPU contention between
recognition and Hy-MT2 therefore stays; what was measured after this upgrade is a cheaper decode on
the same cores.

Unmeasured on 2.0.2: the live room, Face to face, the English direction, and whether the release's
fix for `Vad.flush` dropping samples that wait for a full window changes the short tail windows that
decode as silence.

### Neural voices measured, 8 December 2026

The developer finds the Android system voices robotic. sherpa-onnx 2.0.2 is already in the app and has offline
text to speech, so its candidates that cover Mandarin and English were benched on the desktop with
`scripts/tts-bench.py` (rewritten for this: per thread count, memory, samples, and a read-back check)
in a venv holding the same 2.0.2 the phone runs (`.local/venv-tts`). The app synthesises a whole line
before it plays, so the time to make a short line is the wait before anything is heard. The bar: a short
line must start within about a second on the S24.

Desktop to S24: the phone has decoded at 2 to 2.4 times the desktop's time at the same thread count
(FireRed 2.4, SenseVoice 2, above), and decode time roughly doubled over 20 minutes as the phone warmed.
The estimates below use 2.4 for a cool phone and 4.8 for a hot one. They are estimates, not phone
measurements.

| Candidate | On disk | Resident after load | RTF at 1 / 2 / 4 threads | Short line, 2 threads | S24 estimate, cool / hot | Verdict |
| --- | --- | --- | --- | --- | --- | --- |
| Kokoro multi-lang int8 v1.1 (103 speakers, 24 kHz) | 215 MB | 322 MB | 0.83 to 0.92 / 0.70 to 0.78 / 0.64 to 0.70 | 1.1 to 1.5 s | 2.7 to 3.7 s / 5.5 to 7.3 s | Rejected: too slow |
| Matcha zh-en + Vocos 16 kHz (1 speaker, both languages) | 131 MB | 141 to 175 MB | 0.035 / 0.025 / 0.018 | 0.03 to 0.06 s | 0.1 to 0.15 s / 0.3 s | **Picked** for English and Chinese |
| Piper zh_CN chaowen and xiao_ya, fp32 (22 kHz) | 66 MB each | 87 MB | 0.045 / 0.040 / 0.030 | 0.09 to 0.11 s | 0.25 s / 0.5 s | chaowen **picked** as the Chinese man; xiao_ya passes |
| Matcha Baker + Vocos 22 kHz (Chinese woman) | 129 MB | 140 MB | 0.044 / 0.027 / 0.019 | 0.05 s | 0.12 s / 0.25 s | Passes; not shipped, samples kept |
| Matcha LJSpeech + Vocos 22 kHz (English woman) | 129 MB | 129 to 158 MB | 0.036 / 0.028 / 0.022 | 0.06 s | 0.15 s / 0.3 s | Passes with the app's phonemes; not shipped, samples kept |
| Piper zh_CN, int8 builds | 21 MB | 46 MB | 0.15 / 0.16 / 0.17 | 0.28 to 0.32 s | 0.7 s / 1.4 s | Rejected: slower than fp32 and threads do not help |
| MeloTTS zh_en VITS (fp32; the int8 file in the release is a 133 byte stub) | 191 MB | 261 MB | 0.28 to 0.37 / 0.15 to 0.20 / 0.09 to 0.12 | 0.24 to 0.40 s | 0.6 to 1.0 s / 1.2 to 1.9 s | Rejected: borderline speed and read back wrong |
| VITS AISHELL3 (174 speakers, 8 kHz) | 213 MB | 47 MB | 0.03 / 0.03 / 0.02 | 0.05 s | 0.12 s | Rejected: telephone band, read back wrong |
| Piper English (cori, alan, libritts_r), Piper zh huayan | 37 to 81 MB | | | no audio or garbled | | Rejected: needs espeak-ng, see below |
| Supertonic 3 | 139 MB | | | not benched | | No Chinese among its 31 languages |

**sherpa-onnx 2.x has no espeak-ng.** The runtime says so itself ("espeak-ng is no longer used"), and it
decides everything about English. A model that phonemised through espeak (every Piper English voice,
Matcha LJSpeech, Piper huayan) now produces no audio, or noise when handed a lexicon in the wrong
alphabet. Models that read a lexicon silently skip every word the lexicon lacks: on 2.0.2 the bilingual
Matcha model with only its own lexicon dropped every English word, though 1.13.7 spoke them. The
bench's `--recogniser` option exists because of this: it transcribes each sample with SenseVoice and
prints what was heard, which is how the dropped words were found. SenseVoice is weak on English (Kokoro,
whose English is good, scores 88% of words on the lines below), so the check shows that nothing is
missing; it is not a verdict on how a voice sounds.

English therefore goes through the app's own phonemes (`native/speech/EnglishPhonemes.java`): Kokoro's
`lexicon-us-en.txt` (178,000 words, the alphabet the bilingual Matcha model was trained on), then the
regular endings that lexicon leaves out, then whole numbers, then the names in `config/neural-voice.json`.
With the lexicon alone 5 of the 39 English lines in the test conversations had a missing word ("that's",
"gets", "tea's", "chopsticks", "Xiaoyu"); with the endings 1 of 39 does (the name Xiaoyu). A line with any
word still unknown is refused whole and spoken by the system voice, so a neural voice never drops a word.
Chinese goes to the models as text (their own lexicons and number rules); a Chinese line that contains
Latin letters is refused the same way.

The shipped configuration, timed on the desktop at 2 threads over the test conversations' lines, with the
phonemes the shipped Java produced:

| Voice | Lines | Synthesis, median / worst | Median RTF | Read back | S24 estimate, cool / hot (median) |
| --- | --- | --- | --- | --- | --- |
| Lena, English (`en-neural-lena`, Matcha zh-en) | 41 | 105 / 136 ms | 0.028 | 355 of 395 words (Kokoro 346, Matcha LJSpeech 362) | 0.25 s / 0.5 s |
| 晓琳, Chinese (`zh-neural-xiaolin`, same model) | 19 | 93 / 133 ms | 0.030 | 242 of 257 characters | 0.22 s / 0.45 s |
| 超文, Chinese (`zh-neural-chaowen`, Piper fp32) | 19 | 129 / 190 ms | 0.038 | 225 of 257 characters | 0.3 s / 0.6 s |

Median pitch (`scripts/voice-pitch.py`): Lena 234 to 276 Hz, 晓琳 254 to 271 Hz, 超文 168 to 184 Hz.
超文 sits just above the 165 Hz boundary. It is listed as a man's voice on its name and on being 80 Hz
below the women's voices; that is a judgement for the ear, not a measurement.

**Decision.** A second local engine is built, opt-in: the pack (202 MB, 11 pinned files) downloads from
Settings under "Ready offline", its three voices appear in the Voices picker marked "neural voice", and
one speaks only when chosen. `NeuralVoices.java` makes the same WAV the module already plays through
`PcmPlayer`, so routing, the echo reference and `PlaybackTurns` are unchanged, and any failure (pack
missing, unreadable line, model error, no audio) falls back to the system voice for that line. Models
load when a conversation starts if a neural voice is chosen, and stay loaded: about 150 MB for the
bilingual model and 90 MB for 超文, beside the roughly 3 GB already resident. Each line logs
`speech neural <voice> synthesis N ms for M ms of speech` on `TranslaterTiming`.

Not known until the S24 runs it:

- How the voices sound. The pick was made on speed, coverage and read-back, without ears. Samples are in
  `.local/tts-samples`: `app-pack` is exactly what the app will say, `english-compared` puts Lena beside
  Kokoro and LJSpeech, and each benched model has a folder. Lena is a 16 kHz bilingual community model;
  if her English disappoints, Matcha LJSpeech (22 kHz, a native speaker) passes on speed and works with
  the same phonemes after nine symbol substitutions (`SHORTHAND` in the bench), at 129 MB more. Matcha
  Baker and Piper xiao_ya are ready alternatives for the Chinese woman. Each is a manifest row and a
  line in `voiceNames.ts`.
- Real synthesis time on the phone, cool and after 20 minutes, with FireRed and Hy-MT2 competing for the
  same cores. The 2.4 factor came from recognisers, not from these models.
- Heat. The neural voices cost more CPU per line than the system voice (RTF about 0.07 against 0.06 is
  similar on paper, but the system engine runs in another process with its own tuning).
- No neural English man exists that passes: every multi-speaker English model needs espeak or is Kokoro.
  A man's English lines keep the phone's voice.
- Take turns cannot use these voices: it speaks through expo-speech, not the native bridge.
- `scripts/tts-audition.py` predates this and its English table lists Piper libritts speakers, which no
  longer produce audio on 2.x.

### Hy-MT2 on the Adreno GPU, measured and rejected, 12 December 2026

The endurance run showed translation and recognition slowing each other as the phone warmed, so the
question was whether Hy-MT2 can leave the CPU. The pinned llama.cpp (b10948) already carries an OpenCL
backend for Adreno, with Q4_K and Q6_K kernels, and an experimental Hexagon NPU backend. The GPU was
tried first because it runs the shipped Q4_K_M file unchanged.

Method: `native/translate/translator_bench.cpp` runs the app's own translation code
(`translator_core.h`, now shared with the JNI bridge) from an adb shell, with the app's 4 threads,
1024 context and 256 token limit. `scripts/build-translator.ps1 -OpenCL` builds it against the phone's
own `/vendor/lib64/libOpenCL.so`; `scripts/translator-device-bench.ps1` pushes and runs it. Prompts are
the 18 lines of `family-zh` behind the app's instruction, no context. Thermal status 0, nothing else
running, one or two passes: a first reading, not a benchmark.

| Build | Result | Median per line | Prompt / output tokens a second | Load |
| --- | --- | --- | --- | --- |
| CPU, 4 threads (what ships) | Works | 1044 ms and 1191 ms (two runs) | 78 to 90 / 19 to 20 | 0.9 to 1.3 s |
| OpenCL, Adreno-tuned kernels, all 33 layers | The Adreno driver exits the process on the first decode | | | |
| OpenCL, generic kernels (`-GenericKernels`), all 33 layers | Works | 2252 ms | 31 / 11 | 3.9 s |

What the crash is, as far as the logs go. The device is an Adreno 750, driver `0762.48.1`, listed as
supported. Logcat shows `Adreno-GSL: <os_exit>: Exiting the process ... from function
cl_a7p_cmdbuf_mgr_submit_ibs`. It is not memory: one transformer layer on the GPU (29 MiB) dies the same
way, and the output layer alone (0.01 MiB) does not. It is in matrix multiplication: with
`GGML_OPENCL_OPFILTER=MUL_MAT` keeping that one operation on the CPU the same binary runs and
translates correctly (at 13 s a line, so it is a diagnosis and not a mode). The generic kernels do not
crash. `GGML_OPENCL_Q4K_DP4A_TS=8`, `GGML_OPENCL_ADRENO_XMEM_GEMM=0` and
`GGML_OPENCL_ADRENO_USE_LARGE_BUFFER=1` did not help. Which tuned kernel faults was not isolated.

The generic build matched the CPU word for word on 15 of 18 lines; the other three differ in wording,
not meaning ("3:30 pm" against "3:30 p.m."), which is what small floating-point differences do to greedy
decoding. So a GPU or NPU backend cannot be assumed to translate identically, and any that is adopted
needs the translation checklist of Stage 3, not only a stopwatch.

**Decision.** The GPU does not replace the CPU for this model file on this phone: the fast path crashes
and the safe path is half the speed. `GPU_LAYERS` stays 0 in `LlmTranslatorModule` and the app ships
the CPU library as before; the OpenCL libraries are built beside it and never copied in.

Not tried, in the order they would be (the first two were measured later the same day, in the next
section):

- A Q4_0 file. The backend's Q4_0 kernels are its oldest and the ones its documentation benchmarks, and
  the Hexagon backend's matrix multiply takes Q4_0. Tencent publishes Q4_K_M, Q6_K and Q8_0 only, so
  this means requantising, and Q4_0 is a coarser format than Q4_K_M: translation has to be re-scored
  before speed counts.
- The Hexagon NPU. It needs Qualcomm's Hexagon SDK, which llama.cpp builds inside a Docker image
  (`ghcr.io/snapdragon-toolchain/arm64-android`), a Q4_0 file, and the `libggml-htp-v75.so` skeleton
  loading on a retail S24, which is unverified.
- A newer llama.cpp pin, in case the tuned kernels are fixed upstream.
- The same bench with FireRed decoding beside it and on a warm phone. Idle single-model speed is not the
  number that failed the endurance run; contention and heat are.

### Hy-MT2 on the Hexagon NPU, measured, 12 December 2026

The two routes the GPU section left untried, a Q4_0 file and the Hexagon NPU, measured the same day.
Short answer: the NPU works on this phone and beats the CPU, but only with Tencent's Q8_0 file. Nothing
is wired into the app yet.

Method. Same bench, same 18 `family-zh` prompts, 4 threads, 1024 context, no context lines.

- Model files. `Hy-MT2-1.8B-Q8_0.gguf` (1.9 GB) is Tencent's own, same revision as the shipped file.
  `Hy-MT2-1.8B-Q4_0.gguf` (1.08 GB) was made from it with `llama-quantize --allow-requantize ... Q4_0`.
  That is a requantise of an 8-bit file, not a conversion from the original weights, so it carries two
  rounds of rounding. `translator-device-bench.ps1 -Model <file>` picks the file.
- NPU build. `scripts/build-translator-hexagon.ps1` runs inside the Docker image llama.cpp's Snapdragon
  guide names (`ghcr.io/snapdragon-toolchain/arm64-android:v0.7`: NDK r29, Hexagon SDK 6.6.0.0, a public
  pull). It is the CPU build's static configuration plus `GGML_HEXAGON`, targets `llama` and `htp-v75`
  only, and produces the bench and `libggml-htp-v75.so`, the half that runs on the NPU. The bench finds
  that library through `ADSP_LIBRARY_PATH` and calls it through the phone's `/vendor/lib64/libcdsprpc.so`.
- Thermal status 0 before each run unless a row says otherwise. Two passes for the first table, one for
  the load table. A first reading, not a benchmark.

Does it load on a retail S24? Yes, from an adb shell, unsigned:
`ggml-hex: Hexagon Arch version v75`, `HTP0 hwinfo: threads 4, hvx 4, hmx 1, vtcm 8 MB`,
`HTP0 new session : session-id 0 domain-id 3 uri file:///libggml-htp-v75.so...`. One warning,
`FASTRPC_GET_DOMAINS query failed (0x6c), using static CDSP domains`, which did not stop it.

| File | Build | Result | Median per line | Prompt / output tokens a second | Load |
| --- | --- | --- | --- | --- | --- |
| Q4_K_M (ships) | CPU | Works | 1044 to 1291 ms (four runs today) | 70 to 90 / 17 to 20 | 0.9 to 1.3 s |
| Q4_K_M | NPU | Runs, but on the CPU | 4568 ms | 39 / 4 | 2.4 s |
| Q4_0 | CPU | Works | 983 to 1032 ms | 119 to 125 / 21 to 22 | 0.6 to 0.7 s |
| Q4_0 | OpenCL, Adreno-tuned kernels | Works, no crash | 1169 ms | 124 / 18 | 6.1 s |
| Q4_0 | NPU, all 33 layers | Works | 1034 to 1108 ms | 273 to 301 / 16 to 17 | 1.0 to 1.2 s |
| Q8_0 | CPU | Works | 1323 ms | 99 / 15 | 1.1 s |
| Q8_0 | NPU, all 33 layers | Works | 919 and 937 ms | 323 to 332 / 19 to 20 | 3.3 s |

What the logs show.

- The Hexagon backend has kernels for Q4_0, Q4_1, Q8_0, IQ4_NL and MXFP4 weights, and none for the K
  formats. With the shipped Q4_K_M file every layer is "offloaded" but the weights sit in an 882 MiB
  `CPU_REPACK` buffer and the graph is cut into 259 pieces between CPU and NPU. That is the 4.6 s row.
- Q8_0 runs almost wholly on the NPU: 1815 MiB in the `HTP0` model buffer, 2 graph splits, a 9 MiB CPU
  compute buffer. Q4_0 leaves 194 MiB on the CPU (`token_embd.weight (q6_K) (and 1 others) cannot be
  used ... using CPU instead`), which is why its output speed still depends on CPU threads (16 tokens a
  second on 4 threads, 13 on 1) and why it is no faster than the CPU overall.
- Q4_0 on the GPU: the tuned OpenCL kernels that crash on Q4_K_M do not crash on Q4_0. It is still
  slower than the CPU, and its log puts flash attention on the CPU
  (`layer 0 is assigned to device GPUOpenCL but Flash Attention is assigned to device CPU`).

Load and CPU time. The endurance run failed on contention and heat, so each candidate also ran once
beside a second, 4-thread CPU translation of the same lines (a stand-in for a recogniser, not FireRed).
"CPU time" is the bench process's user time for its 18 lines.

| Candidate | Alone | CPU time | Beside the CPU load | Memory taken while running |
| --- | --- | --- | --- | --- |
| Q4_K_M on CPU (ships) | 1291 ms | 82.9 s | 2044 ms (thermal 1) | about 1.2 GB |
| Q8_0 on NPU | 919 ms | 4.3 s | 1092 ms (thermal 2) | about 2.2 GB |
| Q4_0 on CPU | 1039 ms | 65.8 s | 1665 ms | not read |
| Q4_0 on NPU | 1168 ms | 35.9 s | 1088 ms (thermal 1 after) | not read |

The NPU's speed barely moves when the CPU is busy, and with Q8_0 it leaves the CPU nearly idle. Memory
is the fall in `MemAvailable` 12 s into the run; the NPU's buffers are shared memory and do not show
in the process's own figure (319 MB).

Translation.

- The backend does not change the words much: Q8_0 on the NPU matched Q8_0 on the CPU on 18 of 18
  lines, Q4_0 on the NPU matched Q4_0 on the CPU on 17 of 18. (Q4_0 on the GPU matched 9 of 18.)
- The file does. Against the shipped Q4_K_M on the CPU, only 3 or 4 of 18 lines are word for word the
  same with either other file.
- Q4_0 loses meaning. On the phone "中中中" became "No, no, no". On the desktop,
  `translation-bench.py --script family-zh --context --glossary` (how the app prompts), 4 of 18 lines
  broke: Chinese left in the English ("This is韭菜鸡蛋"), the glossary translated in place of the
  line, the previous line repeated inside the next, and "Zhong zhong zhong". Q4_K_M and Q8_0 broke
  none of the 18. On the 59 plain lines (recordings and `family-clean`, no context) no file left
  Chinese behind or ran long.
- Q8_0 is the publisher's file at a finer format than what ships, and on these lines it reads as well
  as Q4_K_M or better (it has "Okay" for "中中中" where Q4_K_M without the glossary has "Mmm"). It has
  not had the Stage 3 checklist.

**Decision.** Q4_0 is rejected, on the GPU and everywhere else: the requantise costs meaning and buys no
speed. The NPU with Q8_0 is a real candidate: faster than what ships, steady under CPU load, and it
gives the CPU back to recognition. It is not adopted yet. `GPU_LAYERS` stays 0, and a normal build
ships the CPU library and Q4_K_M as before. It exists only as the USB-provisioned trial described
below, until the remaining checks pass.

Inside the app, same evening. The question was whether an installed app, in its tighter sandbox, may
start the NPU at all. It may. A trial build (release variant, debug certificate) was installed on the
S24 with three changes: the manifest declares `libcdsprpc.so` as an optional vendor library, the JNI
library is the Hexagon build (`TRANSLATER_LLM=hexagon` at Android sync), and `LlmTranslatorModule`
loads a trial model with every layer off the CPU when the folder `translation-npu` in the app's
external files holds `libggml-htp-v75.so` and one `.gguf` file, both pushed over USB. The intent was
that without that folder the app behaves as before, and that a failed trial load falls back to the
installed model on the CPU. That fallback does not work in the trial build (measured 13 December, next
section): a normal build is unaffected, because it carries the CPU library.

Logcat (`TranslaterLlm`, `TranslaterTiming`) from the app process: `Hexagon Arch version v75`,
`HTP0 new session`, `offloaded 33/33 layers`, `HTP0 model buffer size = 1815.29 MiB`,
`graph splits = 2`, `llm model load (npu trial Hy-MT2-1.8B-Q8_0.gguf) ok in 4675 ms`. Three English
lines typed into the Type tab came back as correct Chinese in 254, 573 and 537 ms. That is English to
Chinese, typed, three lines: proof that it runs, not a measurement of Listen.

Not measured, in the order they matter:

- FireRed beside it, and the 20 minute endurance run. The load here was a second translation, for
  under a minute. NPU heat over a long session is unknown; the phone reached thermal status 2 during
  the load runs, with the CPU load running.
- Memory with every model loaded. Q8_0 takes about 0.9 GB more than Q4_K_M, and the earlier
  whole-app measurement was made with the smaller file.
- Download and storage: the model grows from 1.1 GB to 1.9 GB.
- Model load took 3.3 s on the NPU against about 1 s; not looked into.
- A Q4_0 or Q4_1 converted from Tencent's original weights rather than requantised, which would be
  half the size if it translated well.
- The Stage 3 translation checklist on Q8_0, and English to Chinese on the phone.
- A newer llama.cpp pin. The backend calls itself experimental.

### The NPU beside FireRed and over 20 minutes, measured, 13 December 2026

The question the NPU section left open: does Q8_0 on the NPU keep line delay steady with FireRed
decoding beside it, and for 20 minutes. Short answer: yes. On the same audio the CPU build does not.

Method.

- Listen, Chinese to English, in the installed app on the S24. FireRed, the streaming model, the
  speaker model and Hy-MT2 all loaded, as in normal use. No earbuds, so nothing was spoken
  (`via no headphones`), as on 8 December.
- Audio. The app's developer input (Settings, Developer tools, Processing: Test recording) feeds
  `test-input/input.wav` into recognition in real time in place of the microphone. The file is
  `family-zh-16k.wav` (72 s, 18 lines) repeated: 3 times for the short sessions, 17 times (20 min 26 s)
  for the long ones. Both builds hear exactly the same samples. This is not the 8 December method,
  which played the same script through the desktop speakers, so today's figures are compared with each
  other and only loosely with that run.
- Builds. NPU: the trial APK with Tencent's `Hy-MT2-1.8B-Q8_0.gguf`; logcat on every start shows
  `offloaded 33/33 layers`, `HTP0 model buffer size = 1815.29 MiB`. CPU: the release APK built before
  the trial (`.local/apk-backup/app-release-2026-12-12-1847-cpu.apk`, Q4_K_M, 4 threads), which has no
  Hexagon code in it.
- Driving and scoring. [`scripts/endurance-run.sh`](../scripts/endurance-run.sh) starts the session
  over adb, moves the app out of the way, and samples thermal status, battery temperature,
  `MemAvailable`, the app's cpuset and the screen state every 30 s.
  [`scripts/score-endurance.py`](../scripts/score-endurance.py) reads the per-quarter figures from the
  timing lines. Run on the 8 December log it gives medians of 1664, 1888, 3394 and 4228 ms against the
  recorded 1613, 1789, 2787 and 4285 ms and the same 33.6 s worst line, so it is close to the earlier
  method but not identical in the third quarter.
- Each run began at thermal status 0. One run per row. First readings, not benchmarks.

Short sessions, 3 min 36 s of speech, 66 lines.

| Build, where the app was | Hy-MT2 per call, median | Line shown to line translated, median | FireRed compute over audio | Translated when the audio ended |
| --- | --- | --- | --- | --- |
| NPU, background, screen on | 827 to 863 ms | 1.0 to 1.1 s | 0.77 to 0.84 | 66 of 66 |
| CPU, background, screen on | 1.3 s for 8 calls, then 26 s | 1.3 s, then 93 to 158 s | 0.88 to 1.07 | 31 of 66 |
| CPU, in front | 1.2 to 1.5 s | 1.2 to 1.8 s | 0.42 to 0.57 | 66 of 66 |

Twenty minutes, screen off 5 s after listening began and off for the whole run (`mWakefulness=Dozing`
in every sample), by quarter. Scored over the first 1200 s.

| | Build | 1 | 2 | 3 | 4 |
| --- | --- | --- | --- | --- | --- |
| Thermal status at the end of the quarter | NPU | 1 | 1 | 2 | 2 |
| | CPU | 1 | 1 | 2 | 2 |
| FireRed decode, compute time over audio time | NPU | 0.61 | 0.66 | 0.63 | 0.78 |
| | CPU | 1.01 | 0.89 | 0.96 | 1.09 |
| Hy-MT2 per call, median | NPU | 851 ms | 843 ms | 850 ms | 906 ms |
| | CPU | 2129 ms | 2330 ms | 2183 ms | 2712 ms |
| Hy-MT2, slowest call | NPU | 1.7 s | 1.7 s | 2.4 s | 1.9 s |
| | CPU | 159 s | 5.0 s | 18.8 s | 73.8 s |
| Line shown to line translated, median | NPU | 1059 ms | 1046 ms | 1071 ms | 1074 ms |
| | CPU | 107 s | 71 s | 5.8 s | 75 s |
| The same, 90th percentile | NPU | 2.0 s | 2.0 s | 2.0 s | 2.3 s |
| | CPU | 139 s | 101 s | 17.9 s | 99 s |

| Over the 20 minutes | NPU | CPU |
| --- | --- | --- |
| Lines translated by the end of the audio | 366 of 367 | 332 of 361 |
| Lines retried for repeating their context | 145 | 17 |
| `audio behind`, worst minute | 163 ms | 549 ms |
| App memory (`endurance minute`), after the first minute | 2.37 to 2.47 GB, peak 2498 MB | 3.29 to 3.92 GB, peak 4136 MB |
| `MemAvailable`, lowest sample | 1.48 GB | 2.53 GB |
| Battery temperature, start and highest | 38.0 and 44.9 °C | 34.6 and 43.3 °C |
| Battery, on USB both times | 85% to 83% | 86% to 85% |

An earlier CPU run the same morning is kept as a third reading, not as the baseline: the phone woke 50 s
in (a phone call arrived during the session) and the app sat in front for 12 minutes, then in the
background for 8. In front, Hy-MT2 took a median 1.8 to 2.0 s and lines 2.3 to 2.4 s, with thermal
status 2 from minute 3. In the background its last quarter had a median call of 57 s, and 124 of 357
lines were still untranslated at 20 minutes. Its `endurance end` line reads worst thermal 3, peak
memory 4135 MB.

What the logs show.

- The NPU's line delay did not grow: 1.05 to 1.07 s median in every quarter, with thermal status rising
  to 2 over the same minutes. That is the figure that went from 1.6 s to 4.3 s on 8 December.
- Where the app runs. In front the process is in the `top-app` cpuset, all eight cores. In the
  background or with the screen off it is in `moderate`, which on this phone is cores 0, 1, 5 and 6
  (`/dev/cpuset/moderate/cpus`), and at times `foreground` (cores 0 to 6). The samples show it moving
  between those two about once a minute during both long runs.
- The CPU build fails there. Its median call is 2.1 to 2.7 s, but single calls stall for 19 to 159 s
  and the queue behind them does not clear until the speech stops. In the short background session it
  returned to 1.3 s a call within seconds of the app coming back to the front. Swap was not in use
  (`VmSwap` 20 MB). Why a call stalls for a minute rather than merely slowing is not shown by any log
  line here, so no cause is claimed beyond "it happens off the front cores, and not on the NPU".
- FireRed is still CPU-bound and is slower out of the front on both builds: 0.42 to 0.57 of real time
  in front, 0.61 to 0.84 with the NPU carrying translation, 0.89 to 1.09 with translation on the CPU
  beside it. The NPU gives FireRed room; it does not make it fast.
- Memory. The app's own figure falls by about 1.3 GB on the NPU because the 1815 MiB of weights, a
  64 MiB cache and a 240 MiB compute buffer live in NPU shared memory and are not counted in it.
  The phone-wide figure is the honest one: `MemAvailable` was about 1.0 GB lower on the NPU run
  (lowest 1.48 GB against 2.53 GB, of 11 GB). Nothing was killed and capture was never renewed.
- Retries. The app retries a line without context when the translation repeats its context. Q8_0 on
  the NPU did that on 145 of 367 lines (27 of 66 in the short session); Q4_K_M on the CPU on 17 of 361.
  The retry is inside the 1.06 s median, so it is paid for, but four lines in ten are then translated
  without the conversation behind them. Whether that comes from the Q8_0 file or from the NPU backend
  is not known: the desktop bench with context broke none of 18 lines on Q8_0 on the CPU.
- The trial build has no CPU fallback. With the `translation-npu` folder moved aside, every load
  failed: `HTP0 failed to open session : uri file:///libggml-htp-v75.so... error 0x80000406`,
  `llama_init_from_model: failed to initialize the context`, `llm model load (cpu) failed`, 69 times in
  one short session, about 1.5 s each. Lines were still translated, by the app's other translator, with
  no `llm translation` line. So the Hexagon library tries to open an NPU session even with no layers
  offloaded, and a phone without the pushed library gets no Hy-MT2 at all from this build. Fixed and
  verified in the app the same evening: section "CPU fallback in the Hexagon build".
- Model load on the NPU took 3477 and 5115 ms today (4675 ms on 12 December) against 1.3 to 2.8 s for
  the CPU build. In the log, opening the NPU session takes 0.3 s; 2.8 s then pass between
  `load_tensors: HTP0 model buffer size` and `llama_kv_cache: HTP0 KV buffer size`. What runs in that
  gap is not logged. It is paid once, when the screen opens.

Against 8 December. That CPU run, screen off, held 1.6 s for ten minutes and ended at 4.3 s. Today's
CPU run, screen off, was at 107 s in its first quarter. The differences between the two are the build
(the streaming model is now paused out of the front, the runtime is 2.0.2, the translation code was
restructured on 12 December), the input (file against speakers) and the day. The 8 December log has
no cpuset samples. Which of these changed the result is not known, and it should be found before the
CPU build is relied on for screen-off Listen at all, whatever is decided about the NPU.

**Decision.** The measured answer is yes: with Q8_0 on the NPU, line delay stays at about 1.06 s with
FireRed beside it and across 20 minutes with the screen off, on audio where the CPU build falls a
minute or more behind. Nothing is adopted. `GPU_LAYERS` stays 0, `config/translation-model.json` is
unchanged and a normal build ships the CPU library. Before adoption is worth asking for, two findings
need work: the context retries on four lines in ten, and a build that can fall back to the CPU.

Not measured.

- The Stage 3 translation checklist on Q8_0. The checklist itself has not been written yet (Stage 3,
  step 1), so there was nothing to run. English to Chinese on the NPU, beyond three typed lines.
- What the translations said. The timing lines carry no text, so today's runs score delay only.
- The microphone path, a real room, earbuds connected and speech synthesis running. The file input
  skips the echo canceller and plays nothing.
- CPU frequency as a cause. It was sampled every 30 s but a 30 s sample of a governor says little, and
  thermal status reached 2 on both builds.
- Off USB. Both long runs were on USB, so the battery figures are not discharge rates.
- More than one run per row, and a session longer than 20 minutes.
- Why the CPU build's calls stall off the front cores, and why 8 December did not show it. Found the
  same evening: section "Why the CPU build stalls out of the front".

### Why Q8_0 repeats its context: the file, not the NPU, 13 December 2026

The question left open above: Q8_0 on the NPU was retried for repeating its context on 145 of 367
lines, Q4_K_M on the CPU on 17 of 361. Is that the Q8_0 file or the NPU backend?

Method.

- The phone bench (`scripts/translator-device-bench.ps1`, the app's own `translator_core.h`) on the
  S24 from an adb shell, 4 threads, context 1024, limit 256, as the app. It used to send no context.
  `scripts/context-leak-bench.mjs` now gives it the app's prompts: `TranslationPrompt.java` itself
  builds them (through `scripts/ContextPrompts.java`), each line with the two lines before it as
  context, and again with none, which is the app's retry.
- The verdict is the app's too: `src/services/translationLeak.ts`, replayed as `ConversationSession`
  does it. A line is retried when its output repeats the final translation of one of the two lines
  before it, and the retry becomes its final translation. Decoding is greedy from an empty cache, so
  the two prompts per line can be run ahead of the verdict.
- Lines. "66 clauses" is the 22 clauses the phone's recogniser committed for `family-zh`
  (`session-1796755068453-file.events.tsv`, 8 December), three times over with context carried across
  the join. That is what the short sessions above fed the translator. "18 lines" is the script text of
  `config/test-conversations/family-zh.tsv`, once.
- Files. Q4_K_M is the shipped file. Q8_0 is Tencent's, downloaded 12 December. Q4_0 is the file made
  from that Q8_0 on 12 December with `llama-quantize --allow-requantize`.
- One pass per row. Thermal status 0 to 2 at the start of a row; it does not change what is decoded.

Lines whose output repeats the context, by the app's detector.

| File | Weights (`general.name`) | Backend | 66 clauses | 18 lines | Median per prompt |
| --- | --- | --- | --- | --- | --- |
| Q4_K_M | `1.8B` | CPU | 3 | 0 | 1144 ms |
| Q4_K_M | `1.8B` | NPU | 3 | 0 | 4780 ms |
| Q8_0 | `Global_Step_300` | CPU | 22 | 7 | 1363 ms |
| Q8_0 | `Global_Step_300` | NPU | 25 | 8 | 816 ms |
| Q4_0, made from Q8_0 | `Global_Step_300` | CPU | 37 | not run | 1274 ms |
| Q4_0, made from Q8_0 | `Global_Step_300` | NPU | 37 | not run | 1125 ms |
| Q8_0, made from Q4_K_M | `1.8B` | CPU | 3 | 0 | 1057 ms |
| Q8_0, made from Q4_K_M | `1.8B` | NPU | 0 | 0 | 684 ms |

The same count in the app, short sessions above (66 lines): Q4_K_M on the CPU 3, Q8_0 on the NPU 27.

What the logs show.

- The bench matches the app. Q4_K_M on the CPU is retried on lines 20, 42 and 64 in the bench and on
  lines 20, 42 and 64 in the app's log (`2026-12-13-cpu-short-front.log`). Q8_0 on the NPU is retried
  on 25 lines in the bench, and the app retried those same 25 plus lines 34 and 56. At those two the
  app's recogniser committed a 4 character clause where the 8 December recording has 3 characters
  (`真的啊`), so the input differed. Output lengths agree as well: line 2 is 66 characters with
  context in both.
- It is the file. Q8_0 repeats its context on the CPU almost as often as on the NPU (22 and 25 of 66,
  7 and 8 of 18). Q4_K_M does not repeat it on the NPU any more than on the CPU (3 and 3, 0 and 0).
  Q4_K_M on the NPU is a control only: the backend has no kernels for the K formats, hence 4.8 s.
- The NPU adds a little. On Q8_0 its three extra lines are one clause, `他们几号到`, in each loop. The
  two backends give different words with context on 15 of 66 lines for either file, so the NPU is not
  bit-identical to the CPU, but only that one clause changes verdict.
- The two files are not one model at two precisions. Tensors that both formats store unquantised
  (the 129 norm weights, F32) should be byte for byte the same if both files came from one set of
  weights. None of the 129 is. They are close, not equal: `output_norm.weight` correlates at 0.9997
  and `blk.20.ffn_norm.weight` at 0.996. The metadata agrees: the shipped Q4_K_M is named `1.8B`, the
  Q8_0 `Global_Step_300`. Tokeniser and chat template are identical in both.
- Precision is not the cause. Q4_0 made from the Q8_0 weights is 4-bit like the shipped file and
  repeats its context more, not less: 37 of 66 on both backends.
- So the repeats follow the weights. Every file from `Global_Step_300` repeats its context on a third
  or more of lines under the app's prompt; the file from `1.8B` on 3 of 66. Why those weights read
  the reference label differently is not something a log can show, and no cause is claimed past that.
- What a repeat looks like on Q8_0. `啤酒还是白酒` with its two lines of context came back as "Grandma,
  we ate some noodles at noon and were already hungry. JEREMY, what do you drink?": the context, and
  not the line. Without context the same file gives "Is it beer or liquor?". Lines that pass the
  detector are also affected: `奶奶我们中午就吃了点面条早就饿了` came back as "Grandma, we were hungry
  after lunch. What did we eat?", and `考上哪了` as "Where did he get into?" where Q4_K_M uses the
  context to give "Where did she get in?".
- Ruled out by the method. Sampling, context size and the output limit are the same code and the same
  values on every row. No prompt was longer than 56 tokens of 1024. The prompt text is identical.
- The earlier note that a desktop bench with context "broke none of 18 lines on Q8_0" does not hold
  for the app's prompt: on the phone's CPU, with the app's prompt, Q8_0 breaks 7 of 18.
  `scripts/translation-bench.py --context` labels its context differently (`参考下面的上下文`) and
  samples at temperature 0.7, so it is not a test of what the app sends.

**Decision.** The repeats come from the Q8_0 file, and within the file from its weights, which are not
the weights of the shipped Q4_K_M. The NPU backend is not responsible beyond one clause in 22. The
shipped weights requantised to Q8_0 remove the repeats on the NPU, in the bench and in the app over
20 minutes, so the context finding no longer stands in the way of adoption with that file. Nothing
is adopted and nothing in the app changed: `config/translation-model.json`, the prompt and
`GPU_LAYERS` are as they were. What would fix it, in order of cost, none of it measured:

1. (Measured the same day, last two rows of the table.) A file the NPU has kernels for, made from the
   `1.8B` weights: the shipped Q4_K_M requantised to Q8_0 (`llama_model_quantize` in `.local/venv-mt`,
   `allow_requantize`, 5 s, 1.9 GB, kept as
   `.local/candidate-models/hy-mt2-1.8b-q8-from-q4km/Hy-MT2-1.8B-Q4KM-as-Q8_0.gguf`). It repeats its
   context on 3 of 66 clauses on the CPU, the same three lines as the shipped file, and on none on the
   NPU, at the NPU speed of Tencent's Q8_0. All 33 layers load on the NPU; the token embedding stays
   on the CPU (251 MiB), as it does for Tencent's Q8_0. Its words are not exactly the shipped file's:
   51 of 66 lines match the shipped file on the CPU word for word with context, on either backend.
   Line 20 on the NPU passes the detector but still opens with the line before it ("They will arrive
   on the 18th at around 3 p.m. at East High-speed Railway Station"). So this file removes the repeats
   in the bench. Its translations have not been scored.
2. (Checked the same day.) Tencent publishes no Q8_0 of the `1.8B` weights. `tencent/Hy-MT2-1.8B-GGUF`
   holds the same three files at the pinned revision `a0c709d9` and at its latest commit (1 December,
   a README change): same sizes, same hashes, and the local Q8_0 matches. So nothing was replaced.
   Within that one revision the Q4_K_M is named `1.8B` and both the Q6_K and the Q8_0 are named
   `Global_Step_300`. The unquantised weights are published as `tencent/Hy-MT2-1.8B`; which of the two
   names they match was not checked. That README now recommends Hy-MT3, which has not been looked at.
3. A context label that `Global_Step_300` respects, chosen with this bench as the current label was
   chosen on Q4_K_M. This changes the prompt for the shipped file too, so both must be re-scored.

The requantised file in the app, the same afternoon. `Hy-MT2-1.8B-Q4KM-as-Q8_0.gguf` took the place
of Tencent's Q8_0 in the `translation-npu` folder of the NPU trial build; nothing else changed. Same
method as the section above: the test recording input, `family-zh` looped, one run per row.

| | Tencent's Q8_0, NPU (morning) | Q8_0 made from Q4_K_M, NPU |
| --- | --- | --- |
| Short session, 66 lines: retried for repeating context | 27 | 0 |
| Short session: Hy-MT2 per call, median | 827 to 863 ms | 689 ms |
| Short session: line shown to line translated, median | 1.0 to 1.1 s | 712 ms |
| 20 minutes, screen off: retried for repeating context | 145 of 367 | 0 of 367 |
| Lines translated by the end of the audio | 366 of 367 | 367 of 367 |
| Hy-MT2 per call, median, by quarter | 851, 843, 850, 906 ms | 711, 703, 731, 704 ms |
| Hy-MT2, slowest call | 2.4 s | 1.5 s |
| Line shown to line translated, median, by quarter | 1059, 1046, 1071, 1074 ms | 776, 772, 770, 777 ms |
| The same, 90th percentile | 2.0 to 2.3 s | 1.2 to 1.3 s |
| FireRed decode, compute time over audio time | 0.61 to 0.78 | 0.76 to 0.86 |
| Thermal status, highest | 2 | 1 |
| App memory, peak | 2498 MB | 2565 MB |
| `MemAvailable`, lowest sample | 1.48 GB | 1.37 GB |
| Battery temperature, start and highest | 38.0 and 44.9 °C | 35.4 and 40.0 °C |

- No line was retried in either session, so every line was translated with the conversation behind it.
- Line delay fell from about 1.06 s to about 0.77 s and stayed flat across the quarters. The log shows
  why: a retried line costs a second call, and there were none. The single call is also shorter.
- The screen was off for the whole run (`mWakefulness=Dozing` in all 43 samples) and the app sat in
  the `moderate` cpuset, as in the morning.
- FireRed took a larger share of real time than in the morning run (0.76 to 0.86 against 0.61 to
  0.78). No log line says why, so no cause is claimed. Audio was never more than 198 ms behind in a
  scored quarter, and capture was never renewed.
- The afternoon run began cooler than the morning's and stayed cooler. One run, so the difference is
  not attributed to the file.

Not measured.

- Fix 3 above.
- What the requantised file's translations said in the app. The timing lines carry no text.
- Why FireRed's share of real time was higher in the afternoon run than in the morning's.
- A Q8_0 of the `1.8B` weights or a Q4_K_M of `Global_Step_300`, which would separate weights from
  format completely. The Q4_0 row stands in for the second and is a coarser format.
- The 20 minute counts (145 and 17) were not rerun; the bench reproduces the short sessions' 27 and 3.
- Lines translated before the line ahead of them was complete, and clauses the recogniser revised.
  The bench treats every earlier line as complete. The line-for-line match with the app says this
  matters little on this audio.
- Translation quality of the retried lines, English to Chinese, and any audio but `family-zh`.

### CPU fallback in the Hexagon build, 13 December 2026

The finding above: the trial build gets no Hy-MT2 at all on a phone without the pushed NPU library,
because the Hexagon library opens an NPU session even with no layers offloaded.

- Mechanism, from the pinned llama.cpp source. With no device list in the model parameters,
  `llama_prepare_model_devices` adds every device the library was built with, whatever
  `n_gpu_layers` says, and the context then opens a backend for each (`ggml_backend_dev_init` in
  `llama-context.cpp`). In a Hexagon build that is `HTP0`, and opening it needs
  `libggml-htp-v75.so` on the phone.
- Change. `translator_core.h` now passes an empty device list when no layers are offloaded, so only
  the CPU backend is opened. A load with layers still lets llama.cpp choose, as before.
- Measured with the phone bench, the shipped Q4_K_M, two prompts, 4 threads, no NPU library pushed.

| Bench binary | Layers | NPU library on the phone | Result |
| --- | --- | --- | --- |
| Before | 0 | no | exit 1, `HTP0 failed to open session ... error 0x80000406` |
| After | 0 | no | loads in 1.3 s, translates, 1278 ms a prompt, no NPU session opened |
| After | 0 | yes | loads, translates, 1369 ms a prompt, no NPU session opened |
| After | 99 | yes | loads, 33 layers assigned to `HTP0`, translates |

Not measured: the app. `LlmTranslatorModule` already tries the trial model first and the installed
model on the CPU second, and the second step is the load this change repairs, but the APK on the
phone still carries the old library. The rebuilt one is in `.local/translator-runtime/hexagon`.
The CPU build (`scripts/build-translator.ps1`) shares the header and was not rebuilt; it has no other
device, so the empty list should change nothing there, and that too is unverified.

In the app, the same evening. The NPU trial APK was rebuilt with the new library (`TRANSLATER_LLM=hexagon`
at Android sync, `assembleRelease --max-workers=4`; the library in the APK matches
`.local/translator-runtime/hexagon` by hash) and kept as
`.local/apk-backup/app-release-2026-12-13-1943-npu-trial-cpu-fallback.apk`. Two short sessions on the
test recording input, `family-zh` looped, app out of the front with the screen on over USB, one run per
row. For the first, both files in `translation-npu` were moved to `npu-aside`; for the second they were
moved back.

| | Old library, folder emptied (morning) | New library, folder emptied | New library, NPU files in place |
| --- | --- | --- | --- |
| Model load | `llm model load (cpu) failed`, 69 times | `llm model load (cpu) ok in 1254 ms`, once | `npu trial ... ok in 4410 ms`, once |
| `HTP0 failed to open session` | 138 lines | none | none |
| `llm translation` lines | 0 | 44 | 51 |
| Lines in 240 s, translated by Hy-MT2 by then | 66, none | 66, 18 | 48, 47 |
| Retried for repeating context | none (no Hy-MT2) | 0 | 0 |
| Hy-MT2 per call, median | none | 2203 ms (scored), 1358 ms (all calls) | 872 ms |
| Line shown to line translated, median | none | 47 s | 921 ms |
| FireRed decode, compute time over audio time | not scored | 1.04 | 1.46 |
| App memory, peak | not scored | 3923 MB | 2435 MB |

- The fix holds in the app. With the folder empty, the trial build loads the installed Q4_K_M on the
  CPU once and translates with it. The Hexagon library still registers `HTP0` at start (one
  `ggml-hex: device 0: HTP0` line) but opens no session.
- The CPU fallback run falls behind as the CPU build did in its short session this morning (124 s
  median there, 47 s here; one slowest call of 52 s). That is the open CPU stall (handoff item 5), not
  this fix: the load succeeded and every call that ran returned.
- With the files back, the trial loads on the NPU as before, all 33 layers on `HTP0`, with no retries.
- That second run saw fewer lines than the afternoon's (48 against 66 in 240 s) and FireRed was
  slower (1.46 of real time against 0.73). The app's cpuset was `abnormal` in five of nine samples
  (91 s to 204 s), where the afternoon run held `moderate`. No log line says why, so no cause is
  claimed. Hy-MT2 per call was also slower (872 against 689 ms).

Not measured: the CPU build (`build-translator.ps1`) with the new header; a phone without a v75 NPU;
more than one run per row; why the second run sat in the `abnormal` cpuset.

### Why the CPU build stalls out of the front: more threads than cores, 13 December 2026

The question from the sections above: why do single Hy-MT2 calls on the CPU take 19 to 159 s when the
app is out of the front, when the 8 December run held 1.6 s for ten minutes?

Method.

- Logs first. The 13 December CPU runs (`cpu-short`, `cpu-short-front`, `cpu-20min`, `cpu-20min-off`
  and `trial-fallback-fixed`, under `.local/endurance`) were bucketed by minute: Hy-MT2 calls, median
  and slowest, and FireRed compute over audio, set against the app's cpuset in the 30 s samples.
- Then an A/B on the phone, with the app not involved. The phone bench (`translator_bench`, the app's
  own `translator_core.h`), the shipped Q4_K_M, the 18 `family-zh` prompts once, run under
  `taskset 63`, which is cores 0, 1, 5 and 6, the cores of the `moderate` cpuset
  (`/dev/cpuset/moderate/cpus` reads `0-1,5-6`). Two shell busy loops on the same cores stand in for
  FireRed's two decode threads, which run near real time out of the front (0.89 to 1.09 of audio
  time). Each run was capped at 240 s. Thermal status 0 before and after. One run per row.

What the logs show.

| Run | Where the app was | Hy-MT2 per call, median by minute | Slowest calls |
| --- | --- | --- | --- |
| `cpu-short-front` | `top-app` (8 cores) in every sample | 1.0 to 1.5 s | 2.6 s |
| `cpu-20min` | `top-app` to 708 s, `moderate` from 735 s | 1.5 to 2.2 s, then 32 to 90 s | 6.8 s, then 90 s |
| `cpu-short` | background, screen on | 1.3 s, then 20 to 32 s | 45 s |
| `trial-fallback-fixed` | `moderate` in 8 of 9 samples | 1.0 s, then 30 s, then 1.2 s | 52 s |
| `cpu-20min-off` | `moderate` and `foreground` (7 cores), about once a minute | 1.6 to 2.9 s | 19 to 159 s |

- The stalls sit with the 4-core cpuset. In `cpu-20min` the same session ran clean for 12 minutes in
  front and stalled from the minute it moved to `moderate`. The screen-off run, which spent part of its
  time in `foreground` (7 cores), stalled less often than the runs that sat in `moderate`.
- FireRed was near real time in every stalled stretch (1.06 to 1.37 of audio time), and at 0.42 to
  0.85 while the app was in front.

The A/B, bench binary from 12 December (4 threads fixed).

| Llama.cpp threads | Busy threads beside it | Lines done in 240 s | Per line |
| --- | --- | --- | --- |
| 4 | 0 | 18 of 18 (39 s) | 1.0 to 2.7 s |
| 4 | 2 | 2 of 18 | 86 and 120 s |
| 3 | 2 | 4 of 18 | 24 to 90 s |
| 2 | 2 | 18 of 18 (113 s) | 3.5 to 9.6 s |

- That is the stall, reproduced without the app: 86 to 120 s a line against 159 s in the app. It
  appears as soon as llama.cpp's threads and the busy threads together outnumber the four cores, and
  not before. llama.cpp's threads wait for each other at every step of every token, so one thread
  that the scheduler has set aside holds up the other three, many times a token. With four cores
  this is a cliff, not a slope: 3 threads were as bad as 4.
- Cause, then: the app runs 4 llama.cpp threads beside FireRed's 2. In front it has 7 or 8 cores and
  that fits. Out of the front Android gives it 4, FireRed keeps 2 of them busy, and translation stalls.

Fix. `translator_core.h` now reads the cores the process may use before each translation
(`sched_getaffinity`) and sets llama.cpp's thread count to the cores left after FireRed's two, at most
the 4 asked for and at least 1 (`threadsFor`, `llama_set_n_threads`). Out of the front that is 2;
in front it stays 4. The app logs `llm threads N (M cores allowed)` each time the count changes. The
bench prints the count it used in its summary row. Rebuilt with `scripts/build-translator.ps1` (CPU).

| New bench binary, 4 threads asked for | Busy threads beside it | Lines done | Median, slowest | Threads used |
| --- | --- | --- | --- | --- |
| Cores 0, 1, 5, 6 | 2 | 18 of 18 (126 s) | 6.9 s, 15.5 s | 2 |
| All cores | 0 | 18 of 18 (24 s) | 1.3 s, 1.6 s | 4 |
| Cores 0, 1, 5, 6 | 0 | 18 of 18 (45 s) | 2.2 s, 4.6 s | 2 |

- No stall: every line returns, at 7 s rather than 2 minutes, beside two fully busy threads. In front
  nothing changes. On the 4-core set with nothing beside it, 2 threads cost about 0.2 s a line against
  the 12 December binary's 4 (2.2 s against 2.0 s median).
- 7 s a line is still too slow to keep up with speech. Two cores of which one or both may be the
  small ones are not enough for Hy-MT2 beside FireRed. The fix turns a stall into a slowdown; it does
  not make the CPU build fit for screen-off Listen. The NPU does (section "The NPU beside FireRed").

Against 8 December. Its FireRed ran at 0.37 to 0.60 of audio time for the first ten minutes, so its two
threads left room on four cores; its slowest calls (11 s at minute 10, 22 s at minute 14) came as
FireRed rose to 0.92 and 1.12. That fits the cause, but the 8 December log has no cpuset samples and
why FireRed worked harder on 13 December (file input against speakers is the obvious candidate) was
not tested, so it is not claimed.

In the app, the same evening. A CPU release APK with the new library (Android sync without
`TRANSLATER_LLM`, `assembleRelease --max-workers=4`; the library in the APK matches
`.local/translator-runtime/arm64-v8a` by hash), kept as
`.local/apk-backup/app-release-2026-12-13-2050-cpu-threads.apk`. This build carries the NPU trial code,
so the files in `translation-npu` were moved out for the run and the installed Q4_K_M loaded on the CPU
(`llm model load (cpu) ok in 1327 ms`). One 4 minute session on the test recording input
(`family-zh-loop-4min.wav`), app out of the front with the screen on over USB, the same method as the
short sessions above. Log `.local/endurance/2026-12-13-cpu-threads.log`.

| | CPU build, before (morning) | Trial build, CPU fallback, before | CPU build with the fix |
| --- | --- | --- | --- |
| `llm threads` lines | none (not logged) | none (not logged) | 4 with 8 cores, 2 with 4 from 24 s, 4 again when brought back to the front |
| Hy-MT2 per call, median | 1.3 s for 8 calls, then 26 s | 2203 ms | 2459 ms |
| Hy-MT2, slowest call | 45 s | 52 s | 13.6 s |
| Line shown to line translated, median | 93 to 158 s | 47 s | 5.0 s |
| The same, 90th percentile | not scored | not scored | 15.6 s |
| Lines in 240 s, translated by then | 66, 31 | 66, 18 | 58, 55 |
| Lines retried for repeating context | not scored | 0 | 2 |
| Thermal status, worst | 0 | 0 | 0 |

- The fix runs in the app: the first call after the app's cores fell to four logged
  `llm threads 2 (4 cores allowed)`, and no call stalled for a minute.
- Lines are still several seconds late (5.0 s median, 15.6 s at the 90th percentile). That is what the
  bench predicted for 2 threads beside FireRed.
- The app's cpuset was `moderate` from 34 s to 146 s and `abnormal` from 174 s to the end (also cores
  0, 1, 5 and 6). In those last minutes FireRed fell to 2.68 of real time and saw fewer lines (58
  against 66), and the slowest calls fell there (median 11.9 s in the fourth minute). The same
  `abnormal` slowdown was seen in the NPU run above, so it is not this build. No log line says why
  the app moves to `abnormal` or what that set limits beyond cores, so no cause is claimed.

Not measured.

- A screen-off run and a 20 minute run with the fix.
- Real FireRed beside the bench, rather than busy loops. FireRed does not use 100% of its two threads,
  so the bench rows are the worst case.
- Which cores the two threads land on, and whether 1 thread or a reserve of 1 core does better.
- The Hexagon trial library with the new header. With all layers on the NPU the CPU thread count
  matters little; its CPU fallback would get the fix once rebuilt.
- More than one run per row.

### Translation checklist, first run: Q8_0 on the NPU against Q4_K_M on the CPU, 13 December 2026

The question: does the shipped Q4_K_M, requantised to Q8_0 and run on the NPU, translate as well as
the shipped file on the CPU, in both directions? Stage 3 of `IMPROVEMENT_PLAN.md` asked for a fixed
checklist first, so that errors are counted, not read. It did not exist, so this run also builds it.

Method.

- Checklist: `config/translation-checklist.tsv`, 149 checks written by hand. Each check names one line,
  a kind (name, number, negation, kinship, dialect, meaning), a pattern the translation must contain
  and, for known literal errors, one it must not ("Mmhm" for 中中中, "packed" for 包, 只提供 for "just
  tea"). Every line also gets two automatic checks: the output is in the target language, and it does
  not repeat one of the two lines before it (the app's own verdict, `translationLeak.ts`).
- Lines: all 64 lines of `family-zh`, `family-en`, `family-casual` and `family-clean`. 34 are Chinese
  to English, 30 English to Chinese.
- Prompts: the app's own, built by `TranslationPrompt.java` through `scripts/ChecklistPrompts.java`,
  with the two earlier lines in the same language as context, as `conversationSession.ts` sends them.
  The app's retry without context is not run.
- Run: the phone bench (`translator-device-bench.ps1 -Conversation checklist -Prepared -Passes 1`),
  greedy decoding, 4 threads, the bench alone on the phone, thermal status 0 before each run. Three
  runs on the same prompts: the shipped Q4_K_M on the CPU, the requantised Q8_0
  (`hy-mt2-1.8b-q8-from-q4km`) on the NPU with all layers offloaded, and the same Q8_0 on the CPU, to
  tell the file from the backend.
- Score: `node scripts/translation-checklist.mjs score checklist ROWS.tsv ... --failures`. Rows are in
  `.local/bench/translator-device/2026-12-13-2057-*` and `2026-12-13-2058-*`.
- The checklist changed after the first scoring, the same way for all three runs. Five checks failed
  right translations in every run and were widened: "cooled down" for 凉了, 趁还热着吃 for "before it
  gets cold", 气味真棒 and 闻起来真美味 for "smells", 还不错 for "not too bad". One wrong translation
  passed: "3:30 p.m." for 三点多 ("a bit after three"); that check now rejects an exact minute. Before
  the changes the totals were 11, 10 and 10 errors.

| Direction | Kind | Checks | Q4_K_M, CPU | Q8_0, NPU | Q8_0, CPU |
| --- | --- | --- | --- | --- | --- |
| Chinese to English | name | 3 | 0 | 0 | 0 |
| | number | 15 | 1 | 2 | 2 |
| | negation | 5 | 1 | 1 | 1 |
| | kinship | 7 | 0 | 0 | 0 |
| | dialect | 3 | 0 | 0 | 0 |
| | meaning | 50 | 2 | 2 | 2 |
| | language | 34 | 0 | 0 | 0 |
| | leak | 34 | 1 | 1 | 1 |
| | all | 151 | 5 | 6 | 6 |
| English to Chinese | name, number, negation, kinship | 30 | 0 | 0 | 0 |
| | meaning | 36 | 1 | 1 | 1 |
| | language, leak | 60 | 0 | 0 | 0 |
| | all | 126 | 1 | 1 | 1 |
| Time per line, median | Chinese to English | | 1337 ms | 853 ms | 1368 ms |
| | English to Chinese | | 1413 ms | 689 ms | 1366 ms |

What it shows.

- The two files fail the same two lines, and Q8_0 fails one more.
  - `family-clean` 9 (吃不完明天接着吃。你想喝茶还是喝果汁？), all three runs: the output is the
    translation of the two lines before it. That one line fails five checks (number, two meaning,
    negation, leak). The app would see the leak and retry without context; this run does not retry.
  - `family-clean` 10, all three runs: "Just tea, please" as 请只提供茶 ("please provide only tea"),
    the literal error recorded in September.
  - Q8_0 only, on the NPU and on the CPU: 十八号下午三点多 as "At 3:30 p.m. on the 18th". Q4_K_M says
    "a little after three o'clock". Both backends give it, so it comes from the requantised file, not
    the NPU.
- English to Chinese is no worse on Q8_0: one error each, the same line.
- Outputs differ on 17 of 64 lines between Q4_K_M on the CPU and Q8_0 on the NPU, and on 9 of 64
  between Q8_0 on the NPU and on the CPU. Apart from the 3:30, the differences are wording ("meet them"
  against "pick them up", 再来 against 再回来).
- On the NPU, Q8_0 is quicker in both directions on the bench, as in the 12 and 13 December rows.
- Against the Stage 3 gate ("fewer checklist errors than Hy-MT2"), Q8_0 is not a new model, so the
  gate does not fit it well. The narrower question is whether the requantisation costs accuracy. On
  these 64 lines it cost one number error and nothing else that the checklist sees.

Not measured.

- The app's retry on the leaked line, and recognition errors in the input: these are typed lines, and
  Stage 3 says a gain must survive recognition errors.
- More than one run per row. Decoding is greedy, so each prompt has one answer per file and backend,
  but a different context could change it.
- Henan dialect has only three checks, all on `family-zh`, and all three runs pass them.
- Fluency and register. The checklist looks for named items, not for natural English or Chinese.
- One person wrote the checklist, and six checks were changed after the first scoring (above).
- Stage 3 step 2, the TranslateGemma 4B comparator, has not run.

### Q8_0 on the NPU adopted, 13 December 2026

Decision. After the checklist above, Jeremy chose to adopt the requantised Q8_0 on the NPU, with the
CPU fallback kept.

What changed.

- Hosting. The installer needs an `https` address for every file, and the requantised file had none.
  It is now public at `Jeremy8776/Hy-MT2-1.8B-Q4KM-as-Q8_0-GGUF` on Hugging Face (commit `d788e9b`),
  with Tencent's Apache 2.0 licence file unchanged and a card that says how it was made. Size and
  SHA-256 on the Hub match the tested file, and the address answers without sign-in with byte ranges,
  so the installer can resume.
- `config/translation-model.json` names that file. Its id is new (`hy-mt2-1.8b-q4km-as-q8_0`), so a
  phone with the old Q4_K_M installs the new pack; the old 1.1 GB file is not removed.
- `LlmTranslatorModule` loads the installed model with all layers on the NPU first, and on the CPU if
  that load fails or the APK carries no NPU library. The USB trial folder is gone.
- The APK ships the Hexagon build of `libtranslater_llm.so` (rebuilt with the thread fix) and
  `libggml-htp-v75.so` as an uncompressed asset. The DSP reads that library from a file, so the module
  copies it to `files/npu` and points `ADSP_LIBRARY_PATH` there. `TRANSLATER_LLM=cpu` at Android sync
  gives the CPU-only build, with no NPU asset.
- APK kept as `.local/apk-backup/app-release-2026-12-13-2129-npu-adopted.apk`.

In the app. The model was moved on the phone into the new pack folder (USB provisioning, not the
installer). One 4 minute session on the test recording input (`family-zh` looped), app out of the front
with the screen on over USB (`2026-12-13-npu-adopted`).

| Minute | FireRed compute over audio | Hy-MT2 per call, median | Calls | Retries | Line shown to translated, median | Worst |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | 0.61 | 668 ms | 16 | 0 | 684 ms | 1376 ms |
| 2 | 0.88 | 782 ms | 19 | 0 | 814 ms | 1419 ms |
| 3 | 0.82 | 648 ms | 18 | 0 | 670 ms | 1451 ms |
| 4 | 0.91 | 673 ms | 13 | 0 | 715 ms | 1361 ms |

- `llm model load (npu) ok in 3916 ms`, one NPU session, 66 of 66 lines translated.
- Peak app memory 2460 MB, thermal status 0, cpuset `moderate` in 8 of 9 samples.

Not measured: a download through the in-app installer; a phone without a v75 NPU, where the NPU load
should fail and the CPU load follow; the CPU-only build since this change; a screen-off or 20 minute
run on this APK; the room run with the microphone (handoff item 8).

### Room run on the adopted build, 13 December 2026

Method. The adopted APK, off USB, earbuds connected, Processing on app echo cancellation. Ten minutes of
`family-zh-loop-20min.wav` played through the PC speakers about 1 m from the phone, Listen with the
phone locked. One run. Timing from logcat (`2026-12-13-room-npu.log`). The session was not saved, so
the translations were read back from the conversation screen with uiautomator
(`2026-12-13-room-npu.screen.txt`), matched to `family-zh` lines by character overlap, and scored
against the Stage 3 checklist one pass of the conversation at a time (about 75 s a pass).

| Quarter | FireRed compute over audio | Hy-MT2 per call, median | Calls | Retries | Line shown to translated, median | Worst |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | 0.39 | 765 ms | 42 | 2 | 745 ms | 2442 ms |
| 2 | 0.40 | 740 ms | 44 | 0 | 757 ms | 1578 ms |
| 3 | 0.42 | 770 ms | 46 | 3 | 820 ms | 2501 ms |
| 4 | 0.45 | 764 ms | 41 | 0 | 776 ms | 1329 ms |

168 of 170 lines translated, peak memory 2457 MB, thermal status 0, battery 100% at both ends.

| Pass | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 (cut short) |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Checklist errors | 7 of 41 | 7 of 40 | 7 of 41 | 9 of 40 | 8 of 43 | 7 of 34 | 6 of 38 | 5 of 25 |

What it shows.

- Jeremy noticed the translations degrading. Per pass the error count does not rise over the ten
  minutes. Some lines did change between passes:
  - 多吃点看你瘦的 was "see how you get thin" in passes 1, 2 and 8 and "see if you lose weight" in
    passes 3 to 7. The recognised text was the same each time, so the prompt differed only in its two
    lines of context.
  - 考上哪了 was heard as 好上哪了 in passes 3, 5 and 7, and each time came out as earlier lines ("How is
    he? Everyone hasn't seen him in years. My cousin is in college this year."). The leak check did not
    catch it.
  - 三点多 became "3:30" once, in pass 6 (the Q8_0 error from the checklist).
- Most other errors start in recognition and repeat in every pass: 洛阳 heard as 郑州, 河南大学 as
  郑州大学, "Daniel" and 爸 dropped. 中中中 is rewritten to 行行行 but its translation drops it ("Then,
  let's drink tea").
- Timing holds in a real room: delay median under 0.82 s in every quarter, no slowdown.

Not measured: real speakers rather than a recording; English to Chinese; more than one run; the battery
drain (it stayed at 100%).

### Why the leak check missed 好上哪了, 13 December 2026

The check (`src/services/translationLeak.ts`) took each earlier translation on its own and called a leak
when at least 60% of that line's words came back. This leak rewords two earlier lines and merges them,
so no single line reaches 60%:

| Earlier line | Words shared |
| --- | --- |
| "He hasn't been back for several years. Yeah, everyone." | 4 of 9 |
| "With my cousin, she got into university this year." (passes 3, 5) | 4 of 9 |
| "My cousin is in college this year, along with her little sister." (pass 7) | 7 of 12 |

Fix: the check now also takes the source line. A translation is also a leak when it has more than twice
the units of its source and at least half of its distinct units come from the earlier translations. 好上哪了
is 3 units; the leak is 14 distinct words, 8 (passes 3, 5) or 11 (pass 7) of them from the context. The
app passes the source; so do the two bench scripts that replay its verdict. Replayed over all 157 lines of
the room run, the new rule flags the three leaks and nothing else. Tests: `tests/translation-leak.test.mjs`.
Not yet seen on the phone.

### Cutting at a quiet moment, 21 December 2026

Listen decodes each utterance once, and cuts it at 4 s when nobody pauses. The cut fell wherever the clock
said, often mid-word. FireRed then often returned only `<sil>` for the piece after it, and the line was lost.

Phone logs, pieces of 2 s or longer that came back as `<sil>`:

| Run | Silent |
| --- | --- |
| Room, 8 December | 49 of 281 |
| Room, 13 December | 6 of 133 |
| Silent digital input, every run of 13 December | 0 |

Desktop replay with the phone's settings (GTCRN detection copy in 100 ms frames, 0.5 s pause, 4 s window,
FireRed once per utterance), 11 saved `family-zh` room recordings from 14 to 16 September:

| Cut | Error in order | Lines lost, of 198 | Silent pieces of 1.5 s or more |
| --- | --- | --- | --- |
| At the limit (before) | 16.4% | 8 | 28 |
| At the limit, silent pieces decoded again behind 0.3 s of silence | 11.2% | 4 | 28 |
| Quietest 0.1 s of the last 0.8 s | 9.8% | 4 | 12 |
| Quietest 0.1 s of the last 1.2 s | 9.8% | 4 | 11 |
| Quietest 0.1 s of the last 1.6 s | 9.2% | 4 | 8 |
| **Last 1.2 s, and silent pieces decoded again (built)** | **9.3%** | **2** | 11 |

Before and after with the 1.2 s cut alone: clean 3.2% and 2.8%, `family-zh-casual` 25.0% and 26.4%, the 5 dB
room recording 77.3% and 76.9%. Falling back to SenseVoice for silent pieces scored 9.4%, so it is not worth a
second model in memory.

Built in `DecodeWindow.java`, `OnceDecoder.java` and `RollingRecognizer`, for models that decode once (Listen in Chinese). SenseVoice's
8 s cut in the other modes is unchanged, because it was not measured. A finishing decode that throws is now tried
once more and logged; before, that speech was dropped without a log line. Listen also shows a line whose translation
failed, as "Not translated" above the words heard, instead of hiding it.

Limits: one 18-line script, synthetic voices, desktop only. **Not yet measured on the phone.** In the next room run,
read `retried, speech found` and `still silent`, and count `silence` on `decode finish window` lines of 2 s or more.
A retry costs a second decode of that piece.

### Replying inside Listen, 21 December 2026

Hold the button in Listen, speak English, let go, and the phone says it in Chinese on its own speaker. Listen
keeps running, in one transcript. Nothing here has been measured on the phone; every figure is a desktop one.

**What happens in a press.** While held, the microphone goes to the reply and the room recogniser is fed
silence, so an open family line ends as it does at any pause. Everything the phone is saying pauses where it is
and carries on at the release. The press runs from up to 0.1 s before the button to 0.2 s after it, 60 s at most.

**Which recogniser hears the reply** (`scripts/reply-press-bench.py`; synthetic voices, 16 presses each, other
talk behind). Error, and presses that contained invented Chinese:

| Script and recogniser | Clean | 20 dB | 10 dB |
| --- | --- | --- | --- |
| `family-en`, FireRed | 1.3%, 0 | 7.1%, 1 | 44.5%, 5 |
| `family-en`, FireRed with Listen's 4 s window | 3.9%, 0 | 34.2%, 8 | 52.3%, 9 |
| `family-en`, SenseVoice detecting the language | 0.6%, 0 | 5.8%, 0 | 12.9%, 1 |
| **`family-en`, SenseVoice fixed to English (built)** | 3.2%, 0 | 3.9%, 0 | **5.8%, 0** |
| `family-en-casual`, FireRed | 1.9%, 0 | 7.7%, 3 | 37.4%, 5 |
| **`family-en-casual`, SenseVoice fixed to English (built)** | 3.2%, 0 | 4.5%, 0 | **7.1%, 0** |

A press decoded in about 0.07 s against 0.97 s. FireRed read some quiet recordings of Jeremy better, but wrote
Chinese for others. SenseVoice writes "The." or "I." for silence, so a speech check runs first: it accepted all
32 lines, also at 5% level, and refused the silent stretches. It is a second copy of the installed sentence
pack, loaded once listening has begun. No download, but more memory, not yet measured.

**The phone hearing itself.** The echo canceller does not solve this. On the four-channel S24 recordings of 14
and 15 December it reported 0 dB removed on 1316 of about 1343 level lines, and what it left was recognised as different Chinese that no
text check can match. The untouched microphone is recognised almost as spoken. So a reply is kept away from the
canceller, and its words are removed as text (`replyEcho.ts`). Eight recordings, cut as Listen cuts
(`scripts/reply-echo-bench.py`, then `.mjs`), phrases heard over a reply:

| Audio | Phrases | Passed the general echo check | Passed the reply check |
| --- | --- | --- | --- |
| **Untouched (built)** | 73 | 26 | 17, all read as people |
| After the canceller | 49 | 36 | 24, about 8 of them the phone |

The rules were chosen on these same recordings, which are Face to face and Speaker sessions, so expect worse.

**What is lost.** Family speech while the button is held. Interjections under four characters or words over a
reply, from when its speech is being made to 0.5 s after it ends. Speech the reply simply drowns out.

**Routes.** On 13 September the S24 played Chinese lines through Bluetooth headphones and English ones through
its own speaker in one session, read from Android's routed device ([Device ceiling](DEVICE_CEILING.md)). The
reply uses the same mechanism but has not been checked. Each line now logs `playback route asked X, used Y`,
sampled every 0.1 s while it plays, so a move part way shows.

**Limits.** One press is one language, yours. The screen must be on and unlocked to press (a headphone tap, below, does not need it). Without the sentence
pack or an offline voice for the other language, Listen runs as before and the screen says what is missing.

**To check on the phone**, headphones connected, media volume of the phone's own speaker up:

1. `playback route asked` and `used` both name the phone speaker for replies, headphones for the rest.
2. Ten replies in a quiet room with nobody else talking: no new Chinese line appears. `reply echo` lines count
   what was removed.
3. Someone speaks Chinese over a reply: their line is kept.
4. Hold while a headphone line plays: it stops, and carries on at the release.
5. `reply press` (time to words), `speech for reply waited`, and peak memory against the 3.9 GB of before.

### Replying through the headphones, 22 December 2026

With headphones connected in Listen, a tap opens the microphone for replies. Since the sixth build it stays open until the
next tap; builds three to five closed it at the first pause. Since the seventh build a tapped
reply on Bluetooth headphones starts on the phone's microphone and moves to theirs when the call link is up, finished phrases leave while the
wearer is still talking, and the phone says them meanwhile ("The phone talks along", below). Builds two to six kept a tapped reply on the phone's
microphone, for the reasons measured here. The room is always heard by the phone's own.

**Measured on the S24 with soundcore P30i, 22/12/2026**, on the first build (`25d1537`), where a tap opened the
headphones' microphone:

- Both recordings ran together: headphone audio filled 1.4 of 2.9 s up to 55.2 of 58.5 s of a reply.
- The headphones' microphone was ready 1.2 to 1.7 s after the reply opened (five replies).
- One button press reached the phone, "play", and opened a reply. Nothing arrived from the headphones while the link was
  up, so that reply ran to its 58 s limit. Whether they were tapped then is not known.
- The beep played at 3% of full level, for 0.04 s, and was probably never heard.

Jeremy wants the tap to be instant, both ways. So in the second build a tap no longer opened the Bluetooth link: the phone's microphone is
already recording, music mode stays up and later taps should arrive as buttons. The cost is that the phone must be near
enough to hear the wearer. The beep is louder, 0.2 s long, and comes at once.

**The second build (`96b583a`) on the S24, 22/12/2026 12:12.** Both taps arrived. The 11.4 s reply was heard by the
phone's microphone and decoded in 0.4 s. Jeremy: "i shouldnt need to tap again to get the response out and the button
should reflect what the earbud is doing in terms of the microphone".

**The wait after the reply was 0.9 s, not 4.3 s.** The log line read as "sent to the speaker" (`playback route`) is
written when playback ends. From the decode: translation 0.6 s, voice 0.3 s, then 3.0 s of Chinese being spoken, then
0.3 s to drain. Nothing there is worth changing.

**Finishing by itself (third build).** The end of speech can only be known from silence, so the question is how little
is safe. `scripts/reply-end-bench.py` measured it on the 19 replies with speech in the phone's own recordings
(15 to 22/12/2026), 13 of them long enough after the last word to compare early and late decodes.

| Silence that ends a reply | Cut inside a sentence, of 19 | After the last word, median / 90% |
| --- | --- | --- |
| 0.4 s | 2 | 0.48 / 0.88 s |
| 0.5 s | 0 | 0.58 / 0.94 s |
| **0.6 s, chosen** | 0 | 0.67 / 1.04 s |
| 0.7 s | 0 | 0.77 / 1.13 s |

- The longest pauses inside a sentence were 0.54 and 0.58 s, so 0.5 s passes with no margin. 0.6 s has little. Nineteen
  short replies by one person are few, so this figure may need to change.
- Two replies had longer gaps between sentences (2.8 and 22 s). They would now end at the first sentence.
- Decoding starts 0.3 s into a pause and is thrown away if the wearer goes on. All 13 replies compared gave the same
  words either way, so the decode costs little or nothing after the 0.6 s.
- Expected from the last word to the first Chinese: about 1.7 s (0.7 s silence, up to 0.1 s to close, 0.9 s to translate
  and make the voice). **Not measured on the phone.**

**Other people talking when the wearer stops.** Speech counts as the wearer's only within 15 dB of the loudest speech in
that reply. Real room talk from five saved Listen recordings was laid over the same replies (95 mixes at each level).
After the last word, median / 90%, at 0.6 s:

| Room below the wearer | With the 15 dB rule | Without it |
| --- | --- | --- |
| 5 dB | 1.09 / 2.07 s, all ended | 1.31 / 2.90 s, 6 of 95 not ended in 7 s |
| 10 dB | 0.74 / 1.34 s, all ended | 1.25 / 2.31 s, 2 not ended |
| 15 dB | 0.67 / 1.25 s, all ended | 0.96 / 1.89 s, all ended |

No mix was cut inside a sentence. Someone as loud at the phone as the wearer still holds the reply open. Room talk after
the tap and before the wearer speaks can be taken for the reply, and end it.

A reply never ends before 0.25 s of speech. A second tap or the button ends it at once, 8 s with nothing said closes it,
and 58 s is still the longest. A reply held with a finger never ends by itself. The decision is made in native code
(`ReplyEnd.java`), so it does not need the screen on. A tap within 0.7 s after the end is ignored, because it was meant
to finish that reply and would open another.

**The third build (`0fe518c`) on the S24, 22/12/2026 13:01.** Two tapped replies, and Jeremy: "it got confused and its
not that good". The log and the recording show two faults and one part that works.

- The first tap failed. "Can you hear me?" was said at about -48 dBFS over a -55 dBFS room. SenseVoice reads it from the
  recording, but Silero heard no speech, so the reply closed as silent after 8 s. Every reply saved before was detected,
  so the bench had not shown this.
- The second tap worked: ended by itself, words decoded in the pause, first Chinese about 1.3 s after the reply closed.
  The button showed open, working, saying, resting, each within 15 ms of the event.
- English said in the room afterwards ("microphone test", "you can't confess") was taken as Chinese. The translator
  turned two of the three lines into Chinese and they were played in his headphones. The voice match scored him 0.32 and
  0.38, "someone else".

**Fixes, fourth build (`4e18b66`), installed 22/12/2026, not tested.** The detector for replies hears a copy 12 dB louder; the recogniser and the
level rule do not. At 5 dB the failed reply was still missed, from 7 dB all 24 saved replies were heard. With 12 dB, 0.6 s
still ends a reply 0.67 / 1.21 s after the last word. The bench counts one cut: the reply with a 2.7 s gap between its two
sentences, where the louder copy hears a short sound in the gap. The cost is more false speech: in 16 minutes of a room
with no reply open, 8 s stretches with some "speech" in them went from 12 to 23 of 121 at 10 dB and 31 at 15 dB. A noise
just after the tap can therefore end a reply early (fifth build, next).

**The words overrule the detector, fifth build (`d2c426f`), used on the S24 22/12/2026 13:43.** Jeremy: if the recogniser could read the failed
reply, it was not too quiet. The detector should not have the last word, in either direction.

- While the detector has heard nobody, the reply is decoded once a second. The same two or more words twice running end
  it. It is closed as silent only when a decode at 8 s or later finds no sentence, so at about 8.3 s.
- When a pause holds no real words, the sound before it is forgotten and the reply stays open.
- SenseVoice makes words up for silence: "I." in 105 of 121 empty 8 s stretches, "." in 6, "The." in 5. One of those
  alone counts as nothing (`ReplyWords.java`). A single real word ("Okay") still needs the detector.

`scripts/reply-words-bench.py`, on the 24 saved replies and on 9 s stretches of the same recordings with no reply open:

| Case | Result |
| --- | --- |
| Replies, detector as on the phone | 24 of 24 ended with words, 0.61 / 1.17 s after the last one (median / 90%) |
| Replies, detector hearing nothing at all | 22 ended by their words, 1.23 / 2.49 s after the last one; 2 lost, both short |
| 106 stretches with no speech detected | 104 closed as silent, 2 ended with words, one of them probably really said |
| The same, detector fooled for the first second | 99 closed as silent, 7 ended early, 5 of those with words |

The bench takes decoding as instant. On the phone it adds up to about 0.4 s to an ending found by the words.
Three tapped replies in the phone log each ended by themselves and were said.

**The microphone stays open, sixth build, measured below.** Jeremy: "it should stay open till i decide to turn off
the mic". One tap opens it, the next tap or the button closes it, and nothing else does. The rules above no longer close
the microphone; they cut one reply from the next, and what was "closed as silent" is now only let go of.

- Each pause of 0.6 s sends one line. Playback is held while the wearer talks and runs in the pauses.
- While the phone says a reply, the open microphone is given silence, until 0.4 s after the last audio. Words said then
  are lost. The button is hollow and reads "Saying it in Chinese, then you can go on".
- The family was not translated while it was open. They are since 26/12/2026: see "An open microphone also hears the family".
- An open microphone hears the family too. SenseVoice fixed to English makes stray words of Chinese, so a second copy
  of the model, free to pick the language, refuses a line in the other person's language. That is another 240 MB model
  in memory; the whole app was measured with it, below. A language option for each decode exists in sherpa-onnx 2.0.2 but had no effect.
- What came before the wearer is cut off, except 1 s, or the family's talk in front decides the language.
- Level still counts: speech 15 dB below the wearer's last reply is not taken for theirs.

`scripts/reply-words-bench.py --open`, replies from 22/12/2026 and family talk from September:

| Case | Result |
| --- | --- |
| The wearer's 26 lines | 26 have words, 26 pass the language check |
| 130 lines of family Chinese | 77 give words, 0 pass the language check |
| 6 s of family talk 18 dB below, then the wearer | whole: 13 of 26 refused; from 1 s before the wearer: 0 of 26 |

Not covered: the wearer and someone else talking at the same time, and other people speaking English, which is said aloud
as if it were the wearer's.

In Listen, a line wholly in the wearer's own language is now shown as heard and is neither translated nor played. A
name inside Chinese is unaffected. Languages sharing an alphabet cannot be told apart this way and are unchanged.

**The sixth build on the S24, 22/12/2026 14:11 to 14:13**, soundcore P30i, seven lines said and played:

| Measured | Result |
| --- | --- |
| Taps | 5 of 5 opened or closed the microphone |
| Open with nobody replying | stayed open for 38 s, 30 s of it with the app not in front |
| From the end of a line being decided (0.6 s of quiet) to the first Chinese | 0.7 to 1.2 s |
| Language check model | loaded in 1.2 s, after listening began |
| Memory, whole app | 2.8 GB, peak 2.88 GB |
| Detector heard nobody, the words ended the line | 2 of 7 |

Not tested: Chinese spoken by someone else while it is open.

**Playback held while the wearer talks is the longest wait.** One line had its Chinese ready 1.3 s after it ended, but he
had gone on talking, so it was held for 6.3 s. The next line, 7 s without a pause, was only translated at its end, then
waited 2.2 s more behind the first. Jeremy: "it should start translating as i speak no? rather than waiting on a pause?"

**Why it cannot simply talk over him.** In that recording his voice is about -38 dBFS at the phone's microphone, the room
-45 and the phone's own Chinese -22 to -24. The phone is about 15 dB louder than he is. Hearing him well needs him about 10 dB above
the rest (the table of 20 and 10 dB above), so about 25 dB must be removed while both talk. Lowering playback to 35%
gives 9. The canceller has never been shown to give the rest on the S24. The saved playback channel cannot settle it: its 10 ms
frames are laid down with gaps and overlaps of about 10 samples, which spoils a fit (1 to 2 dB removed at best).

The headphones' microphone is the other way to hear him, being at his ear and not beside the speaker. Its level against the phone's
voice is not measured. It needs the call link, and whether a tap arrives while that is up is still not known.

**The phone talks along, seventh build, measured below.** Built from Jeremy's "it should start translating as i
speak":

- A tap beeps at once and the phone's microphone hears the first words. The call link is opened 0.7 s later, so that it
  does not cut off the beep. The headphones' microphone takes over between words, or at once if the phone is speaking.
- From then on replies play while he talks, and he is heard while they play. Only lines for the headphones wait, because
  music playback is suspended while the link is up. A chunk the headphones do not deliver while the phone is speaking is
  silence, never the phone's microphone.
- If their microphone does not open, or is lost, everything works as in the sixth build, except that phrases are still
  translated early.
- A finished phrase leaves while he is talking (`native/recognition/ReplyPhrases.java`). The line so far is decoded every 0.7 s. It is
  cut at a full stop, or at a comma with 6 words before it, when a word has followed and the three words before the mark were
  heard at the same moment in the decode before. The audio is cut at the quietest moment between the two words.
- Translation starts at the 0.3 s pause that already starts the decode. It is used only if the words of the finished reply are exactly
  the same. The voice is not made early.
- The next phrase's voice is made while one is being said. Further ones are joined into one utterance. The pace rises from 1.1 to at
  most 1.3. The engines' silence around each is cut to 40 ms before and 120 ms after. One voice is kept, chosen by all
  that has been heard of him.

`RollingCommit.java` was not reused whole. It needs two decodes to agree from the first word of the line, and the first
words of his lines changed with almost every decode, so nothing left early. Its word splitting is shared.

`scripts/reply-phrase-bench.py cut`, 22/12/2026. "Changed" is against one decode of the whole line, "error" against the known
words. "Run-on" is his saved replies end to end with every silence cut to 0.2 s.

| Speech | Commas | Words | First phrase before the old rule | Longest from first word to sent |
| --- | --- | --- | --- | --- |
| His 26 replies | 4 or 6 words | 0% changed, 1 line split | too short to split | |
| Run-on, 6 lines | none | 6.1% changed | 0.4 s | |
| Run-on, 6 lines | 4 words | 9.2% changed | 3.2 s | |
| Run-on, 6 lines | **6 words** | 8.2% changed | 1.8 s | |
| Synthetic, 12 lines | none | 16.1% error | 4.6 s | 9.1 s |
| Synthetic, 12 lines | 4 words | 16.1% error | 6.2 s | 5.4 s |
| Synthetic, 12 lines | **6 words** | 15.8% error | 5.8 s | 6.4 s |

The synthetic lines had 15.8% error decoded whole, so cutting added none. A phrase was sent 1.2 to 2.1 s after its last word,
decoding taken as instant. No gain came from asking for the mark twice, sending at each 0.3 s pause,
silence or earlier audio in front of each decode, or decoding every 0.5 or 1 s.

Translations were read side by side for commas after 4 words: phrases were about as good as whole lines, with a few stiff
fragments, and the errors came from recognition. One misheard word ("touch" for "told"), at a join nobody would say, gave a
rude line. The 6-word setting makes fewer, longer phrases; its translations were not read separately. Not in the bench: a line
with no mark for 9 s is cut at its widest gap between words.

**The seventh build on the S24, 22/12/2026 15:14 to 15:16**, soundcore P30i, two openings of the microphone, six
lines said in Chinese:

| Question | Answer |
| --- | --- |
| His level against the phone's Chinese, in the headphones' microphone | He is about 30 dB above it: median -25 dBFS, the phone alone -52 to -66. 10 dB was needed, so phrases stay |
| Where replies play while the link is up | The phone's speaker, all six, on the media volume (step 6 of its scale) |
| Memory | 2.98 GB, against 2.88 GB for the sixth build |
| Link up / first sound | 1.2 and 0.9 s / 0.1 s later. The headphones were in use 2.5 and 1.9 s after the tap |
| From a line being ended (0.6 s of quiet) to its Chinese being ready to play | 0.3 to 1.9 s, longest for the longest line. One then waited 0.9 s for the line before it |
| Translation ready from the 0.3 s pause | all six |
| Phrases sent while still talking | none |
| What a tap does while the link is up | Still not known. Both times the microphone was closed by the button on the screen, and no hang-up reached Android |

Four faults, and what the eighth build does (**not yet tried on a phone**):

- **After a reply the room was heard 28 dB quieter, until Listen was started again.** The room's noise went from -55 to -83
  dBFS after the first link, and stayed there. The recordings of 22/12/2026 show the same after every link of the first build and never
  in builds two to six, which opened none. The phone's log names it: Listen's recording starts on the audio path `vr-main-mic`,
  and when the link closes Android puts it back on `rec-main-mic`. The family is then hardly heard. The recording is now opened
  again 0.5 s after each link closes, and the room's gain starts afresh. To check: the noise in `TranslaterAudio`
  lines before and after a reply, and `Room microphone reopened after the headphones'`.
- **The reply went deaf as the phone began to speak.** These headphones send digital silence while their wearer says nothing, up to
  4.3 s here. After 2 s that was taken for a dead microphone, so the button showed "waiting". It now takes 20 s.
- **His longest line was not split.** 90 characters in 6 s with no mark after the second word, so its Chinese began 9 s after his first
  word. A line may now also leave before "and", "but" or "because", with 6 words before it and two after. On this line that is
  about 2.5 s sooner. The other lines were single sentences with a pause after each, which leave at the pause as before.
- **One of three Chinese lines was answered.** They were as loud as he is; who said them is not known. "你好" was read as "Yeah" and said
  aloud, the other two were refused. So was the phone's own Chinese, when the recogniser caught it. This is not fixed. The language check is unsure of single words: 2 to 3 of 13 one-word family lines pass when silence is digital, against none
  before. Asking twice, with and without the silence in front, saved one more line and cost 1 to 3 of 25 of his own words, so it
  was not done.

**Both recordings are the headphones' microphone while the link is up.** The "phone's" channel matched theirs
(correlation 0.92 to 0.98, 0.11 s earlier), with the same digital silence. So the phone's microphone cannot stand in for theirs on the
S24, the room is not heard at all meanwhile, and both halves of `reply levels` describe the headphones.

`scripts/reply-phrase-bench.py cut`, commas at 6 words, with this recording added:

| Lines with no mark | His run-on lines, changed | Longest from first word to sent | Synthetic, error |
| --- | --- | --- | --- |
| Cut after 9 s (seventh build) | 12.0% | 8.2 s | 15.8% |
| **Also before "and", "but", "because"** | 12.7% | 7.4 s | 15.8% |
| Cut after 6 s | 16.9% | 6.6 s | 15.8% |
| Cut after 4.5 s | 18.3% | 6.3 s | 15.8% |

Only one of his real lines and one run-on line were split by the new rule, so this is thin evidence.

What was logged for the two questions the phone had to answer:

- **His level against the phone's in the headphones' microphone.** `reply levels` at close gives dBFS at 10, 50 and 90% of the
  reads, for each microphone, for him, for the phone talking and for nobody. He needs to be about 10 dB above. While the phone talks he may be talking
  too, so the 10% figure is the phone alone. If he is not, phrases go back to pauses and the rest stays.
- **What a tap does while the link is up.** Expected: `closed by the headphones`, which closes the microphone. The button on the screen always does.

A saved recording now carries the headphones' microphone on channel 2 while it is in use, so the first can be measured on the
desktop too.

**The button.** In code, a tapped reply already filled the button and read "Tap to say it in Chinese", which does not say
that the microphone is open. Jeremy's words were that it "doesn't reflect anything"; what the screen really drew was not
recorded, so a second cause is not ruled out. It now reads "Microphone open, speak now" (filled), "Getting your words…",
"Saying it in Chinese…", then "Hold to reply in Chinese". Each change is logged after the screen has it, as
`reply button shows open`, `working`, `saying` or `resting`. The status line says "Hearing you, not the room" meanwhile.

**What Android does**, read in its documentation, its source (AOSP main) and the S24's own audio policy dump:

| Question | Answer | Basis |
| --- | --- | --- |
| Bluetooth microphone | Needs a call-type link, opened with `setCommunicationDevice`. It is up some time after the call returns | Documentation, source |
| Translations while that link is up | Music-quality playback is suspended until the link closes | Source |
| Both microphones at once | The S24 lists one ordinary recording and one call-type recording open together. Two ordinary ones would take turns | S24 policy dump |
| Will the S24 really run both | It runs both, but while the link is up both are the headphones' microphone | Measured, seventh build |
| Call-type recording outside a call | Silent on the S24, so the phone is put in communication mode for the reply | [Device ceiling](DEVICE_CEILING.md) |
| Wired and USB headsets | No link and no playback suspension | Source |
| Who gets a tap | The app with a media session that played audio last, whatever the screen is doing | Documentation, source |
| A tap while the headphone microphone is open | The headphones think they are in a call, so Android treats it as hanging up. No button event arrives: the link closes | Source |
| JavaScript timers with the app not in front | They stop | React Native source |

**What was built from that.**

- Lines for the headphones are paused during a reply, so losing music quality costs no translation. It carries on once the
  link has closed, 2.5 s after the release at the latest.
- The phone's microphone records the whole reply as well. Each 0.1 s uses headphone audio when there is some and the
  phone's when there is not. So the link's opening delay should not lose the first words, and unplugging should not
  lose the rest.
- While a reply is open the Chinese recogniser is still fed silence, as before. The phone hears the wearer's English
  too, and would turn it into invented Chinese. Family speech during a reply is still lost.
- A link that closes while the headphones stay connected counts as the finishing tap. If they have gone, the reply
  stays open on the phone's microphone and the screen says so.
- Play, pause, play/pause and the wired button all mean "tap". Next and previous are left alone. A second signal within
  0.7 s is the same tap.
- A tapped microphone stays open, as above. One beep in the headphones: speak now. Two beeps: their microphone did not open and the phone is being used.
- A tapped microphone has no time limit. A reply held with a finger closes at 58 s, counted in native code.

**Limits.**

- A pause of more than about 0.6 s ends a line, and a finished phrase ends one without a pause. What is said after it is a new line, translated separately. For a
  longer thought, hold the button.
- If another app starts playing after Listen last spoke, that app gets the taps until Listen speaks again. Listen does
  not pause it.
- Headphones that send "pause" when taken out of the ear can open or close the microphone. Since the sixth build
  nothing closes a false start but the wearer.
- Headphones whose taps are set to something else, such as an assistant, never send a tap to the app.
- The change from one microphone to the other can repeat or drop a fraction of a syllable.
- Bluetooth LE headphones use a different call control. Whether a tap closes their link is not known.
- While the phone talks over him and his own words are mixed with its Chinese, the language check may refuse a line of his. Not measured.
- Hearing aids and headphones without a microphone reply through the phone's.

**To read on the phone** (`adb logcat -s TranslaterTiming ReactNativeJS`): `reply phrase … still talking`, `reply translated in the pause`, `reply levels`, `headphone button`, `reply control: spoken`,
`reply press … decoded in the pause, microphone still open`, `reply left out: said in the other language`, `reply button shows`, and
`reply headphone microphone type 7: link X ms, first sound Y ms later, used Z ms`. Type 7 is Bluetooth. `used` near the
length of the reply means the headphones really heard it. `Room microphone ended, reopening` under `TranslaterAudio`
means the two recordings did not live together.

Sources: Android [sharing audio input](https://developer.android.com/media/platform/sharing-audio-input),
[audio manager guide](https://developer.android.com/develop/connectivity/bluetooth/ble-audio/audio-manager),
[media buttons](https://developer.android.com/media/legacy/media-buttons); AOSP `AudioDeviceBroker`, `BtHelper`,
`AudioPolicyManager`, `AudioPolicyService`, `MediaSessionStack`, `HeadsetSystemInterface`, `HeadsetStateMachine`.

### An open microphone also hears the family, 26 December 2026

In a live test on 23/12/2026 a family sentence said twice was lost both times, because the wearer's tapped microphone was
open and the language check threw it away. Now what an open microphone hears also goes to Listen's own recogniser.

- **Which words are whose.** Each piece goes through the reply's language check first. Only pieces in the other
  person's language are decoded and translated; the rest is the wearer, and the reply has it. The check is needed
  because FireRed also writes English. If its model is not loaded yet, the family is not heard, as before.
- **The phone's own Chinese.** It is recognised, then removed by its words, like any reply Listen hears.
- **Hearing it.** The microphone's call link silences music playback, so headphone lines used to wait until it was
  closed. They now go over that link, at call quality (`PlaybackPath.java`). The line stays silent until Android reports
  that the link plays in the headphones, and stops before the link closes, so it should never come out of the phone.
- **The headphones hearing themselves.** A reply that is mostly the line playing in the headphones is left out.

Bench, on the headphone audio of two sessions (22 and 23/12/2026), cut and checked as the phone does, with FireRed and the
real echo filter: every English piece was skipped, all five pieces of the phone's own voice were removed, and both
lost sentences came out in Chinese. The rules were written with these recordings in view, so expect worse.

**Not tried on the phone:** anything about the headphones' sound over the call link. A held button is as it was.

### Face to face waits for a gap and tells its own voice, 26 December 2026

In the same live test Face to face made 21 translations and said 2 of them in full. 11 were dropped because someone was
talking when they were ready, and 8 were stopped part way, at least 2 of those by the phone's own voice.

**Lines wait.** A line ready while someone talks waits for a gap, and lines that wait are said together. One is dropped
only when its reader has spoken since, or after 12 s. Captions never wait. Replayed against the talking in that
recording: 20 of 21 said in 11 goes, waiting a median 3.0 s and at worst 8.9 s, and over people for about 11 of 31 s, since nobody
in the recording was waiting for the phone. This is a simulation, not a trial.

**Its own voice.** The echo canceller needs up to a second to settle after each line starts. Of 28 recorded
lines with nobody talking, the detector heard the phone for over half a second in 10. What did not separate the phone
from a person:

- Matching the waveform with what was played: a median 0.21 for the phone alone and 0.19 to 0.21 with a person added.
- The words: 22 of 37 pieces of the phone's own voice did not match what it was saying ("I.", "Okay.").

What does is a pause. After 0.5 s of talking over a line the line pauses, and the phone cannot hear itself while it is
silent. In those recordings the detector then cleared within 0.74 s. If it clears within 1 s the line goes on from the
same place, at full level; words heard over it are shown and never said back. If not, it is a person: the line stops, and is
said once more at the next gap unless they answered it.

**Limits.**

- A line the phone hears itself say has one gap in it, of about half a second.
- Someone who says a few words over a line and stops just as it pauses is taken for the phone. Their words are shown, not said.
- Sounds of its own voice shorter than half a second are not caught, and can still come back as a short false line.

**To read on the phone:** `speech carried on`, `speech stopped`, `speech dropped`, `speech skipped`, `open microphone
heard … in the other language`, `playback moved to the call link`, `playback waits`.

### Speaker mode removed, 21 December 2026

Speaker mode (Hold to talk and Open mic) is gone. The app has Listen, Face to face and Type. Jeremy's reason: it was
meant as a live translator for ordering, and Listen's reply button now covers that. Its measurements in
[simultaneous translation research](SIMULTANEOUS_TRANSLATION_RESEARCH.md) stay as history.

**What is lost.** Hands-free speaking, and choosing either language per press. A reply is not live interpreting:
nothing is said until the button is let go, and it hears only the wearer's own language.

**Replying without headphones.** Read in the code, not tried on the phone: nothing on the reply path asks for them.
A reply always chooses the phone speaker. Family lines are then shown and not spoken.

**A saved Speaker conversation** opens in Face to face. There is one saved conversation, so the next one in any mode
replaces it, as before. The mode itself was never saved, so the app always opens in Listen.

## Build order

Each step is measured on the replay bench before the phone, so improvements stay attributable.

1. Reference echo cancellation and `AudioTrack` playback (largest measured fault, no new model).
2. Rolling recognition with agreement commits (bench first, then native).
3. Clause-by-clause speech scheduler.
4. Contextual clause translation; HY-MT1.5 comparison after the licence check.
5. Dialect recogniser comparison (Qwen3-ASR, FunASR-Nano) on real family recordings.

## Risks

- AEC3 needs accurate delay between our playback and the microphone; Android output latency varies by route. The reference must be aligned from measured timestamps, not assumed.
- Rolling re-decode can flip words at the window edge; agreement commits trade a little delay for stability.
- Speaking clauses early can commit a translation the rest of the sentence contradicts (Chinese and English order differently). Stable-prefix translation limits this; the measured error rate decides the clause policy.
- Synthetic voices from one desktop speaker are not a family dinner. A 97% script score is a regression bar, not proof of live quality.

## Sources

1. MacRumors. [iOS 26: Use Live Translation With AirPods](https://www.macrumors.com/how-to/ios-26-use-live-translation-with-airpods/).
2. Alibaba Electronics. [How do AirPods translate languages](https://electronics.alibaba.com/question/airpods-live-translation-which-models-work-how-to-use-it). Latency figures as reported there.
3. Android Authority. [Pixel 10 translates your calls and mimics your voice](https://www.androidauthority.com/pixel-10-live-translate-3588125/).
4. LiveLingo. [Samsung Interpreter app guide (2026)](https://www.livelingo.io/guides/samsung-interpreter-app).
5. MarkTechPost. [Qwen3.5-LiveTranslate-Flash](https://www.marktechpost.com/2026/05/20/alibaba-qwen-team-introduces-qwen3-5-livetranslate-flash-real-time-multimodal-interpretation-across-60-languages-at-2-8-second-latency/). 20 May 2026.
6. Timekettle. [W4 bone conduction](https://www.timekettle.co/blogs/tips-and-tricks/how-timekettle-w4-achieves-98-translation-accuracy-with-bone-conduction-technology). Vendor claims.
7. Macháček, Dabre and Bojar. [Turning Whisper into Real-Time Transcription System](https://arxiv.org/abs/2307.14743). 2023.
8. [Do LLMs Need Architectural Changes for Simultaneous Speech Translation?](https://arxiv.org/abs/2607.13158) July 2026.
9. [AlignAtt4LLM at IWSLT 2026](https://arxiv.org/pdf/2606.03967).
10. [Dynamic Lagging for Simultaneous Translation](https://arxiv.org/html/2609.05799). September 2026.
11. [Hierarchical Policy Optimization for Simultaneous Translation of Unbounded Speech](https://arxiv.org/pdf/2604.21045). April 2026.
12. [Self-Speculative Biased Decoding for Faster Re-translation](https://arxiv.org/html/2509.21740).
13. [Next-Turn: Duration-Aware Streaming Endpoint Detection](https://arxiv.org/pdf/2606.18094). June 2026.
14. [Phoenix-VAD: Streaming Semantic Endpoint Detection](https://arxiv.org/html/2509.20410).
15. k2-fsa. [Qwen3-ASR in sherpa-onnx](https://k2-fsa.github.io/sherpa/onnx/qwen3-asr/index.html).
16. k2-fsa. [FunASR Nano in sherpa-onnx](https://k2-fsa.github.io/sherpa/onnx/funasr-nano/index.html).
17. k2-fsa. [sherpa-onnx releases](https://github.com/k2-fsa/sherpa-onnx/releases). v1.13.8, 10 September 2026.
18. Tencent. [HY-MT1.5-1.8B model card](https://huggingface.co/tencent/HY-MT1.5-1.8B).
19. MarkTechPost. [Tencent HY-MT1.5](https://www.marktechpost.com/2026/01/04/tencent-researchers-release-tencent-hy-mt1-5-a-new-translation-models-featuring-1-8b-and-7b-models-designed-for-seamless-on-device-and-cloud-deployment/). 4 January 2026.
20. Google. [Gemma audio understanding](https://ai.google.dev/gemma/docs/capabilities/audio).
21. freedesktop.org. [webrtc-audio-processing](https://gitlab.freedesktop.org/pulseaudio/webrtc-audio-processing/).
22. [EchoFree: ultra lightweight neural acoustic echo cancellation](https://arxiv.org/abs/2508.06271). 2025.
23. k2-fsa. [Kokoro TTS models](https://k2-fsa.github.io/sherpa/onnx/tts/pretrained_models/kokoro.html).
