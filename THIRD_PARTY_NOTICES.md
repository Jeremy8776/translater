# Third-party notices

Checked on 12 December 2026. This repository contains one third-party model file. Every other
model is downloaded by the app, on the phone, from its publisher. Native runtimes are fetched or
built by the scripts in `scripts/` and are not stored here.

If you distribute a built APK, you distribute the bundled items below. Include this file with it.

## Stored in this repository

| Item | Source | Licence |
| --- | --- | --- |
| `native/models/gtcrn_simple.onnx` (noise reduction) | [Xiaobin-Rong/gtcrn](https://github.com/Xiaobin-Rong/gtcrn), converted by [sherpa-onnx](https://github.com/k2-fsa/sherpa-onnx) | MIT |

## Built into the app

| Item | Version | Source | Licence |
| --- | --- | --- | --- |
| sherpa-onnx with ONNX Runtime | 2.0.2 | [k2-fsa/sherpa-onnx](https://github.com/k2-fsa/sherpa-onnx) | Apache 2.0 (ONNX Runtime: MIT) |
| llama.cpp | b10948 | [ggml-org/llama.cpp](https://github.com/ggml-org/llama.cpp) | MIT |
| WebRTC audio processing (AEC3), with Abseil | v2.1 | [pulseaudio/webrtc-audio-processing](https://gitlab.freedesktop.org/pulseaudio/webrtc-audio-processing) | BSD 3-Clause (Abseil: Apache 2.0) |
| ML Kit Translation | 17.0.3 | Google | [ML Kit Terms](https://developers.google.com/ml-kit/terms) |
| React Native, Expo and the npm packages in `package.json` | see `package-lock.json` | npm | Mostly MIT. Each package carries its own licence in `node_modules`. |

## Downloaded by the app

Each file is pinned to one revision and checked by size and SHA-256 (`config/*.json`).

| Pack in Settings | Model | Publisher | Licence |
| --- | --- | --- | --- |
| Speech recognition | Streaming Zipformer, Chinese and English (2023-02-20) | k2-fsa | Apache 2.0 |
| Sentence accuracy | SenseVoice Small | FunAudioLLM (Alibaba) | FunASR Model Open Source License. The model page lists it as "other". Read it before commercial use. |
| Sentence accuracy | Silero VAD | Silero Team | MIT |
| Chinese listening | FireRedASR2-AED | FireRedTeam | Apache 2.0 |
| Voice identity | CAM++ (3D-Speaker) | Alibaba DAMO Academy | Apache 2.0 |
| Translation accuracy | Hy-MT2 1.8B (GGUF, Q4_K_M) | Tencent | Apache 2.0 |
| Language packs | ML Kit translation models | Google | ML Kit Terms |
| Neural voices | Matcha-TTS, Chinese and English (icefall) | dengcunqin, converted by k2-fsa | Apache 2.0 (upstream ModelScope page). See below. |
| Neural voices | Vocos vocoder, 16 kHz | gemelo-ai, converted by k2-fsa | MIT (upstream project) |
| Neural voices | Piper voice `zh_CN-chaowen-medium` | Piper voices, converted by k2-fsa | MIT (Piper voices), trained on CC0 data. See below. |
| Neural voices | US English lexicon from Kokoro v1.1 | hexgrad, converted by k2-fsa | Apache 2.0 (upstream project) |

## Licences stated upstream only

Two neural voice models do not state a licence on the page the app downloads from. Their upstream
sources do, checked on 12 December 2026:

- `csukuangfj/matcha-icefall-zh-en` is a conversion of `dengcunqin/matcha_tts_zh_en_20251010` on
  ModelScope, which is marked Apache License 2.0. Its author states that the published weights are
  free for commercial use.
- `csukuangfj2/vits-piper-zh_CN-chaowen-medium` is a conversion of the Piper voice
  `zh_CN-chaowen-medium` from `rhasspy/piper-voices`, which is MIT. Its model card gives the
  training data as `OHF-Voice/voice-datasets`, licence CC0.

The app does not redistribute them. It downloads them from the publisher when the user asks.

## Test audio

`scripts/make-test-conversation.py` makes scripted test conversations with Microsoft neural
voices through `edge-tts`. Only the scripted lines are sent. The audio is a local test input and
is not stored in this repository. Do not publish that audio.
