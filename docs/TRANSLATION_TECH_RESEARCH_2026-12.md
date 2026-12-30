# Translation technology: what is new, and what helped

22 December 2026. Research to 21 December, benches on 21 and 22 December. Desktop only: nothing here has been run on
the phone. "Published" means the authors' own claim. "Measured" means run here.

## Result

- **One app change was made:** the check that catches a translation repeating an earlier line. It now catches more real
  leaks, and no longer translates ordinary near-repeats twice ("Can I have a fork?" after "Can I have a knife?").
- **Nothing else that needs no download beat the app:** four ways of treating the audio, an earlier decode, other reply
  prompts, and leaving out the earlier lines.
- **FireRedVAD is worth putting on the phone**, once sherpa-onnx releases it. On the desktop it brings Listen's text
  about half a second sooner with no measured loss of accuracy. It is a 2.3 MB speech detector, plain Apache 2.0.
- **Second: Xing-Audio-DialectASR**, a dialect version of the model Listen already uses.

## Measured here

### Listen: decoding the same audio differently

`scripts/listen-decode-bench.py` replays saved `family-zh` room recordings from 14 to 16 September as Listen hears
them. Decodes are charged at 2.4 times desktop time. Error is over the whole script in order.

Nine recordings:

| Option | Error | Lines lost, of 162 |
| --- | --- | --- |
| The app | 11.1% | 2 |
| Every utterance at the same level (-20 dBFS) | 11.0% | 2 |
| Room echo removed (WPE, one channel) | 11.4% | 3 |
| 0.3 s of silence after each utterance | 12.4% | 3 |
| 0.3 s of silence before each utterance | 11.1% | 3 |

Starting the decode at a shorter pause, and throwing it away if speech resumes. Eleven recordings:

| Option | Error | Text ready after speech, median | 90th percentile | Decodes | Thrown away |
| --- | --- | --- | --- | --- | --- |
| The app, 0.5 s pause | 10.5% | 2.67 s | 3.27 s | 238 | 0 |
| Start at 0.3 s | 10.1% | 2.54 s | 3.57 s | 270 | 32 |
| Start at 0.2 s | 10.3% | 2.43 s | 3.72 s | 284 | 46 |

**Not built.** The usual line gains 0.13 to 0.24 s, but the slowest lines come 0.3 to 0.45 s later, because a decode that
will be thrown away still holds the one decoding thread. It also costs 13 to 19% more decodes, so more heat.
A first version of the bench left out early decodes inside talk that runs on to the 4 s cut, and made this look like a
clear win. An app version was written on those figures and removed when the bench was corrected.

Limits. One 18-line script, synthetic voices. The app scores 10.5% here and 9.3% in
[Fluid interpretation](FLUID_INTERPRETATION.md), "Cutting at a quiet moment". The cause of that gap was not looked
into, so compare options within a table, not across documents. Left out: `1789554363250` and `1789564409634`, where the
app heard no words at all, and `1789564208332`, a very noisy run (73% error, no gain from starting early).

### Listen: FireRedVAD instead of Silero

Downloaded with Jeremy's yes on 22 December (`fire_red_vad.onnx`, 2,312,315 bytes, checksum matches the publisher's).
Same threshold, 0.25 s of speech and 0.5 s pause as the app. `scripts/fire-red-vad-probs.py` runs the model as sherpa's
own runtime does. The eleven room recordings, plus clean `family-zh`:

| Detector | Room error | Lines lost, of 198 | Text arrives, against the app | Clean error |
| --- | --- | --- | --- | --- |
| Silero, 0.5 s pause (the app) | 10.5% | 2 | | 5.1% |
| **FireRedVAD on the denoised copy** | **9.5%** | 2 | **0.49 s sooner** | **5.1%** |
| FireRedVAD on the raw audio | 10.1% | 2 | 0.37 s sooner | 5.1% |
| Silero, 0.35 s pause | 9.8% | 2 | 0.20 s sooner | 6.5% |
| Silero, 0.2 s pause | 10.1% | 2 | 0.50 s sooner | 10.6% |

- **Sooner: solid.** On all 11 recordings, by 0.33 to 0.65 s (95% interval). It sees the end of speech about 0.3 s
  earlier for the same pause setting. Some words still arrive later: a tenth of them by 0.5 s or more, pooled over the
  room, clean and across-the-table audio.
- **More accurate: not shown.** Five recordings improved, five got worse, one tied. The interval runs from 2.5 points
  better to 0.4 worse.
