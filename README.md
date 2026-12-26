<div align="center">

<img src="docs/art/banner.svg" alt="Translater. Chinese to English, with no internet. Chinese is heard on one side, and English comes out on the other." width="100%">

# Translater

**An offline conversation interpreter for Android.**<br>
Chinese spoken around you becomes English in your headphones and on screen.<br>
No account, no server, no internet during a conversation.

<p>
  <img src="https://img.shields.io/badge/platform-Android-3DDC84?logo=android&logoColor=white" alt="Platform: Android">
  <img src="https://img.shields.io/badge/Expo-SDK%2054-000020?logo=expo&logoColor=white" alt="Expo SDK 54">
  <img src="https://img.shields.io/badge/React%20Native-0.81-61DAFB?logo=react&logoColor=black" alt="React Native 0.81">
  <img src="https://img.shields.io/badge/speech-100%25%20on%20device-7C5CFF" alt="Speech: 100% on device">
  <img src="https://img.shields.io/badge/status-prototype-orange" alt="Status: prototype">
  <img src="https://img.shields.io/badge/licence-MIT%20OR%20Apache--2.0-blue" alt="Licence: MIT or Apache 2.0">
</p>

[Modes](#modes) ·
[How it works](#how-it-works) ·
[What works today](#what-works-today) ·
[Offline packs](#offline-packs) ·
[Privacy](#privacy) ·
[Development](#development) ·
[Documentation](#documentation)

<table>
  <tr>
    <td align="center"><img src="docs/screenshots/listen.png" alt="Listen mode, ready to start" width="190"></td>
    <td align="center"><img src="docs/screenshots/face-to-face.png" alt="Face to face mode, ready to start" width="190"></td>
    <td align="center"><img src="docs/screenshots/type.png" alt="Type mode with two English messages translated into Chinese" width="190"></td>
    <td align="center"><img src="docs/screenshots/settings.png" alt="Settings, with every offline pack installed" width="190"></td>
  </tr>
  <tr>
    <td align="center"><b>Listen</b></td>
    <td align="center"><b>Face to face</b></td>
    <td align="center"><b>Type</b></td>
    <td align="center"><b>Settings</b></td>
  </tr>
</table>

<sub>Galaxy S24 Plus, 12 December 2026.</sub>

</div>

---

## Why it exists

The target is natural conversation with a Chinese-speaking family: Mandarin and Henan dialect,
multiple people, ordinary headphones, no controls between turns, and no internet required.

> [!IMPORTANT]
> **Current focus, 14 September 2026: Listen.** Chinese spoken around you becomes English in your
> headphones and on screen, one way, fully offline. Two-way conversation remains a product
> requirement ([product contract](docs/PRODUCT_INTENT.md)); Listen is being perfected first.

> [!NOTE]
> **This is a prototype, tested on a Galaxy S24 Plus.** Every number below comes from that phone or
> from desktop replays of its recordings. The full record of what was measured, what was tried and
> what failed is in [Fluid interpretation](docs/FLUID_INTERPRETATION.md).

### At a glance

| 4% | about 1.6 s | 0 | about 2.8 GB |
| :---: | :---: | :---: | :---: |
| recognition error on clean speech | from spoken to finished line, live room | cloud translators | for all five offline packs |

---

## Modes

| Mode | What it does |
| --- | --- |
| **Listen** (default) | Hears Chinese only and speaks English into connected headphones, never the phone speaker; without headphones it is text only. Screen shows the English large with the Chinese as heard beneath. English heard in the room is shown but not played. Hold **Hold to reply in Chinese**, speak English, let go: the phone says it aloud in Chinese and Listen carries on. With headphones in, tap them once and the microphone stays open until you tap again: each time you pause, what you said is said in Chinese. While it is open the other person is still translated, on screen and in your headphones; how that sounds over the headphones' call link has not been tried on the phone. The phone's own microphone does not hear you while the phone is talking. The phone's microphone hears a tapped reply on Bluetooth headphones, so keep it near; the button on the screen uses the headphones' own. A reply needs no headphones, so this is also how you order at a counter. It is not live interpreting: nothing is said until you let go or pause, and it hears only your own language. A pause of more than about 0.6 s ends one line and starts the next, so for longer thoughts hold the button. The open microphone is measured on saved recordings, not yet on the phone. |
| **Face to face** | Two-way. The screen splits, the far half turned to face the other person; each half shows the other person's words translated, and your own words as heard along your edge. Spoken translations wait for a gap in the talking and stop for someone who keeps talking over them. |
| **Type** | Typed translation in either language. |

Tap any translated line, in any mode, to hear its translation again. While Listen is running that needs
headphones; once it has stopped, the phone speaker is used if none are connected. In Listen and Type,
scrolling back keeps your place while new lines arrive, until the screen has not been touched for 15 seconds.

Mode and language controls lock while a conversation runs, because switching would end it.

A running session holds the display on and has no time limit, so listening survives long silences:
recognition is foreground-only, and before this the display timing out ended the session a minute
in. Pressing the power button still stops it, which is how you say you are finished without
reaching for the app.

### Languages

Chinese and English are the languages the app is built and measured for. The others were checked once
on the S24 on 12 December 2026, with three or four clean synthetic sentences each as silent test input.

| Language | Type | Listen and Face to face | Read aloud |
| --- | --- | --- | --- |
| English, Chinese | ✅ Hy-MT2 | ✅ | ✅ Neural or phone voices |
| Japanese, Korean | ✅ ML Kit | ⚠️ SenseVoice; clean speech only, not measured in a room | ⚠️ Needs that language's voice installed in Android |
| Spanish, French, German | ✅ ML Kit | ❌ No installed model hears them, so both modes say so and offer Type | ⚠️ Needs that language's voice installed in Android |

Each pair other than Chinese and English needs its ML Kit language pack, downloaded in Settings
(about 30 MB each). Type says so until it is there. A language with no voice on the phone is shown
but not read aloud, and Type says that once.

---

## How it works

Everything between the microphone and your headphones runs on the phone. This is the Listen path,
simplified:

```mermaid
flowchart LR
    mic(["Microphone"]) --> aec["Echo cancelling<br>WebRTC AEC3"]
    aec --> vad["Speech detector"]
    vad --> sv["SenseVoice<br>rolling captions"]
    vad --> fr["FireRedASR2<br>once per utterance"]
    sv --> dia["Henan dialect<br>rewrite"]
    fr --> dia
    dia --> mt["Hy-MT2 1.8B<br>ML Kit fallback"]
    mt --> scr(["Screen"])
    mt --> tts["Speech<br>voice matched to pitch"]
    tts --> hp(["Headphones"])
    tts -. "playback reference" .-> aec
```

| Stage | Engine |
| --- | --- |
| Recognition | SenseVoice (rolling, fast) and, for Listen, FireRedASR2 AED from the optional listening pack |
| Translation | Hy-MT2 1.8B through llama.cpp, with ML Kit as the fallback |
| Speech | Google TTS offline voices, male or female chosen from the speaker's pitch |
| Echo | WebRTC AEC3 with a playback reference, plus text echo rejection |

---

## What works today

| | Status |
| --- | --- |
| **Listen, clean speech** (silent test input on the S24) | 4% recognition error with the listening pack |
| **Listen, live room** (desktop speakers into the phone) | 11 to 32% error across runs; lines finish about 1.6 s after they are spoken |
| **Offline recognition** | SenseVoice (rolling, fast) and, for Listen, FireRedASR2 AED from the optional listening pack, decoded once per utterance with a 4 s window |
| **Offline translation** | Hy-MT2 1.8B through llama.cpp, with the previous two lines as reference-only context, Henan dialect rewritten before translation, and a retry when output repeats earlier lines; ML Kit fallback; no cloud translator at all since DeepL was removed |
| **Spoken translation** | Google TTS offline voices; male or female voice chosen from the speaker's pitch; headphones and phone speaker play at the same time in two-way mode |
| **Speech delay** | Queue waits 0 to 3 s in live runs, after fixing a 3 s Bluetooth drain wait per line |
| **Echo handling** | WebRTC AEC3 with a playback reference, plus text echo rejection for clause fragments |
| **Voice identity** | Conservative on-device voiceprint tracker |
| **Room too quiet** | Listen says so when speech sits under about 7 dB over the room noise, where recognition produces nothing |
| **Replay recording** | Opt-in; saves microphone audio and events locally for the desktop benches, rolling to a new file every half hour |
| **Long sessions** | Unlimited; the display is held on and capture is never restarted, so nothing is missed on a timer |

Test device: Samsung SM-S9260 (Galaxy S24 Plus), SM8650, Android 16, 1MORE S22 headphones.

<details>
<summary><b>Known open work</b></summary>

<br>

- **Hard audio.** Soft, reverberant, fast speech across a table still scores about 21 to 26% with
  the listening pack; the Shaanxi-accented dialect voice is the weakest.
- **FireRed delay.** Listen lines appear about 2 s later on screen than SenseVoice would; translation
  and the speech queue are now the larger share.
- **Voice gender.** Adult men and women are reliable; a young, high-pitched man or a child is read
  as female, and very short replies keep the default voice.
- **Screen off or another app in front ends listening.** Background listening would need a
  microphone foreground service with a visible notification; not built.
- **Two-way mode** has not had the Listen improvements to recognition and speech delay measured
  in a live room.
- **Real family recordings** are the acceptance set; all scores so far use synthetic voices, a
  desktop speaker in a room, or silent digital input.
- **Endurance.** Memory near 3.9 GB, thermals and battery over a long dinner are unmeasured.

</details>

---

## Offline packs

Downloaded once in **Settings**, resumable, size and SHA-256 checked before use. Nothing downloads
during a conversation.

| Pack | Size | Needed for |
| --- | ---: | --- |
| Speech files | about 200 MB | Hands-free at all (streaming captions) |
| Sentence accuracy | about 240 MB | SenseVoice commits and the speech detector |
| Chinese listening | about 1.2 GB | FireRedASR2 in Listen: 21% against 38% error on hard audio, about 1.5 s later; Listen falls back to SenseVoice without it |
| Voice identity | about 28 MB | Recognising a returning voice |
| Translation accuracy | about 1.9 GB | Hy-MT2 translation, on the NPU where the phone has one; ML Kit covers anything without it |

Peak app memory with the listening pack and Hy-MT2 loaded is about 3.9 GB.

---

## Privacy

| | |
| --- | --- |
| 🔒 **Speech stays on the phone** | Recognition, translation and speech all run on the device. The app has no account, no analytics and no server of its own. |
| 📥 **The network is used for downloads only** | The offline packs from Hugging Face and GitHub, and the ML Kit language packs from Google. Google's ML Kit collects its own usage data ([ML Kit terms](https://developers.google.com/ml-kit/terms)). |
| ☁️ **Cloud voices are off by default** | With the switch on in Settings and the phone online, translated text is sent to Google to be spoken. |
| 🎙️ **Replay recording is off by default** | With it on (Settings, Developer tools), microphone audio, the words recognised and a timing log are saved in the app's own folder on the phone, and stay there until you remove them. Tell the people you record. |
| 📱 **Kept on the phone** | The last conversation's transcript, your settings, and your voiceprint if you teach the app your voice. Clear conversation and Forget remove them. Uninstalling removes all. |

Third-party models and licences are in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md). To report
a security problem, see [SECURITY.md](SECURITY.md).

---

## Development

```powershell
npm.cmd install
npm.cmd test          # No device or network needed
npm.cmd run typecheck
npm.cmd run lint      # zero tolerance, --max-warnings 0
npm.cmd run web
```

Native host tests are plain Java (`tests/native/*Test.java`). Compile with UTF-8, since several
contain Chinese:

```powershell
javac -encoding UTF-8 -d out native/recognition/PitchGender.java tests/native/PitchGenderTest.java
java -cp out com.translater.recognition.PitchGenderTest
```

### On the phone

Native changes need a build; Expo Go does not contain the project's native bridges. For everyday
use install the standalone release build, which bundles the JavaScript and needs no computer:

```powershell
npm.cmd run android:sync
./android/gradlew.bat -p android :app:assembleRelease '-PreactNativeArchitectures=arm64-v8a' --console=plain
adb install -r android/app/build/outputs/apk/release/app-release.apk
```

`android:sync` copies native sources and manifests; `scripts/build-echo-canceller.ps1` and
`scripts/build-translator.ps1` build the native runtimes it expects.

<details>
<summary><b>Benches</b></summary>

<br>

| Script | Measures |
| --- | --- |
| `scripts/make-test-conversation.py` | Generates scripted conversations (`config/test-conversations`), clean or `--casual --snr=15` across the table |
| `scripts/acoustic-trial.ps1` | Drives the phone over adb: plays a conversation through the desktop speakers, or `-Processing 'Test recording'` for silent digital input, then pulls and scores the recording |
| `scripts/replay-recognition.py --push` | Pushes a WAV as the phone's silent test input |
| `scripts/rolling-recognition.py` | Desktop replay of the phone's recogniser: `--language`, `--silence`, `--max-utterance`, `--fire-red-asr`, `--finish-only`, `--realtime` to charge phone-speed decodes |
| `scripts/reply-press-bench.py` | Which recogniser hears a held reply best, with other people talking behind it |
| `scripts/reply-end-bench.py` | How short a silence can finish a tapped reply without cutting it off, alone and over other people's talk |
| `scripts/reply-words-bench.py` | How a tapped reply ends when the recognised words can overrule the voice detector; with `--open`, whether an open microphone tells the wearer from the family |
| `scripts/reply-phrase-bench.py` | Whether finished phrases can leave an open microphone while the wearer is still talking, and whether they translate as well as whole lines |
| `scripts/reply-echo-bench.py`, `.mjs` | How much of the phone's own spoken reply gets back into Listen, on saved four-channel recordings |
| `scripts/score-conversation.py` | Error per scripted line window |
| `scripts/score-latency.py` | Error in conversation order, and when each line finished after it was spoken |
| `scripts/endurance-run.sh` | Git Bash: one Listen session on the test recording over adb, in the background, screen off (`OFF=1`) or in front (`FRONT=1`), with thermal, memory and cpuset sampled every 30 s |
| `scripts/score-endurance.py` | Per-quarter decode ratio, Hy-MT2 time and line shown to line translated from that session's log |
| `scripts/translation-bench.py` | Hy-MT2 on scripted or recorded lines, with `--context` and `--glossary` |
| `scripts/translator-device-bench.ps1` | Hy-MT2 on the phone itself over adb, CPU against a GPU build (`build-translator.ps1 -OpenCL`) or an NPU build (`build-translator-hexagon.ps1`, needs Docker), with the app's own translation code |

Test audio goes into the phone digitally unless speaker trials are agreed; recordings of family
speech stay under `.local/`.

</details>

<details>
<summary><b>Repository conventions</b></summary>

<br>

**Everything lands on `master`.** No `dev` or `prod` branch until launch. Feature branches are a
working step and are deleted once merged.

**Never commit credentials.** No provider key or live conversation is needed by any test.
`.local/` holds keys, models and recordings and is git-ignored.

**File size is enforced:** 500 lines
is the guideline and 700 the hard limit, checked by `tests/file-size.test.mjs` across TypeScript,
JavaScript, Java, Kotlin and PowerShell.

</details>

> [!TIP]
> **Constraints learned the hard way**
>
> - **Whitespace tokenisation breaks Chinese.** Count and compare through
>   [`textSegments.ts`](src/services/textSegments.ts).
> - **Under Hermes, prefer explicit code point ranges** to `Intl.Segmenter` or `\p{Script=...}`.
> - **Bluetooth AudioTrack does not report its playback position** on the S24; time playback by the clock.
> - **Digital gain hurts SenseVoice**; feed it audio before `InputGain` and let detection hear the gained copy.
> - **Hy-MT2 translates its context** if the context is not labelled reference only.

---

## Documentation

| Document | Purpose |
| --- | --- |
| [Product intent](docs/PRODUCT_INTENT.md) | Shared scope for Claude, Codex and other contributors |
| [Improvement plan](docs/IMPROVEMENT_PLAN.md) | The next phase: staged work, gates and what would disqualify each step |
| [Fluid interpretation](docs/FLUID_INTERPRETATION.md) | Design and every measurement: recognisers, pauses, gain, echo, translation prompts, speech delay, voice gender |
| [Ambient interpreter research](docs/AMBIENT_INTERPRETER_RESEARCH.md) | Primary sources, phone models, hardware corrections and decision gates |
| [Offline continuation](docs/OFFLINE_CONTINUATION.md) | Offline translation and speech |
| [Recognition continuation](docs/RECOGNITION_CONTINUATION.md) | On-device recognition, pinned versions, reproduction |
| [Recognition measurements](docs/RECOGNITION_MEASUREMENTS.md) | Earlier hardware observations and their limits |
| [Application boundaries](src/README.md) | What each module owns |

---

## Licence

Copyright 2026 Jeremy8776. The code in this repository is licensed under either of
[Apache License 2.0](LICENSE-APACHE) or [MIT](LICENSE-MIT), at your option.

This covers the project's own code and documents only. The models and runtimes it uses keep their
own licences, listed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

<div align="center">
<sub>Built for one family's dinner table. <a href="#translater">Back to top</a></sub>
</div>
