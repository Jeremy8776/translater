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

Jeremy's choice, 14/12/2026: **CosyVoice 2 with the transcript** (zero-shot) sounds most like him.

## Next: make the voice on the PC, run it fast on the phone

Live cloning on the phone cannot have both quality and speed. The plan instead:

1. On the RTX 3090, generate a few hours of Chinese in Jeremy's voice from the enhanced clip, with the
   best cloning model available (ZipVoice fp32 at 16 or more steps, or a larger model such as CosyVoice 2
   or IndexTTS 2 if it sounds better). Listen before training.
2. Fine-tune the shipped Matcha zh-en model on that audio. It keeps Lena's speed (RTF 0.028), the same
   phonemes and the same playback path (`NeuralVoices.java`), so the app gains a voice row, not an engine.
3. Ship it as a manifest row in `config/neural-voice.json`, kept on the phone only.

## Stage 2 plan: fine-tune the shipped Matcha voice (waiting for Jeremy's yes)

The shipped model (`matcha-icefall-zh-en`, the voice behind Lena and Xiaolin) is dengcunqin's
`matcha_tts_zh_en_20251010` on ModelScope. Its PyTorch weights are published (`pytorch_model.bin`, 74 MB,
Apache 2.0). It was trained with icefall's `egs/baker_zh/TTS` Matcha recipe and was itself a one-hour
fine-tune on a 4090 from the base `matcha_tts_zh_en`, so a voice swap by fine-tuning is proven on this model.

1. **Check the starting point (about 30 min).** Download `pytorch_model.bin`, export it to ONNX with icefall's
   script and check it gives the same mel as the shipped `model-steps-3.onnx`. Find the mel settings that
   `vocos-16khz-univ.onnx` expects by resynthesising a real clip. If either check fails, stop and report.
2. **Text (about 30 min).** About 3,000 everyday Chinese sentences, 4 to 20 characters, from Tatoeba
   (CC BY 2.0, about 2 MB), plus the app's own phrase prompts and a few lines with English names (Daniel).
   Tokenised with the shipped `lexicon.txt` and `tokens.txt`, so the IDs match the phone.
3. **Audio (about 2 h of GPU).** CosyVoice 2 zero-shot from the cleaned clip, at RTF 0.55, for about 3 hours
   of speech. SenseVoice reads each line back; any line with more than 10% wrong characters is dropped.
   Resampled to 16 kHz.
4. **Fine-tune (2 to 3 h of GPU).** icefall's Matcha recipe in WSL Ubuntu 22.04 (icefall is Linux-first),
   starting from `pytorch_model.bin`, Chinese only. Checkpoints every 2,000 steps; samples rendered at each
   one so Jeremy can pick the best by ear, not the last.
5. **Export and measure (about 30 min).** ONNX with 3 steps, same inputs as the shipped file. Check RTF on
   the PC with `scripts/tts-bench.py` (target 0.03) and send samples beside Xiaolin and CosyVoice 2.
6. **Ship (separate yes).** A new model row and `zh-neural-jeremy` voice in `config/neural-voice.json`, kept
   on the phone only. Lena and Xiaolin keep the original model, so English is untouched.

Total: about 6 to 7 hours, mostly unattended GPU time in the background, spread over two sittings.
Disk: about 4 GB (audio 0.9 GB, icefall and WSL packages 2 GB, checkpoints 1 GB). The phone gains 76 MB.
The 13 GB of stage 1 models not chosen (IndexTTS 2, CosyVoice 3, ZipVoice fp32) can be deleted.

## Stage 2 results, 14 December 2026

Scripts in `scripts/voice_tune/` (header comments give the commands). Work files in `.local/voice-tune/`.

- Step 1: `pytorch_model_sherpa.bin` reproduces the shipped `model-steps-3.onnx` (mel difference about 0.003);
  `pytorch_model.bin` is an older voice. The vocoder needs Vocos-style mels (HTK scale, no band norm,
  centred): round-trip mel error 0.12, against 3.45 for icefall's own features. Exporting the start
  checkpoint with `export_onnx.py` reproduces the shipped file (difference 0.000002).