- **A shorter pause on Silero is not a free substitute.** Matching the speed takes 0.2 s, which cuts clean speech into 37
  pieces instead of 23 and doubles its error.
- **Very noisy audio is not fixed.** On `1789564208332` error was 75.9% on the denoised copy, 66.2% on raw and 72.7% for
  the app. That is one recording. Across the table (`family-zh-casual`): 27.3%, 26.9% and 29.6%, but the denoised copy
  lost one line of 18.
- Raw audio did about as well as the denoised copy, so the denoiser might not be needed. That would save work on the
  phone, and is worth measuring there.

Before it ships: a sherpa-onnx release with FireRedVAD, then a room run on the phone. An earlier detection change won on
the desktop and lost on the phone.

### Replies: wording the English to Chinese prompt differently

Three new sets of 40 everyday English lines: `replies-en` (ordering and family), `replies-more-en` (written before any
wording was tried) and `replies-elsewhere-en` (travel, shops, health; written after the wordings were fixed).

| Prompt | `replies-en` | `replies-more-en` | `replies-elsewhere-en` | Old checklist, English to Chinese |
| --- | --- | --- | --- | --- |
| The app | 6 | 6 | 5 | 0 |
| "spoken English into everyday spoken Chinese" | 6 | 5 | 4 | 1 |
| Names the setting: family or restaurant | 9 | 7 | not run | 0 |
| The same instruction in Chinese | 4 | 5 | 5 | 0 |

**Not built.** The best wording makes 14 errors in 120 lines against 17, and almost all of that is on the first set. On
the fresh set it ties. Read by eye, both spoken wordings sound more natural ("今晚我请客" for "It's on me tonight", where
the app says "今晚由我承担"), but the Chinese one also adds slips ("你推荐什么吗？"). A Chinese speaker comparing the two
side by side would settle it.

What the app still gets wrong in replies:

| Said | Chinese spoken | What it means |
| --- | --- | --- |
| Just water for me, thanks. | 请给我一些餐巾纸，谢谢。 | Napkins please: the line before leaked in. Now caught, see below |
| Just tea, please. | 请只提供茶。 | Stiff: "provide only tea" |
| Keep the change. | 请留着零钱。 | "Hold on to the coins" |
| It's half ten already. | 已经快十点了 | Nearly ten |
| Can you drop us off here? | 你能把我们送到这里吗？ | Can you take us to here? |
| She's expecting in March. | 她将在三月怀孕。 | She will get pregnant in March |
| I'm off on Thursday. | 我周四出发。 | I set off on Thursday |

Two checks on the last set were corrected after its first run: one failed a right answer (久留) and one passed a wrong
one (怀孕). Both counted the same for every wording.

### Replies: leaving out the earlier lines

Each translation is given the two lines before it for reference. Without them, English to Chinese errors rose from 17 to
25 over the same four sets ("I'll give you a ring" became a finger ring). **Kept.**

### The leak check (built)

When a translation repeats an earlier one, the app takes it as a leak and translates the line again by itself. The check
compared translations only, so it could not tell a leak from a person asking for two similar things. It now also compares
what was said, and calls it a leak when the translation repeats at least half of an earlier line and at least 40 points
more of it than the speaker did (`src/services/translationLeak.ts`).

| Saved desktop and phone outputs, 1,248 lines | Before | After |
| --- | --- | --- |
| Real leaks caught | 21 | 25 |
| Correct lines translated twice for nothing | 12 | 1 |

All 12 were in `near-repeats`, 48 lines written for this (30 English, 18 Chinese). No leak caught before is missed now. A second translation costs about 0.8 s on the phone.

The limits were set with those outputs in view, so the check was then run on 157 saved lines of real room speech. With
two earlier lines, as the app sends, nothing changed. With one, it caught one more real leak and also flagged one sound
line, six times over, whose second translation was better ("around 3 p.m." for 三点多 instead of 3:30).

Not measured on the phone. In a run, read `translation repeated its context` in the log.

### Chinese to English

- 14 vague times and numbers gave 3 errors: 差五分八点 as "five minutes off eight", 五点来钟 as "at five", and 后天 as "the
  next day".
- The recogniser writes 嫩 for the Henan word 恁 ("you lot"), so the app's 恁 rewrite does not fire. Rewriting 嫩都 too
  changed nothing: with the line before as context, the model already says "you all".
- The scorer failed every "don't" written with a curly apostrophe. Fixed, so older counts of negation errors may be
  slightly high.

