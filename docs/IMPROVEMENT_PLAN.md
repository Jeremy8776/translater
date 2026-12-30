# Improvement plan: from prototype to a usable interpreter

8 December 2026. Scope for the next phase, written against the [product contract](PRODUCT_INTENT.md)
and the measured record in [Fluid interpretation](FLUID_INTERPRETATION.md),
[Device ceiling](DEVICE_CEILING.md) and the [research report](AMBIENT_INTERPRETER_RESEARCH.md).
Nothing here changes the contract. It orders the remaining work by what the measurements say is
limiting the product, and states what each step must prove before it ships.

## Where the product actually stands

Listen (Chinese to English, one way, offline) works. The pipeline is not the limit:

| | Measured |
| --- | --- |
| Silent digital input, `family-zh` | 4% error, screen entries a median 2.1 s after each line |
| Live room, 12 to 17 dB at the microphone | 8 to 11% error |
| Live room, 7 to 11 dB | 19% |
| Live room, about 5 dB | 75%, 10 of 18 lines produced nothing |
| Same 5 dB audio fed in digitally, without the room | 22% |

**The operating envelope is the product problem.** Listen is reliable above about 12 dB at the
microphone and collapses below about 7 dB. A phone on a dinner table, two metres from a soft,
fast, reverberant dialect speaker, lives in that collapse. Every model comparison so far has moved
error by a few points inside the envelope; the room moves it by 50.

Three further things stand between this and the dinner it was built for, none of them model quality:
a session ends when the screen sleeps or any dialog appears, two-way mode has never been measured with
the Listen gains, and no real family speech has ever been scored.

## The six frontiers, in order

Each stage states the lever, the evidence for it, the gate it must pass, and what would disqualify it.
Stages 1, 2 and 3 are independent of each other and can run in parallel; 4 depends on 1.

---

### Stage 0: runtime and hygiene (runtime done 8 December 2026)

**Result.** The pin moved to 2.0.2 and the gate passed on `family-zh`, silent digital input, over two
runs: recognition unchanged at 4%, FireRed finish decodes a median 915 to 932 ms against 1271 ms
(measured faster after the upgrade, cause not isolated: there was no same-day A/B against 1.13.7),
screen entries finishing a median 1.8 to 1.9 s after each line against 2.1 s, worst case 3.8 to 3.9 s
against 4.9 s, nothing lost. The half of the lever that mattered most did not survive contact: the
published AAR has no QNN libraries and no `QnnConfig`, and no QNN export of SenseVoice or FireRed is
published, so the NPU stays unused and the CPU contention stays. Reaching it would mean Qualcomm's
QNN SDK in the APK plus compiling the models ourselves, which is a project, not a pin. Still to run on
2.0.2: `family-zh-casual`, `family-en` and a live room. Detail in
[Fluid interpretation](FLUID_INTERPRETATION.md).

**Translation off the CPU, 12 December 2026.** The other half of the contention is Hy-MT2. Its Adreno
GPU route was measured and rejected: llama.cpp's tuned OpenCL kernels crash the S24's driver and the
generic ones run at half the CPU's speed. Detail and the bench in
[Fluid interpretation](FLUID_INTERPRETATION.md).

**Hexagon NPU, 12 December 2026: measured, and it works.** llama.cpp's Hexagon backend loads on the
retail S24 from an adb shell. It cannot run the shipped Q4_K_M file (those weights stay on the CPU, 4.6 s
a line) and a Q4_0 requantise translates badly, but Tencent's own Q8_0 file runs whole on the NPU: 919
to 937 ms a line against 1044 to 1291 ms for what ships, with about a twentieth of the CPU time, and
1092 ms against 2044 ms when a second translation loads the CPU beside it. The cost is a 1.9 GB file
and about 0.9 GB more memory. It also loads and translates inside the installed app, as a trial that
needs files pushed over USB. A normal build is unchanged: `GPU_LAYERS` stays 0 until the open checks
pass (FireRed beside it, a long run, memory with every model loaded). Detail in
[Fluid interpretation](FLUID_INTERPRETATION.md), section "Hy-MT2 on the Hexagon NPU".

**The NPU beside FireRed and over 20 minutes, 13 December 2026: it holds.** Listen on the app's file
input, the same `family-zh` loop for both builds, screen off, one run each. With Q8_0 on the NPU the
line shown to line translated median was 1.05 to 1.07 s in every quarter of 20 minutes (Hy-MT2 843 to
906 ms a call, 366 of 367 lines translated, thermal status up to 2). The CPU build on the same audio
was a median 71 to 107 s behind in three quarters of four, with single calls stalling for up to 159 s,
and it returns to 1.2 to 1.5 s a call when the app is in front. Out of the front the app is held to
cores 0, 1, 5 and 6. Phone-wide free memory was about 1.0 GB lower on the NPU (lowest 1.48 GB of
11 GB). Two findings stand in the way of adopting it: Q8_0 on the NPU repeated its context and was
retried without it on 145 of 367 lines against 17 of 361, and the trial build cannot fall back to the
CPU (every load fails without the pushed NPU library). Also open: today's CPU build is far worse with
the screen off than the 8 December run was, and the cause is not known. Nothing is adopted;
`GPU_LAYERS` stays 0. Detail in [Fluid interpretation](FLUID_INTERPRETATION.md), section "The NPU
beside FireRed and over 20 minutes". The context repeats were then traced to the Q8_0 file and not the NPU: on the
phone bench with the app's prompt Q8_0 repeats on 22 of 66 clauses on the CPU and 25 on the NPU, Q4_K_M
on 3 and 3, and the two files do not hold the same weights (section "Why Q8_0 repeats its context"). The shipped Q4_K_M requantised to Q8_0 keeps the shipped
weights in a format the NPU runs: 0 of 367 lines retried in a 20 minute screen-off run, line delay
about 0.77 s in every quarter. The CPU fallback is fixed and verified in the app the same evening:
with the NPU folder empty, the rebuilt trial build loads the installed Q4_K_M on the CPU once and
translates with it (44 calls, no failed loads, against 69 failed loads before), and with the files in
place it loads on the NPU with no retries (section "CPU fallback in the Hexagon build"). Still not
adopted.
The CPU stall out of the front is found the same evening: out of the front Android gives the app 4
cores (0, 1, 5, 6), FireRed keeps 2 of them busy, and 4 llama.cpp threads that wait for each other at
every step then stall. On the phone bench, 4 threads beside two busy threads on those cores managed 2
of 18 lines in 240 s (86 and 120 s each); 2 threads did all 18. `translator_core.h` now sizes the
thread count per call to the cores allowed less FireRed's two (2 out of the front, 4 in front): every
line returns, at a 6.9 s median, so the stall is gone but the CPU build still cannot keep up out of
the front. In the app (one 4 minute background session) the slowest call fell from 45 to 52 s to
13.6 s and the line delay median from 47 to 158 s to 5.0 s; still too slow for Listen out of the front
on the CPU (section "Why the CPU build stalls out of the front").