- Steps 2 and 3: 4,000 Tatoeba lines, 3.51 h made by CosyVoice 2 in 2.06 h (RTF 0.59). SenseVoice kept
  3,120 lines (2.80 h); 868 dropped for wrong sounds, 12 for pace.
- Step 4: 6,000 steps in 18 minutes on the 3090 (0.17 s a step). Held-out loss: 4.82 at the start, 1.79 at
  step 1,000, then 1.80 to 1.92. SenseVoice read the four bench lines with 0 to 1 syllable errors at
  steps 2,000 and 3,000, and up to 4 at steps 4,000 to 6,000.
- Listening page: `.local/tts-samples/voice-tune/compare-fine-tune-2026-12-14.html`. Jeremy's pick: step 2,000. Its tones are a little off, so listeners take a moment to understand. The cause
  is the training audio: CosyVoice continued his English clip and carried English intonation into Chinese.
  The goal is his voice with correct tones. Tone test (`.local/tts-samples/voice-tune/tone-test-2026-12-14.html`):
  B, his clip without the English words; D, a native speaker's line (CosyVoice's own `zero_shot_prompt.wav`)
  converted to his voice with `inference_vc`, so the tones come from the native speaker. SenseVoice cannot
  judge tones (it guesses from context), so the choice is by ear.

### Tone retrain and final pick, 14 December 2026