## Ranked candidates, all published claims

Each needs a download, so each waits for a yes. FireRedVAD has since been downloaded and measured, above.

| | What | Size and licence | Published | What it would take |
| --- | --- | --- | --- | --- |
| 1 | [FireRedVAD](https://huggingface.co/FireRedTeam/FireRedVAD), speech detector | 2.3 MB, Apache 2.0 | F1 97.57 against Silero 95.95; false alarms 2.69% against 9.41% | sherpa-onnx support [merged 10 December](https://github.com/k2-fsa/sherpa-onnx/pull/4467), after the latest release (2.0.4), so the phone waits for the next one |
| 2 | [Xing-Audio-DialectASR](https://huggingface.co/XingChen-AGI/Xing-Audio-DialectASR) ([paper](https://arxiv.org/abs/2612.14389)), dialect fine-tune of Listen's model | 4.7 GB, Apache 2.0 | Dialects 24.85% against 25.60%, and 12.52% against 13.68%. No Henan figure | Our own export and int8 version. Same shape as today's model, so similar speed is expected |
| 3 | [LocalVQE](https://github.com/localai-org/LocalVQE), echo canceller | About 3 MB, Apache 2.0 | Double-talk echo score 4.20 | For Face to face. Test on the saved four-channel recordings first |
| 4 | [VoxNexus-MT-0.6B](https://huggingface.co/voxnexusai/VoxNexus-MT-0.6B) ([paper](https://arxiv.org/abs/2612.13263)), translator | 0.47 GB int4, 0.8 GB int8. Non-commercial, plus Gemma terms | 78.73 against 77.74 for Hy-MT2 on Chinese; 99 against 13 tokens a second on one CPU thread | It takes one sentence with no earlier lines, and those fix pronouns here. Run it on the checklist first |
| 5 | [llama.cpp Hexagon update](https://github.com/ggml-org/llama.cpp/pull/32582) | Code only | Prompt 20 to 50% faster, output -3 to +15% on an S24 Ultra | 88% of our NPU time is output, so expect little. Needs the phone |

## Not worth doing now

- **TEN VAD.** Small and already supported, but [its licence](https://github.com/TEN-framework/ten-vad/blob/main/LICENSE)
  adds terms to Apache 2.0: no use that competes with Agora. It also has more false alarms than Silero in FireRedVAD's
  published table. FireRedVAD is better on both counts.
- **[LIVoice-Simul](https://arxiv.org/abs/2612.26159)**, speech to speech. Only the 4B weights were found, too large for
  the phone. The authors list noisy rooms as future work.
- **Index-Translate-2B.** Larger than Hy-MT2 and below VoxNexus in its paper.
- **Nemotron-3-Diarization.** Labels who spoke, but does not recover overlapped words.
- **Cohere Transcribe 2.0 nano, Rumble-2-Flash.** No dialect or noise results found. Rumble's sherpa card gives only a
  licence (Apache 2.0).
- **New small voices** such as [MOSS-TTS-Nano](https://github.com/OpenMOSS/MOSS-TTS-Nano). The app's voices already
  start in about 0.1 to 0.25 s.
- **Overlapping speech.** No small released model that runs live was found.

Added 30 December, from published pages only. Nothing was downloaded or run:

- **[PersonaPlex](https://github.com/NVIDIA/personaplex)** (NVIDIA, 7B, January 2026). A voice chat partner built on
  Moshi, not a translator: it answers the speaker in a persona. Secondary sources say English only; the model card is
  gated and was not read. The [4-bit version](https://huggingface.co/Codes4Fun/personaplex-7b-v1-q4_k-GGUF) is 4.7 GB,
  and the S24 had 3.63 GB free with the app's models loaded on 13 September. Fine-tuning would have to teach it Chinese
  and translation, and it would still be too large.
- **[NemotronLabs VoiceChat](https://arxiv.org/abs/2609.21967)** (NVIDIA, 11B). Another voice assistant, and larger.
- **[Nemotron 3.5 ASR streaming](https://huggingface.co/nvidia/nemotron-3.5-asr-streaming-0.6b)** (NVIDIA, 0.6B).
  Small enough at about 680 MB int8, with sherpa-onnx exports, but NVIDIA's own Mandarin character error on FLEURS is
  19.3 to 20.6% when told the language, and 19.9 to 22.5% when detecting it.

Not tried: averaging the two microphones, and name repairs in the recogniser (Stage 1c).