**Adopted, 13 December 2026.** After the Stage 3 checklist (one extra number error, English to Chinese
level) Jeremy said yes. The manifest installs the requantised Q8_0 from
`Jeremy8776/Hy-MT2-1.8B-Q4KM-as-Q8_0-GGUF` on Hugging Face, the APK ships the Hexagon library and the
NPU-side library, and the model loads on the NPU first and on the CPU if that fails. In the app, one
4 minute background session: loaded on the NPU, 66 of 66 lines translated, no retries, line delay
median 0.67 to 0.81 s a minute. Section "Q8_0 on the NPU adopted".

The original case, as written before the measurement:

**Lever.** The app pins sherpa-onnx 1.13.7. Upstream is 2.0.2 (19 November 2026). Between them:
C++ QNN runtimes so SenseVoice can run on the S24's Hexagon NPU instead of the CPU it currently
shares with Hy-MT2, QNN context binaries for faster startup, FireRedASR2 dynamic KV cache in the
offline recogniser, the Qwen3-ASR hotword fix (sherpa-onnx #3907, merged 31 August 2026, which
1.13.7 predates), and onnxruntime 1.27.

**Why it matters.** CPU contention is already measured, not theoretical: six llama.cpp threads made
translation 2.3 times slower than four because FireRed decodes beside it, and the phone scores 43%
on audio the desktop scores 36% with the same settings. Moving recognition off the CPU is the one
change that helps recognition and translation at once. The NPU is unused entirely.

**Gate.** `prepare-recognition-runtime.ps1` pins and verifies the new AAR; the regression scripts
(`family-zh`, `family-zh-casual`, `family-en`, silent digital input) score within run-to-run noise;
FireRed decode time and SenseVoice RTF are reported before and after; peak memory does not rise.

**Disqualified if** the AAR breaks the ARM64-only packaging, QNN is unavailable for the models we
actually run, or any regression script moves more than a couple of points.

Also in this stage, because it cost almost nothing: [src/README.md](../src/README.md) described
Talk/Turns and `cloudTranslationService.ts`, both gone. It was rewritten against the real `src/` tree
on 8 December 2026. (An earlier draft said translation retries were not logged; they are, as
`no context` on the timing line, since 16 September.)

---

### Stage 1: hear the room (the real accuracy work)

Capture first, because a better model cannot recover words the single channel never carried. Then
detection (1d), which the record says is most of the loss on hard audio and which costs only a bench
run. The dialect model (1b) is closed. Names (1c) are cheap and independent.

#### 1a. Capture: use the microphones the phone already has

The app records one processed `VOICE_RECOGNITION` channel and gains it. The S24 has several
microphones and the existing probe already tests channel independence per device. Three things to
measure on the bench and then on the phone:

- Stereo or multi-channel capture where the channels are genuinely independent, then the simplest
  front end that uses the difference: pick the better channel per utterance, then delay-and-sum
  towards the active talker. Independent channels are also the only route to direction cues later.
- `setPreferredMicrophoneDirection` and `setPreferredMicrophoneFieldDimension` (API 29+), which ask
  the platform for directionality without needing raw channels. Cheap to try, may do nothing on this
  handset, and that is a result worth having.
- Placement as a product feature, not advice: the measurements say a phone on the table beats a phone
  in a pocket by more than any model swap. Listen should say when the room is too quiet for it, which
  it does, and should also say when the signal is good enough to expect sense.

**Gate.** On the same room script at the same speaker volume: signal-to-noise at the microphone
improves, and recognition in order improves, both read from the app's own level line. A front end
that sounds better but recognises worse is rejected, as GTCRN already was twice.

**Disqualified if** the S24 reports stereo but duplicates one microphone, which the probe will say,
or if beamforming gains vanish once the talker moves.

#### 1b. Dialect: Dolphin-CN-Dialect, measured and rejected on 8 December 2026