- The F2 audio (CosyVoice 3 instruct2, standard Mandarin, relaxed, not cute) was made for all 4,000 lines. The filter kept 3,774 lines (2.97 h), against 3,120 for the first audio.
- A second fine-tune on it ran 4,000 steps into `exp-v2`. Held-out loss was lowest at step 1,000 (1.84).
- Not yet picked. On `.local/tts-samples/voice-tune/tone-fix-2026-12-14.html` Jeremy hears the room first in the step 2,000 row: Xiaolin (no training) sounds clean, every fine-tuned row sounds like an echoey room.
- Step 2,000 was exported as a test of the export path to `.local/candidate-models/tts/matcha-jeremy-zh/model-steps-3.onnx` (75.4 MB) with the shipped tokens, lexicon and rule FSTs. PC speed with the 16 kHz Vocos vocoder: RTF 0.021 to 0.025 at 2 threads, 0.016 to 0.020 at 4.
- Open: the room enters with the fine-tune, not with the vocoder (Xiaolin uses the same vocoder and sounds clean). DPDFNet on the output did not remove it. Next tests, one at a time: listen to the training audio (`echo-check` rows 3 to 6); render step 2,000 with more ODE steps (8, 16) to see if the blur is from 3 steps; a vocoder round trip of training-audio mels. Fix after the cause is confirmed, then pick, then a row in `config/neural-voice.json` (needs Jeremy's yes).

### 24 kHz voice, 15 December 2026

- Cause of the room and robotic sound: the 16 kHz phone path. Fine-tuned models copy their training audio closely,
  and every off-the-shelf vocoder loses some of it. The fix is a 24 kHz Vocos (`charactr/vocos-mel-24khz`) fine-tuned
  on his training audio (`train_vocoder.py`; held-out mel L1 0.143 stock, 0.118 at step 5,000), and Matcha
  retrained on that vocoder's features (`features24.py`, `train.py --rate 24000`).
- Training audio: the studio-chain audio (v3, `kept-v3.jsonl`). Jeremy: "L2 is more me".
- The 80-band model is widened to 100 bands by frequency (new bands copy the old band at the same frequency; above
  8 kHz the top band) and its durations start 1.5 times longer (93.75 frames a second). Held-out loss: 5.18 at the
  start, 2.05 at step 2,000, 2.09 at 2,500, 2.14 at 3,000.
- Screech: at noise scale 0.667 the output was 2 to 8 times too jumpy frame to frame and about 7 times too loud above
  8 kHz. More ODE steps (10, 32) did not change it; lower noise did. At 0.2 it measures like the training audio,
  and speaker likeness to his own recording on an unseen line rose from 0.41 to 0.54 (old 16 kHz voice 0.51).
  Jeremy: "N2 fixes it" (`.local/tts-samples/voice-tune/screech-fix-2026-12-15.html`). The phone never sets noise
  scale (sherpa-onnx default 1.0), so the export bakes in a factor of 0.2 (metadata `noise_factor`).
- Export: `.local/candidate-models/tts/matcha-jeremy-zh-24k/` (Matcha step 2,500, 75.7 MB, sample_rate 24000;
  `vocos-24khz-jeremy.onnx`, vocoder step 5,000, 54.2 MB, outputs mag, x, y as sherpa expects). sherpa-onnx 2.0.2
  runs the pair.
- Export bug, fixed 15/12/2026: the export renamed the model's voice tag to "zh jeremy". sherpa-onnx 2.0.2 reads
  that tag to pick its text frontend; with any tag other than "zh en-us" it puts a blank between every token,
  which the fine-tune never trained on. The phone path came out stretched (about 1.3 times) and garbled
  (SenseVoice: "来愣来来了灯都做得下更吧"), while torch and plain onnxruntime on the same IDs were fine (mel
  difference under 0.001). `export_onnx.py` now keeps the shipped tag; both exported models were patched in
  place. The old 16 kHz export (`matcha-jeremy-zh`) had the same bug; Jeremy only heard torch renders of it.
- After the fix, through sherpa-onnx: SenseVoice reads the bench lines with 1 to 3 syllable slips (Xiaolin 0 to
  1). Speaker likeness to his own clip 0.50 to 0.60 (training audio 0.60 to 0.68, Xiaolin 0.05 to 0.10). Same
  length as Xiaolin. PC speed: RTF 0.029 to 0.035 at 2 threads, 0.027 to 0.030 at 4.
- Listening page: `.local/tts-samples/voice-tune/pick-24k-2026-12-15.html` (bench lines, his voice and Xiaolin).
  Jeremy: yes, but "a weird lag glitch" on the second line.
- Comma glitch: sherpa-onnx splits some lines at punctuation and speaks each piece on its own; the voice
  trained on whole lines gave a cut about 100 ms of pause with the fade clipped (about 400 ms inside a whole
  line), and the next piece began with a little noise. Fix: `sherpa_tokens.py` now also writes each line's
  pieces; `split_pieces.py` cuts the training audio at the same places by alignment (MAS with the w3 model),
  each piece keeping at most 300 ms of its pause and starting with 120 ms of silence. 1,073 of 3,774 lines
  are cut (18 dropped). `train.py --init` continued w3 step 2,500 on them (run `w4`, lr 5e-5, 1,500 steps).
  Through sherpa, step 1,000: joins 140 to 200 ms with a smooth fade (Xiaolin about 250 ms), syllable error
  7.2% over 30 renders (approved model 16.9%, Xiaolin 2.8%), likeness 0.46 to 0.64.
  Page: `.local/tts-samples/voice-tune/comma-fix-2026-12-15.html`. Jeremy: B better on lines 2 and 3, worse on
  line 1. Over 10 renders B says 先洗手 as 洗洗手 9 times (approved model: right 5 times, but 马上就 garbled
  every time). Training with the text encoder frozen (run `w5`) was worse (12 to 17%), so it was dropped.
- Not a fault: token durations from this model are uneven (气 about 30 ms, 家 about 650 ms). The shipped
  base model does the same and reads perfectly, so the encoder carries context across tokens.
- Coverage: the training lines use 991 of the 2,060 tone-syllable tokens, 422 of them fewer than 10 times
  (先 xian1: 32 times, never before 洗). Rare syllables are where the voice slips.
- Open: Jeremy and his partner judge likeness and tones. Then a row in `config/neural-voice.json` (needs his yes;
  the manifest also needs the new vocoder file).

### Shipped to the phone, 15 December 2026

- Jeremy: "Ship B now" (w4 step 1,000, comma joins fixed; rare-syllable lines left for later). Exported over
  `.local/candidate-models/tts/matcha-jeremy-zh-24k/model-steps-3.onnx` (noise factor 0.2, voice tag "zh en-us").
- `config/neural-voice.json`: voice `zh-neural-jeremy` (named Jeremy, 120 Hz measured), model `matcha-jeremy-zh`
  with the shared zh-en tokens, lexicon and rule FSTs (byte-identical) and two files marked `"local": true`:
  `matcha-jeremy-zh.onnx` and `vocos-24khz-jeremy.onnx` (about 130 MB). Local files have no address: the
  installer skips them, and NeuralVoices lists the voice only once both are found at their pinned sizes,
  in the pack folder or the external one. The downloaded voices never wait on them.
- How the files reach the phone (USB, size-checked only):

      adb push .local/candidate-models/tts/matcha-jeremy-zh-24k/model-steps-3.onnx /sdcard/Android/data/com.translater.app/files/voice-models/neural-voices-2026-12/matcha-jeremy-zh.onnx
      adb push .local/candidate-models/tts/matcha-jeremy-zh-24k/vocos-24khz-jeremy.onnx /sdcard/Android/data/com.translater.app/files/voice-models/neural-voices-2026-12/vocos-24khz-jeremy.onnx

  Done on the S24 on 15/12/2026. The voice needs a build with this change and the neural pack installed.
- Later: training lines for rare syllables (991 of 2,060 tone syllables seen, 422 fewer than 10 times).

### Rare-syllable lines, 15 December 2026 (run `w6`)

- `pick_sentences.py --cover` (`syllable_cover.py`) picked 1,500 Tatoeba lines that bring rare tone syllables
  towards 10 uses. Through sherpa's own IDs: 991 to 1,109 syllables used, under 10 uses from 422 to 206.
  CosyVoice 3 (F2), filter, studio chain and piece cut as for v3: 1,339 lines kept (1.04 h), 1,760 rows.
- `train.py --init exp-w4/step-01000.pt --lr 5e-5` on v3 pieces plus the new pieces (6,639 rows, 3.95 h),
  2,000 steps. Held-out loss flat (1.90 to 2.00). Fixed in `train.py`: `synthesise()` runs under
  inference_mode, so a long test line rebuilt the rotary cache as inference tensors and training crashed.
- `measure_voice.py`, through sherpa-onnx (syllable error by SenseVoice, toneless):

  | Voice | Bench 4 x 5 | 20 unseen rare lines x 3 | 先洗手 right of 10 |
  |---|---|---|---|
  | Shipped (w4 step 1,000) | 14.3% | 19.6% | 0 |
  | w6 step 500 | 16.1% | 21.8% | 5 |
  | w6 step 1,000 | 22.2% | 24.8% | 0 |
  | w6 step 1,500 | 14.8% | 26.1% | 1 |
  | w6 step 2,000 | 14.3% | 22.7% | 0 |
  | Xiaolin (stock) | 4.8% | 2.3% | |

  Likeness 0.55 to 0.60 for every fine-tuned row.
- Finding: coverage is not the main cause. The shipped voice is wrong on 13.7% of syllables even on lines it
  trained on (20 lines x 3), against about 1% in its training audio and 2.3% for Xiaolin. Rare syllables add
  only about 6 points. Speaking slower (speed 0.85) did not help (17.7%). The loss is in the fine-tuned model
  or its 3-step, noise-0.2 render path, not in the data.
- Page: `.local/tts-samples/voice-tune/rare-syllables-2026-12-15.html` (A shipped, B w6 step 500).
  Jeremy: "Keep A". The shipped voice stays; w6 is not exported.

### Why the voice loses syllables, 15 December 2026

- Question: the shipped voice misses 13.7% of syllables on its own training lines (training audio about 1%,
  Xiaolin 2.3%). Tool: `diagnose_voice.py` renders training lines in torch, piece by piece as sherpa speaks
  them, with one setting changed at a time; `measure_voice.py --wavs` scores the renders. 20 lines
  (`seen-test.txt`) x 3 renders, syllable error by SenseVoice.

  | Case (shipped checkpoint, w4 step 1,000) | Error |
  |---|---|
  | Training audio | 1.1% |
  | Training audio through the 24 kHz vocoder (round trip) | 1.5% |
  | As shipped: 3 steps, noise 0.2 (torch; sherpa gives 13.7 to 14.9%) | 14.1% |
  | 8 steps / 16 steps | 12.7% / 12.8% |
  | Noise 0 / 0.1 / 0.3 | 14.9% / 14.6% / 13.7% |
  | Durations from the training audio (MAS) instead of predicted | 13.8% |
  | Stock base model, same torch path (16 kHz vocoder) | 1.0% |

- Ruled out: the vocoder, ODE steps, the noise factor and the duration predictor. With the true durations the
  decoder still blurs the same syllables in every draw (汤姆 heard as 当木 or 他们, 学习 as 习). The loss is in
  what the fine-tuned model has learned to say.
- Cause: under-training, made worse by the 24 kHz widening. Error falls with training steps in every run:

  | Run | Step 500 | 1,000 | 1,500 | 2,000 | 2,500 | 3,000 |
  |---|---|---|---|---|---|---|
  | v3, 16 kHz, same audio, from the stock model | 17.7% | 14.4% | 11.1% | 7.6% | 5.1% | 5.1% |
  | w3, 24 kHz, widened to 100 bands | | 26.0% | | | 19.0% | 13.3% |

  The widened model starts further back (held-out loss 5.18 against 4.41) and learns slower. The voice was
  picked by held-out loss, which stopped moving near step 2,000 while intelligibility was still improving,
  so it shipped after 3,500 steps in all (w3 2,500 plus w4 1,000). Piece training (w4, continued as w7 for
  6,000 steps) then stalled at 11 to 19%, jumping between checkpoints with no trend (constant learning rate).
  Pieces are harder for every model: lines sherpa speaks in pieces err 15 to 22%, whole lines 6 to 12%.
- The widening also costs generalisation. On 20 unseen rare lines (`rare-test.txt`, through sherpa): 16 kHz v3
  step 3,000 10.1%, every 24 kHz model 15 to 19%.
- Best fix found (run `w8`, then `w9`): w3 step 3,000 continued on whole lines for 4,000 steps (w8, 8.8%),
  then on whole lines plus pieces (`kept-v3-mixed.jsonl`) for 6,000 steps (w9), and the weights of w9 steps
  3,000 to 6,000 averaged (`exp-w9/avg-3000-6000.pt`; a single checkpoint is 10.3 to 12.9%). Exported with
  8 steps (`export_onnx.py` takes steps as a fourth argument). Through sherpa-onnx:

  | Voice | Seen 20 x 3 | Rare unseen 20 x 3 | Bench 4 x 5 | Page lines 7 x 3 | RTF, 2 threads |
  |---|---|---|---|---|---|
  | Shipped | 14.9% | 19.0% | 15.2% | 18.0% | 0.026 |
  | w9 average, 3 steps | 8.5% | 16.1% | 19.1% | | |
  | w9 average, 8 steps | 6.7% | 15.1% | 15.2% | 15.7% | 0.051 |

  Likeness unchanged (0.59 to 0.61). Most of the gain is on lines it trained on; on unseen lines it is 3 to 4
  points. Not a full fix: a 24 kHz voice that reads like the 16 kHz one needs a start that is not widened
  (for example a 100-band base model), not more steps.
- Candidate: `.local/candidate-models/tts/matcha-jeremy-zh-24k-w9avg-s8/` (model-steps-3.onnx with 8 steps
  baked in, plus the same vocoder). Page: `.local/tts-samples/voice-tune/clearer-words-2026-12-15.html`
  (A shipped, B candidate, unseen lines). Line 7 of B has gaps of 40 to 190 ms with no comma; listen for it.
  Nothing pushed to the phone; that needs Jeremy's yes.
- Jeremy: "Ship B" (15/12/2026). B (w9 average, 8 steps) copied over
  `.local/candidate-models/tts/matcha-jeremy-zh-24k/model-steps-3.onnx`; voice A kept beside it as
  `model-steps-3-voice-a.onnx`. `config/neural-voice.json` pins the new file (76,859,593 bytes, sha256 8ed9d69a...).
  The vocoder is unchanged. The phone needs the same `adb push` as before and a build with the new pin: the old
  build looks for 75,743,863 bytes and would not list the voice. Pushed to the S24 on 15/12/2026 (size and sha256
  checked on the phone); the new build is still to install.
