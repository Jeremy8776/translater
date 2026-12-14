# Voice cloning: the wearer's voice speaking the translation

Goal: the other person hears the Chinese translation in Jeremy's voice, not a stock voice. His own
English does not need cloning; he speaks it himself. Other people's voices come later.

## What was measured, 14 December 2026

Bench: `scripts/clone-bench.py` (sherpa-onnx 2.0.2, the phone's version, in `.local/venv-tts`). Models in
`.local/candidate-models/cloning/`, clips in `.local/voice-clips/`, samples in `.local/tts-samples/cloning/`.

| Engine | Languages | Clone from | Desktop RTF, 4 threads | Verdict |
| --- | --- | --- | --- | --- |
| ZipVoice distill int8 + Vocos 24 kHz (164 MB) | Chinese; English only with our lexicon | One clip plus its exact words | 1 step 0.1, 2 steps 0.24 to 0.43, 4 steps 0.46 to 0.83, 8 steps 1.4 to 2.5 | Quality needs 8 steps, which cannot run live on the S24 (3 to 6 s per line) |
| Pocket TTS int8 (98 MB) | English only | One clip | 0.13 to 0.25 | For other people's voices into English, later |

Findings:

- **An English clip needs an English lexicon.** ZipVoice's lexicon is Chinese only and sherpa-onnx 2.x
  has no espeak-ng, so the English transcript read as almost no sounds. ZipVoice sizes each line from the
  clip's seconds per sound, so every line came out 20 to 50 times too long. The bench passes Kokoro's
  `lexicon-us-en.txt`, expanded into ZipVoice's alphabet (`--lexicon`).
- **English from ZipVoice has a Chinese accent.** The lexicon is American and in a slightly different
  alphabet from espeak's, and the model learned English mostly beside Chinese. Not needed for the goal.
  Jeremy's accent is Multicultural London English; no lexicon writes it.
- **The clone copies the room and the microphone.** The phone clip (S24 Voice Recorder, AAC 128 kbps,
  48 kHz) gave an echoey room. The PRO X Wireless headset mic carries nothing above 7 kHz and gave a dull,
  robotic voice. Fewer steps add roughness of their own ("underwater").
- **Cleaning the clip helps.** The phone clip through DPDFNet 48 kHz (`dpdfnet2_48khz_hr.onnx`, 10.6 MB,
  `--enhance`) then 8 steps was preferred by ear over the raw clip. GTCRN would cut the clip to 16 kHz.
- Guidance scale 2 and 3 cost nothing extra and fixed nothing audible.
- Jeremy reads fast (about 240 words a minute) and ZipVoice copies the pace, so Chinese lines come out
  quick. A relaxed re-recording is better than slowing the output.

Best take so far: `.local/voice-clips/jeremy-48k.wav` (the sentence below), `--enhance`, 8 steps.

> I got back from the market about an hour ago, and honestly, the queue for fresh bread was so long I nearly gave up and went home.

## Stage 1: larger generators on the RTX 3090, 14 December 2026

Same cleaned clip (`jeremy-enhanced-48k.wav`), the three Chinese `LINES`. GPU engines run through
`scripts/gpu-clone-bench.py`: CosyVoice in `.local/venv-gpu` (Python 3.12, torch 2.8 cu128), IndexTTS 2 in
its own uv environment (`.local/gpu-code/index-tts/.venv`, Python 3.11), code cloned to `.local/gpu-code/`.
Side-by-side page: `.local/tts-samples/cloning/compare-2026-12-14.html`. SenseVoice read every take back
with the right words, apart from the name Daniel.

| Generator | Size | Speed (wall time / speech) | Long line length |
| --- | --- | --- | --- |
| ZipVoice distill fp32, 8 / 16 / 32 steps (CPU, sherpa-onnx, 8 threads) | 492 MB | 2.5 to 3, 5 to 5.6, 8.6 to 20 | 2.5 to 2.8 s (copies his fast pace) |
| CosyVoice 3 0.5B, with transcript or voice only (GPU fp32) | 4.2 GB | 0.56 to 0.72 | 4.1 to 4.3 s |
| CosyVoice 2 0.5B, with transcript or voice only (GPU fp32) | 2.9 GB | 0.54 to 0.70 | 4.0 to 5.5 s |
| IndexTTS 2 (GPU fp16) | 5.5 GB plus about 3 GB fetched on first run | 1.0 to 1.2 | 3.9 s |

- The sherpa fp32 ZipVoice release (`sherpa-onnx-zipvoice-distill-zh-en-emilia.tar.bz2`, 635 MB) uses the
  older file names (`text_encoder.onnx`, `fm_decoder.onnx`, `pinyin.raw`). It was rearranged into
  `zipvoice-distill-fp32-zh-en-emilia` with the int8 model's `lexicon.txt`; the tokens are identical.
- The GPU models speak at a normal Chinese pace from the same fast clip; ZipVoice keeps his 240 words a
  minute.
- At RTF 0.6, three hours of training audio takes about two hours of GPU time with CosyVoice.

Jeremy's choice: pending.

## Next: make the voice on the PC, run it fast on the phone

Live cloning on the phone cannot have both quality and speed. The plan instead:

1. On the RTX 3090, generate a few hours of Chinese in Jeremy's voice from the enhanced clip, with the
   best cloning model available (ZipVoice fp32 at 16 or more steps, or a larger model such as CosyVoice 2
   or IndexTTS 2 if it sounds better). Listen before training.
2. Fine-tune the shipped Matcha zh-en model on that audio. It keeps Lena's speed (RTF 0.028), the same
   phonemes and the same playback path (`NeuralVoices.java`), so the app gains a voice row, not an engine.
3. Ship it as a manifest row in `config/neural-voice.json`, kept on the phone only.