**Benched before anything was built, and it lost.** On the same perfect line cuts and scorer:
across the table 50% against FireRed's 26% and SenseVoice's 39%; clean 9% against 3% and 8%. The
rejection stands on accuracy alone. An earlier draft also called it too slow; that was timed with
other jobs running and is withdrawn. Re-timed alone on the desktop it decodes at RTF 0.165, which is
not slower than FireRed, and its phone speed is unknown because no ONNX export or Android runtime
was tried. Forcing the region token changed nothing. Hotword biasing does engage (two of 18 lines
change with the two-stage filter off) but does not repair the dialect word. Only
`small.cn.streaming` was tested; the non-streaming `small.cn` checkpoint, which is probably what the
paper's Henan figure describes, was not. That is an open caveat, not a reopened stage. The full record, including the new
`scripts/lines-bench.py` harness and why the generator's own line clips could not measure this, is in
[Fluid interpretation](FLUID_INTERPRETATION.md). No arm64 ggml runtime is justified.

What survives: the recurring errors are homophone-shaped, and sherpa-onnx's FireRed path already
accepts a homophone replacer (`hr_dict_dir`, `hr_lexicon`, `hr_rule_fsts`), so Stage 1c's repair
belongs in the recogniser rather than in JavaScript. And the question Dolphin was fetched to answer is
now explicitly Stage 6's: its published Henan figures are for real speech, which this project does not
yet have.

The original case, kept because it is the template for the next candidate:



This was ruled out in September for a packaging reason that no longer holds. The 0.4B checkpoint has
the dialect accuracy the family needs and was then a 1.78 GB PyTorch file with no export. There is
now a verified GGUF conversion of `dolphin-cn-dialect-small-streaming`: 258 MB at Q4_K, 443 MB at
Q8_0, checked stage by stage against the upstream package (fbank, subsampling, every encoder block,
encoder output, CTC log-probs, final text) with transcripts identical to upstream, and 13 of 15
in-domain clips identical to F16 after quantisation, Henan among them. It runs under CrispASR, a
whisper.cpp fork with a CMake Android NDK cross-compile script, a shared `libcrispasr.so` and a C
ABI in `include/crispasr.h`, MIT licensed.

Published Henan character error, from the paper's table: 3.31% for 0.4B against 16.34% for
SenseVoice-S. FireRedASR2's own report gives 11.67% across 19 dialect and accent sets. The app's
measured dialect failures are exactly this: 恁都饿了吧 as 那都过里吧, 得劲不得劲 as 得接不得接.

**Why it is more than accuracy.** FireRed costs 1.23 GB on disk, 3.86 to 4.06 GB peak memory and a
median 1.3 s per decode, which is most of why Listen entries land about 2 s later than SenseVoice's.
A 258 to 443 MB recogniser with a CTC prefix beam plus attention rescoring could plausibly be both
better on dialect and faster, and it would free the memory that two-way mode and any second model
need.

**Sequence, strictly.** Desktop bench first, against FireRed on the same audio and scorer:
`family-zh`, `family-zh-casual`, and the saved room recordings, including decode time charged at
phone speed. Only if it wins there, build `libcrispasr.so` for arm64 and run it as a developer
candidate exactly as FireRed and Qwen3-ASR were, with memory and decode time logged, before it
becomes a pack.

**Disqualified if** it is slower than FireRed per utterance on the phone, if its Chinese gain does
not survive the room recordings, or if the English side degrades. It is a Chinese-only model: English
stays with SenseVoice, as FireRed already does.

#### 1c. Names and kinship terms, repaired in the recogniser

The visitor's English name comes back as jerry美 and 小雨 as "It's down"; the clean bench adds 得金 for 得劲, 车站见 for
车站接 and 哪了 for 哪儿了. All of them are homophone substitutions, and sherpa-onnx's
`from_fire_red_asr` already takes a homophone replacer (`hr_dict_dir`, `hr_lexicon`, `hr_rule_fsts`)
plus `rule_fsts`, so a household dictionary of names, kinship terms and place names belongs there, in
the recogniser, at no runtime cost. Anything that cannot be expressed as a rule falls back to a repair
pass counted through [`textSegments.ts`](../src/services/textSegments.ts). The dialect rewrite in
[`TranslationPrompt`](../native/translate/TranslationPrompt.java) is the precedent for the principle:
edit what the translator reads, never the words on screen.

**Gate.** Every scripted name and kinship term survives a clean run; no repair fires on a line that
did not contain its trigger.

#### 1d. Detection: A/B a second detector on the recordings already saved

The record says detection, not the recogniser, is most of the loss on hard audio: the same FireRed
decode went from 38% to 26% only by detecting on the denoised copy. This plan had not considered a
different detector. The app uses Silero through `SileroVadModelConfig`. Both the sherpa-onnx Python
1.13.7 package and the 2.0.2 AAR also expose `TenVadModelConfig` (checked in `classes.jar` on
8 December 2026), so TEN VAD needs no new runtime, only its model file.

**Work.** Give the replay benches a detector choice ([`replay-recognition.py`](../scripts/replay-recognition.py)
and [`rolling-recognition.py`](../scripts/rolling-recognition.py), whose `--detector` today offers
only `silero` and `hybrid`). Run TEN VAD against Silero on the existing recordings and scripts with
the phone's settings: detection on the GTCRN copy, 0.5 s pause, 4 s window, FireRed decoded once per
utterance. Desktop only, no new audio.

**Gate.** Across-the-table and the saved room recordings improve in conversation order, clean Chinese
and English do not get worse, and entries do not land later. Only then does it go to the phone, where
the level gate already showed that a desktop detection win can lose.

**Disqualified if** the gain is inside run-to-run noise, or it holds utterances open through turn
gaps as the level gate did.

**Update, 22 December 2026: test FireRedVAD first, not TEN VAD.** FireRedVAD is Apache 2.0 and 2.3 MB, and sherpa-onnx
merged support on 10 December, after 2.0.4. TEN VAD's licence bars uses that compete with Agora.
**Desktop result: passes.** On 11 room recordings text arrives 0.49 s sooner on average, error is 9.5% against 10.5%
(inside the noise) and clean speech is unchanged. Next: the sherpa-onnx release that carries it, then the phone. Evenly levelled audio, echo removal, added silence and starting the decode early were measured on the same
recordings and rejected. Record: [`TRANSLATION_TECH_RESEARCH_2026-12.md`](TRANSLATION_TECH_RESEARCH_2026-12.md).

---

### Stage 2: survive a real dinner

None of this is accuracy, and all of it is why the app cannot be used yet.

**Built 8 December 2026, not yet run on the phone.** Background listening: a microphone foreground
service (`ListeningService`) with a notification and a Stop action, started at Start; Listen releases
the display once listening, Face to face keeps it. Wearer self-exclusion: Settings, "Your voice",
teaches a voiceprint from four read sentences, and Listen shows a confidently matched line without
playing it. Code tests only (281 pass). Unmeasured: whether the S24 keeps capture alive screen-off
for 20 minutes, and whether the 0.72 match threshold separates the developer from the family at table
distance; each comparison logs `voice match <score>` so the threshold can be set from evidence.

**Built later on 8 December 2026, also not yet run on the phone.** Code tests only (296 pass).

- *The transcript outlives its session.* The last conversation is written to one file in the app's
  private documents folder (`transcriptStore.ts`), about a second after each change, at Stop and
  whenever the app leaves the foreground. It comes back when the same mode and language pair is
  opened again, including after the app is killed. Clear conversation deletes it. A line that was
  still translating when the app died is kept as failed, so Listen hides it, as it hides any failed
  line. This is the first conversation text the app stores: it stays on the phone, there is only
  ever one, and it is not encrypted beyond Android's own app sandbox.
- *Start no longer hashes the streaming pack every time.* The code showed each start reading all
  198 MB of the streaming pack through SHA-256 before loading anything. A start now hashes only when
  the files differ from what last passed (`VerifiedStamp`: pack id, and each file's name, size,
  modification time and pinned hash). The Local speech test still hashes in full. How much time
  this saves is not measured: the `start verify` line now says `hashed` or `unchanged, not hashed`,
  so the first two starts after installing the build give the figure. The model loads themselves
  are unchanged, and nothing here says which part of a start is the slow one. See "Start-up: what
  to capture" below.
- *The endurance run has its logs.* Once a minute and at the end, the recogniser writes an
  `endurance` line (audio behind, memory and its peak, thermal status, battery, whether the app is
  in front, whether the background service is held, sentences). The service logs when it goes on
  and off. JavaScript logs each time the app leaves the foreground and whether listening carried
  on, each capture renewal with a running count, and one line when the conversation ends. The
  checklist is below.

- **Background listening.** A microphone foreground service with a visible notification. Today
  `SherpaRecognizerModule.onHostPause` and the `AppState` listener stop capture whenever the app is
  not in front, so the screen sleeping, a Bluetooth pairing popup or glancing at a message ends the
  conversation. The display-on hold is a workaround, not an answer.
- **Endurance.** A 20 minute session with memory, thermals and battery sampled, which the contract's
  gate E requires and nothing has measured. Peak is near 3.9 GB today.
- **Memory headroom.** Neither route is available today. A smaller recogniser was Stage 1b's hope,
  and 1b is closed. Hy-MT2 at 2 bits (601 MB against 1.13 GB) is still blocked on kernels that
  llama.cpp has not merged. An earlier draft of this plan said llama.cpp merged an official Q2_0 CPU
  format in July 2026; that was not verified and is withdrawn. Checked with `gh` on 8 December 2026:
  PR #19357 ("add int2 quantization and kleidiai sme2 kernels") is open, last updated 28 July 2026,
  and PR #22836 ("STQ1_0 ternary quantization with ARM NEON vec_dot kernel") is open, last updated
  17 November 2026. Tencent's low-bit Hy-MT2 GGUF cards say they depend on the STQ kernel from
  PR #22836. Re-check both pull requests before relying on this lever. Until one merges, the peak
  stays where it is and the endurance run has to pass at that peak.
- **Listen translates the wearer's own voice back to him.** In Listen every phrase is sent for
  translation as if the other person said it: `handlePhrase` passes everything to `handleRun`, which
  fixes the direction and sets the speaker to "not the wearer"
  ([`conversationSession.ts`](../src/services/conversationSession.ts)). When the developer speaks English
  at the table, a recogniser fixed to Chinese decodes it and the result is translated into his own
  ear. Nothing filters it: `LanguageGuard` only drops SenseVoice picks outside the pair (Cantonese,
  Japanese) and keeps both English and Chinese, and the noise filter only drops single fillers. The
  parts for wearer self-exclusion exist but are not connected. `SpeakerVerifier`
  ([`speakerVerification.ts`](../src/services/speakerVerification.ts)), the voiceprint store and the
  CAMPPlus embedding that arrives with each sentence are all in the tree, yet `useConversation` passes
  `identify: () => null` in every mode and no screen enrols the wearer. The work is an enrolment
  step, wiring `identify` to the verifier, and dropping (or showing without translating) phrases it
  accepts as the wearer in Listen. Measure first: play the two-language `family-clean` script in
  Listen and count the English lines that produce an entry. This has never been measured.
- **Nothing is lost.** The transcript used to die with the session on a mode switch. Locking the
  controls fixed the trigger, not the fragility: a session's transcript should outlive its session.
  Built 8 December 2026, see above.
- **Starting Listen is slow.** The developer reported this on 8 December 2026 on the 2.0.2 build. It has
  never been measured in a session. What every start does, read from
  [`SherpaRecognizerModule.run`](../native/recognition/SherpaRecognizerModule.java): it hashes every
  file of the streaming pack with SHA-256, then loads the streaming Zipformer, the voice detector,
  the denoiser, the speaker model and the sentence recogniser, which in Chinese Listen is the
  1.23 GB FireRed pack. All of it is released at Stop, so the next start pays again. Hy-MT2 is
  different: it is loaded when the screen opens. The two durations already exist (`loadMs` and
  `verificationMs` in the recogniser's metrics) but only the Local speech test screen shows them.
  Step one is to write both to the session timing line and read a cold start and a second start.
  Only then pick the fix the numbers point at. Candidates: check sizes per start and hashes at
  install, as the sentence packs already do; load the recognisers when the screen opens, as Hy-MT2
  does; or keep them loaded between sessions. The last two hold the recognisers' memory while idle
  (not yet measured apart from Hy-MT2), so they must be weighed against the endurance run. No cause is claimed until the timing line shows which part
  is slow.

**Gate.** A cold-launched standalone build, Wi-Fi and mobile data off, listens for 20 minutes with
the screen off and the phone on a table, loses no speech to a notification, and reports its own
memory and thermal state at the end. It also reports how long it took from pressing Start to
listening, for a cold start and for a second start.

#### Start-up: what to capture

Clear the log, force-stop the app, open it, press Start in Listen, wait for "Listening", Stop, then
Start and Stop once more. Then:

```powershell
adb logcat -d -s TranslaterTiming:* ReactNativeJS:* | Select-String "start verify|start to listening"
```

Four lines are needed, two per start:

- `start verify <a> ms (hashed | unchanged, not hashed), streaming load <b> ms, sentence load <c> ms (FireRed)`
- `[timing] start to listening <total> ms: prepare <p> ms, recognition <r> ms`

What they decide. `r` is roughly `a + b + c` plus opening the microphone; `p` is building the
session (translation engines, voices, the wearer's voiceprint) before recognition is even asked to
start.

- If `c` is most of it, the fix is to stop paying it per start: keep the recognisers loaded between
  conversations, or load them when the screen opens as Hy-MT2 is. Both hold their memory while idle,
  so the endurance figures below decide whether the phone can afford it.
- If `p` is a large share, session preparation and recognition loading can run side by side. Today
  the second waits for the first.
- If `a` is still large on the second start, the hashing skip is not working and the line will say
  `hashed`.
- If the cold start is slow and the second is fast with the same code path, the cost is first-read
  from storage, and only keeping the models loaded helps.

**Measured 8 December 2026 on the S24** (build of `9899c8a`, Listen, Chinese, one cold start and one
second start, driven over adb):

| | Cold start | Second start |
| --- | --- | --- |
| Start to listening | 7969 ms | 4580 ms |
| Preparing the session (`p`) | 514 ms | 61 ms |
| Between session ready and native start | 2370 ms | 5 ms |
| Hashing (`a`) | 268 ms, hashed | 2 ms, not hashed |
| Streaming model (`b`) | 654 ms | 631 ms |
| Sentence pack, FireRed (`c`) | 4035 ms | 3801 ms |

One run each, so these are a first reading and not a benchmark. What they show: the FireRed load is
3.8 to 4.0 s of every start and 83% of a second start, so `c` is the part to remove. Hashing was
never the large part (0.27 s) and is now skipped. The 2.4 s gap on the cold start sits in
JavaScript between reading the voice settings and calling native start, where the code stops any
earlier run and checks the microphone and notification permissions. It was gone on the second
start. Which of those steps took the time is not logged, so no cause is claimed.

Also seen on that run: the background service line, the `endurance end` line (45 s, audio behind
116 ms, peak 3719 MB, thermal 0) and the conversation-ended line all appeared. A transcript of a
`family-zh` conversation played through the desktop speakers came back after the app was
force-stopped while listening, and did not come back after Clear conversation. The 20 minute run
has not been done.

**After the fix, same day** (build of `f03fbff`): FireRed is loaded when the screen opens (4091 ms,
before anyone presses Start) and kept when a conversation ends.

| | First start after a cold launch | Second start |
| --- | --- | --- |
| Start to listening | 1955 ms | 1050 ms |
| Preparing the session | 562 ms | 56 ms |
| Sentence pack | 445 ms, reused | 378 ms, reused |
| Streaming model | 761 ms | 541 ms |

One run each. Against 7969 ms and 4580 ms before. The 2.4 s gap did not recur: stopping the earlier
run, the microphone check and the notification check took 0, 7 and 1 ms. On the first measured cold
start the notification permission had not yet been granted, so a permission prompt is the likely
cause, but that start was not logged step by step, so it is not confirmed. Pressing Start within
about 4 s of opening the app still waits for the load to finish. The kept recogniser holds its
memory while the app idles; that cost is not measured.

**Opening the app and switching modes, 30 December 2026 on the S24** (build of `f2ca45d`, read from
the phone's log, one run): the translator loaded in 5728 ms and FireRed in 5187 ms, side by side.
Going to Face to face loaded SenseVoice in 1649 ms and coming back loaded FireRed again in 4274 ms,
because only one recogniser was kept. Two changes since, **timed in the app on 30 December 2026**
(table below):

- `ModelShelf` keeps both modes' recognisers, and frees the unused one before a load when
  `MemAvailable` is short. The log line `rolling recogniser: <a> MB free for <b> MB, others kept |
  freed` shows which happened.
- `ReadAhead` reads the translator's file on its own thread while it loads. With the translator bench
  on the phone and the model file dropped from memory first, three runs each: 3360 to 3960 ms without
  it, 2156 to 2269 ms with it. Beside a second model being read and two busy threads, as when the app
  opens, the gain was smaller: 3886 and 4119 ms without, 3227 and 4007 ms with. Four reading threads
  were no better alone.

Timed in the app over adb, build of `6921689`, without pressing Start:

| | Before, one run | First opening, one run | Model files out of memory, three runs | Reopened straight after, two runs |
|---|---|---|---|---|
| Translator | 5728 ms | 5678 ms | 2285, 2133, 2322 ms | 2676, 2657 ms |
| FireRed, beside it | 5187 ms | 5608 ms | 4221, 4028, 3868 ms | 3970, 4063 ms |
| Listen to Face to face, first time | 1649 ms | not run | 1104 ms, one run | 1125 ms, one run |
| Back to Listen | 4274 ms | not run | nothing loaded | not confirmed on screen |

- Switching is fixed: in three round trips, each checked on screen, SenseVoice loaded once and nothing was
  loaded after that. The shelf said "kept" at every load, never "freed".
- **Opening is not shown to be faster in ordinary use.** The first opening, with 4.7 GB available and other
  apps in memory, took as long as before; Android closed about 30 background apps during it. The later
  openings had 5.8 to 6.5 GB available. Whether memory is the cause is not established, how much of the files
  was in memory for the first opening was not measured, and the old build was never timed under the
  three-run conditions, so these figures do not say how much `ReadAhead` itself saves in the app.
- "Out of memory" was checked page by page before each opening; 2.5 to 3.3 GB was then read from storage.
- `MemAvailable` was 2.4 to 2.55 GB with FireRed and the translator loaded, 2.3 GB just after SenseVoice joined
  them and 2.15 GB after three round trips. The app's own share (PSS) stayed at 2.0 to 2.1 GB. Android did not
  close the app; time in the background and during a conversation was not tested.

Tried and dropped: converting the translator's weights for the NPU on four threads. A test on ordinary
memory promised a gain, but in the real library the load rose from about 1.9 s to 4.5 s (file already in
memory). Converting is only 0.7 to 1.1 s of the load. Running on the small cores took 9.0 s, so which
cores Android gives the load matters; that is not measured in the app.

Also in `f03fbff`, not yet measured: in Listen with the app not in front, the streaming model is
paused, since it only draws a caption nobody can read. This is aimed at the delay growth in the
endurance run below. The 20 minute run has not been repeated on this build.

#### Endurance run: checklist for the S24

Before: install the new build. Charge above 50% and unplug, since charging heats the phone and
hides the battery figure. Earbuds connected. Turn Wi-Fi and mobile data off. Note the Settings
choice for "save audio for replay"; leave it off unless the recording is wanted, as it adds disk
writes for 20 minutes.

1. Connect USB and clear the log: `adb logcat -c`. Raise the buffer so 20 minutes fit:
   `adb logcat -G 16M`.
2. Force-stop Translater, then open it cold. Choose Listen, Chinese to English.
3. Start a 20 minute source of Chinese speech in the room (a `family-zh` script on loop from the
   desktop speaker is enough; the content does not matter for this run).
4. Press Start. Allow the notification if asked. When it says Listening, note the time.
5. Put the phone on the table and press the power button so the screen is off. Unplug USB if the
   phone would otherwise charge from it.
6. During the run, once each: let a notification arrive (send yourself a message), and at about
   minute 10 wake the phone, open another app for 30 seconds, then turn the screen off again
   without returning to Translater.
7. At 20 minutes, wake the phone and open Translater. Check the transcript has lines from the whole
   period, then press End conversation.
8. Force-stop the app, open it again, and check the same transcript is still on screen in Listen.
9. Reconnect USB and save the log:

```powershell
adb logcat -d -s TranslaterTiming:* ReactNativeJS:* > endurance.txt
```

What to read in `endurance.txt`:

| Line | Pass | Fail means |
| --- | --- | --- |
| `background listening on: microphone service running, CPU held awake` | Present once, soon after Start | The service was refused; the session cannot survive the screen |
| `[timing] app background, listening continues in the background` | Every time the app left the front | `stops: no background service` ends the conversation there |
| `endurance minute N: ...` | 20 lines, one per minute, with no gap in N | A missing minute is a minute the process was not running |
| `audio behind X ms` in those lines | Small and steady | A figure that keeps growing is dropped audio |
| `memory M MB (peak P)` | Flat after the first few minutes | A steady climb is a leak; note P against the 3.9 GB seen before |
| `thermal T` | 0 to 2 | 3 (severe) or more: the phone is throttling |
| `capture ended and was renewed` | Absent | Each one is a gap of a full model reload with nothing heard |
| `background listening off` | Only at the end | Earlier means Android ended the service |
| `endurance end: ...` and `[timing] conversation ended after S s` | S near 1200, battery start and end | A short S says when it died |

Report the `endurance end` line, the worst `audio behind`, the peak memory, the worst thermal
status and the battery drop. Those five numbers are the gate's evidence. If the run dies early,
the last `endurance minute` line and the lines just after it say when and usually why.

#### Endurance run, 8 December 2026: capture survives, delay does not

One run, build of `9899c8a`, S24, Listen, Chinese. `family-zh` looped through the desktop speakers,
screen off from 5 s after listening began, 19 min 53 s. The log is in
`.local/endurance/2026-12-08-listen-20min.txt`.

Passed:

- The service was held for the whole run and capture was never renewed. All 19 minute lines are
  present, then `endurance end: listened 1192 s`.
- Memory was flat at about 3.07 GB after the first minute. The peak, 3996 MB, was in the first minute.
- 334 sentences recognised, 260 translations complete, none failed.

Failed: delay grew through the run. By quarter (about five minutes each):

| | 1 | 2 | 3 | 4 |
| --- | --- | --- | --- | --- |
| Thermal status at the end of the quarter | 0 | 0 | 1 | 2 |
| FireRed decode, compute time over audio time | 0.46 | 0.57 | 0.78 | 0.96 |
| Hy-MT2 per call, median | 1600 ms | 1742 ms | 2573 ms | 2829 ms |
| Line shown to line translated, median | 1613 ms | 1789 ms | 2787 ms | 4285 ms |
| The same, 90th percentile | 3184 ms | 2658 ms | 5867 ms | 18382 ms |

The worst line waited 33.6 s for its translation. Both models took longer per unit of work as the
run went on, and the thermal status rose from 0 to 2 over the same minutes. That is consistent with
the phone throttling, but CPU frequency was not logged, so throttling is not confirmed. Once
decoding runs at nearly real time and translation takes 2.8 s a line, a busy table queues faster
than the phone clears it.

`audio behind` stepped from about 0.2 s to 0.7 s at minute 11 and to about 1.0 s from minute 14,
worst 1.9 s. About 0.8 s of audio was lost in steps, not continuously. The first step is the
minute the phone was woken at half time.

Limits of this run: the phone was on USB (battery 100% to 95% while connected, so the figure is not
a discharge rate); no earbuds were connected, so no translation was spoken (`no headphones` 260
times) and speech synthesis added no load; the phone was locked, so "another app for 30 seconds"
only woke the lock screen; the looped script is denser than a dinner. One run decides nothing.

What this changes: the Stage 2 gate needs "delay does not grow" beside "capture survives", and the
start-up fix that keeps FireRed loaded is not the pressing problem. Sustained compute is. The
next measurement is the same run with CPU frequency and the per-quarter figures above, repeated
off USB with earbuds in.

Not covered by these logs: whether speech was heard correctly during the run (that is the
recognition scorecard, a separate run), and the 0.72 voice match threshold.

---

### Stage 3: translation, measured before it is changed

The plan had no translation stage, and translation is the largest single share of the delay. On
silent digital input the final text lands a median 0.8 s after each line and the screen entry 2.1 s
after it, so translation adds about 1.3 s. Hy-MT2-1.8B Q4_K_M took 0.7 to 1.9 s per line there and a
median 1.4 s per call on `family-zh-casual`. Duration tracks output length at roughly 40 characters a
second. It also makes literal errors ("My mom packed over 100.", 请只提供茶。). Three things are true
and unaddressed:

- Translation error has never been scored. Recognition has a scorer; translation has only side-by-side
  reading.
- The TranslateGemma 4B comparison the research report and the record planned was never run.
- No newer translation model has been checked since September 2026.

**Work, in this order.** Nothing is swapped until the first two are done.

1. Measure. Run [`translation-bench.py`](../scripts/translation-bench.py) over the existing scripted
   conversations (`family-zh`, `family-en`, `family-casual`, `family-clean`) with the app's prompt and
   settings. The script prints output and time per line today; it needs a fixed checklist per line
   (names, numbers, negation, kinship terms, dialect words kept in meaning) so error is counted, not
   read. Phone latency comes from the timing lines the app already logs.
2. Run the comparator on the same lines and checklist: quantised TranslateGemma 4B, plus any model
   released since September that a short search turns up. Desktop first, same thread count.
3. Decide. A candidate goes to the phone only if it wins on the checklist. Phone time per clause and
   peak memory then decide it, because 4B is larger than the model it would replace.

**Step 1 done, 13 December 2026.** The checklist is `config/translation-checklist.tsv` (149 checks on
the 64 lines of the four scripts, both directions), scored by `scripts/translation-checklist.mjs`
from the phone bench rows. First run: the shipped Q4_K_M on the CPU makes 6 errors in 277 checks, and
the same weights requantised to Q8_0 make 7, on the NPU and on the CPU alike. The extra error is
三点多 as "3:30 p.m.". English to Chinese is level, one error each. Record:
[`FLUID_INTERPRETATION.md`](FLUID_INTERPRETATION.md), "Translation checklist, first run". Step 2 is
still open.

**Replies measured, 22 December 2026.** The checklist now also covers 120 everyday English replies and 14 vague Chinese
times and numbers. Three other prompt wordings were tried for English to Chinese; none beat today's on fresh lines, so
the prompt is unchanged. The check for a translation repeating an earlier line now also looks at what was said: more
real leaks caught, and near-repeated orders are no longer translated twice. VoxNexus-MT-0.6B is the next comparator for step 2, for personal use only. Record:
[`TRANSLATION_TECH_RESEARCH_2026-12.md`](TRANSLATION_TECH_RESEARCH_2026-12.md).

**Gate.** Fewer checklist errors than Hy-MT2 on the same lines, a median time per clause on the S24 no
worse than today's, and peak memory that still passes Stage 2's endurance run.

**Disqualified if** the first useful translation is slower, memory rises past what Stage 2 can hold,
or the gain disappears once recognition errors are in the input, which is what the phone actually
translates.

Why it sits here: the room (Stage 1) and a session that survives (Stage 2) decide whether there is
anything to translate at all, so they come first. Two-way (Stage 4) translates in both directions, so
its measurement is worth more once this one exists.

---

### Stage 4: two-way at the table

Face to face has never been measured with anything Listen learned: detection on the denoised copy,
the 4 s window, per-destination output lanes, pitch-matched voices, the Hy-MT2 prompt with
reference-only context, or the Bluetooth drain fix. The last two-way numbers are from 14 September
and are not comparable with anything current.

The order is: re-measure first, then fix what the measurement shows, with the echo canceller's
double-talk behaviour verified against the new front end rather than assumed.

**Gate.** A fixed-timing two-way script in a live room, both directions, with per-destination queue
waits that do not grow over the session, no capture lost while the phone speaks, and the physical
output route logged rather than labelled.

---

### Stage 5: people, and the overlap gate

Keep the conservative voiceprint tracker. Wearer self-exclusion in Listen is in Stage 2, because
it affects every dinner. Two additions the research report asks for and the code
does not have: participant membership as a state separate from speaker identity, so a recognisable
voice at the next table is still irrelevant, and editable aliases attached to a stable internal id.

Overlapping speech stays an open research gate. Nothing deployable has appeared: the published
work is either offline, unreleased, or built for a hearable accelerator. The honest plan is to
display unresolved overlap rather than merge it silently, and to treat a second input (earbud
microphones over LE Audio stereo recording, or a second device) as the lever if one is ever
measured. Do not buy hardware to fix a software envelope.

---

### Stage 6: real family speech, which is the only acceptance

Every score in this repository comes from synthetic voices, a desktop speaker in a room, or silent
digital input. The contract names family recordings as the acceptance set, and the dialect voice in
the scripts is a Shaanxi stand-in because no Henan neural voice exists.

What is needed: a consented recording path in the app (the replay recorder already exists, opt-in,
local, rolling), a held-out split kept separate from anything tuned against, and the same scorecard.
Until that exists, every number here is a regression bar, not evidence of quality.

## The scorecard does not change

Per run: recognition error in conversation order, when each line finished after it was spoken
(median and 90th percentile), translation time and output length, queue wait per destination, peak
PSS, thermal status. Plus the two rules the record paid for: a desktop win on synthetic audio is not
a phone win, and one acoustic run decides nothing, so a change needs repeats of the same build and
script before it counts.

## What this plan deliberately does not do

- No cloud path. Nothing in the app needs a network and it stays that way.
- No new hardware until a controlled comparison names the failure it solves.
- No stacked model swaps. One stage at a time, so a gain or a loss stays attributable.
- No tuning a number twice for the same symptom. The second time means the mechanism is wrong.

## The one input that sets the cut line

The date of the next visit to China decides how much of this ships. Stages 0, 1a, 1c and 2 are the
minimum for the app to be usable at a table at all, and with 1b closed, 1a, 1c and 1d are the whole
of the near-term accuracy work. Stage 3's measurement is desktop work and can run beside them.
Stages 4 to 6 are the difference between a working one-way aid and the product the contract
describes.

## Watch list, unverified

Things seen and not looked at. None of them is evidence of anything yet.

- `csukuangfj/sherpa-onnx-rumble-2-flash-int8-2026-12-04`: a new model repository that appeared in
  December 2026. Apache 2.0, about 648 MB. Its card gives no language coverage, and nobody has run it.
- llama.cpp PR #19357 and PR #22836 (see Stage 2): both open on 8 December 2026.
- Dolphin-CN-Dialect non-streaming `small.cn` (see 1b): untested.

## Sources

1. k2-fsa. [sherpa-onnx releases](https://github.com/k2-fsa/sherpa-onnx/releases) (v2.0.2, 19 November 2026) and [CHANGELOG](https://github.com/k2-fsa/sherpa-onnx/blob/master/CHANGELOG.md): QNN runtimes, SenseVoice QNN (#2793), QNN context binaries (#2877), FireRedASR v2 models (#3220).
2. Meng et al. [Dolphin-CN-Dialect: Where Chinese Dialects Matter](https://arxiv.org/html/2605.08961), May 2026: per-dialect table including Henan.
3. [DataoceanAI/dolphin-cn-dialect-base](https://huggingface.co/DataoceanAI/dolphin-cn-dialect-base) and [dolphin-cn-dialect-small-streaming](https://huggingface.co/DataoceanAI1/dolphin-cn-dialect-small-streaming), Apache 2.0.
4. [cstr/dolphin-cn-dialect-small-streaming-GGUF](https://huggingface.co/cstr/dolphin-cn-dialect-small-streaming-GGUF): Q4_K 258 MB, Q8_0 443 MB, stage-by-stage verification against upstream.
5. [CrispStrobe/CrispASR](https://github.com/CrispStrobe/CrispASR): whisper.cpp fork, `dolphin` backend, `build-android.sh` (NDK, arm64-v8a), C ABI, MIT.
6. [FireRedASR2S technical report](https://huggingface.co/papers/2603.10420): 11.67% across 19 dialect and accent sets.
7. llama.cpp low-bit kernels, both unmerged when checked on 8 December 2026: [PR #19357](https://github.com/ggml-org/llama.cpp/pull/19357), "add int2 quantization and kleidiai sme2 kernels" (open, last updated 28 July 2026), and [PR #22836](https://github.com/ggml-org/llama.cpp/pull/22836), "STQ1_0 ternary quantization with ARM NEON vec_dot kernel" (open, last updated 17 November 2026), which Tencent's low-bit Hy-MT2 GGUF cards depend on.
8. Android Developers. [setPreferredMicrophoneDirection](https://developer.android.com/reference/android/media/AudioRecord#setPreferredMicrophoneDirection(int)) and [MicrophoneInfo channel mapping](https://developer.android.com/reference/android/media/MicrophoneInfo#getChannelMapping()).
9. Google. [TranslateGemma 4B model card](https://huggingface.co/google/translategemma-4b-it): the translation comparator named in the research report, not yet run.
