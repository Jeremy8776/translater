# Simultaneous translation research, 13 December 2026

Jeremy gave a list of 2025 to 2026 papers on simultaneous speech translation, which came from an AI
search summary. This note reads each one against Translater: offline, Chinese and English both ways, on
a Galaxy S24 (8 GB, Hexagon NPU), with the cascade SenseVoice or FireRed, then Hy-MT2-1.8B Q8_0, then
TTS. The question was whether any of it helps the phone speak a translation while the wearer is still
talking.

## Short answer

- No model on the list can replace the cascade. None is both small enough for the phone and trained for
  Chinese to English. The models that cover Chinese only do English to Chinese, need 4 to 7 billion
  parameters, or need training on H100 clusters.
- Three ideas can be borrowed without training: agreement on the translation output, reusing the
  context's KV cache, and trimming the context at the last full stop. These are listed under
  "What Translater can borrow".
- No paper deals with the phone's own speaker playing into its own microphone. All of them assume the
  listener is on another channel. Speaking a translation aloud while the wearer talks is still an echo
  cancellation problem (see `FLUID_INTERPRETATION.md`, "Hear through our own voice").

## Citation check

The search summary got several references wrong. Corrected:

| Given as | Actually |
| --- | --- |
| DOA, "EMNLP 2026" | arXiv 2605.31432 (FBK, May 2026). The venue is not shown on arXiv |
| RFAP and DCAP | arXiv 2609.30839, title has no "RFAP & DCAP". Submitted to ICASSP 2027, not published |
| LALM Direct Activation | arXiv 2509.15692, method called SimulSA |
| SimulStreaming, arXiv 2506.17077 | That ID is CUNI's IWSLT 2025 system paper, which describes SimulStreaming without naming it |
| SimulStreaming, arXiv 2606.03948 | A different paper: CUNI's 1B "pocket" model for IWSLT 2026 |

## The 2025 to 2026 papers

Figures are as the papers state them. Where a reader could see only a summary of a table, the note says
so.

| Paper | What it is | Size | Chinese | Latency, quality | Released |
| --- | --- | --- | --- | --- | --- |
| Hibiki-Zero (2602.11072, Kyutai) | End-to-end speech to speech; learned emit policy tuned by GRPO | 3B | No (French, Spanish, Portuguese, German, Italian to English) | French short-form: end offset 2.1 s, BLEU 35.0, COMET 80.3 | Weights and code (github.com/kyutai-labs/hibiki-zero); licence not checked |
| Hikari (2603.11578, SB Intuitions) | End-to-end speech to text; a WAIT token in the output decides when to write | 0.76B (Whisper-medium) | No (English to Japanese, German, Russian) | English to German StreamLAAL 1.6 s, BLEU 39.1 | Said released; repo not found |
| DOA (2605.31432, FBK) | Training-free emit rule read from decoder self-attention in a speech LLM | Phi-4-MM 5.6B, Qwen3-Omni 30B | No (English to German, Italian); Chinese named as open | English to German: COMET about 0.77 at about 3 s LongYAAL (summary of table) | Apache 2.0, github.com/hlt-mt/simulstream |
| HPO (2604.21045, CMU and NVIDIA, ACL 2026) | GRPO post-training; latency is rewarded only once quality passes a bar | Qwen3-4B plus FastConformer | English to Chinese only | "+7 COMET at 1.5 s"; ablation COMET 0.823 at StreamLAAL 1383 ms | github.com/owaski/HPO; licence not found |
| Attention-based adaptive policies (2609.30839) | Training-free rule on encoder-decoder cross-attention to the newest frames | 55M | No | French to English: BLEU 22.46 at 36 ms AL | Not stated |
| SimulSA (2509.15692, ICASSP 2026) | Trains an audio LLM on cut-off speech so it translates prefixes | Qwen2-Audio 7B | English to Chinese only | +5.1 BLEU at 500 ms chunks | Not stated |
| Google real-time S2ST (blog, Nov 2025) | End-to-end, fixed lookahead of about 2 s, keeps the speaker's voice | Not stated; int8 and int4 | No | "2 second delay" against 4 to 5 s cascades | Not released. Pixel 10's on-device feature is described as a cascade |
| SimulStreaming (2506.17077, CUNI) | AlignAtt on Whisper, then LocalAgreement on the LLM translation, flushed at segment end | Whisper large-v3 plus EuroLLM-9B | English to Chinese gains reported | "About 5 times faster" than Whisper-Streaming | MIT, github.com/ufal/SimulStreaming. Needs a GPU with 10 GB |
| Pocket model (2606.03948, CUNI) | Direct speech to text, Canary 1B with AlignAtt | 1B | 25 languages; Chinese not confirmed | No figures in the abstract | Not checked |

The foundational papers (wait-k, AlignAtt, Translatotron, Seamless, StreamSpeech) were not re-read.
Their ideas are already in the list above or in `FLUID_INTERPRETATION.md`. SeamlessStreaming covers
Chinese, but at about 2B parameters under a non-commercial licence.

## What Translater can borrow

Translater already commits recognised words once they stop changing (`PhraseCommitter`) and translates
each committed clause with the two lines before it as context.

1. **Agreement on the translation, not only the recognition** (SimulStreaming's LLM side). Translate
   the growing clause, speak only the English words that two translations in a row agree on, and
   flush the rest when the clause ends. This is what lets speech start before a Chinese clause
   finishes, despite the change in word order. Cost: Hy-MT2 takes about 1 s per call on the NPU,
   so a second translation per clause roughly doubles translation load. That has to be measured before
   it is built.
2. **Reuse the context's KV cache** (HPO keeps a fixed prefix and a sliding window, re-applying RoPE).
   The two context lines are sent again with every call. If llama.cpp's prompt cache kept them, each
   call would only process the new clause. This needs no training, only a check of how the app calls
   llama.cpp today.
3. **Trim context at the last full stop** (DOA found this better than keeping a fixed number of words).
   Context that ends mid-thought is a possible trigger for the context leaks, but nothing measured so
   far shows that. Worth testing on the context-leak bench (`scripts/context-leak-bench.mjs`).
4. **A fixed lookahead as a ceiling** (Google uses about 2 s). If a clause has not closed after a set
   time, translate what is committed anyway, so long run-on speech still gets spoken.

## Not worth pursuing now

- End-to-end speech-to-speech models (Hibiki-Zero, Google): no Chinese, too large, or not released.
- Attention-based emit rules (DOA, RFAP, AlignAtt): they need attention from a speech decoder, which
  SenseVoice (non-autoregressive) does not have, and llama.cpp does not expose per-head attention.
- Training-based policies (HPO, SimulSA, Hikari): need GPU clusters and aligned Chinese data.
- Worth one later look: CUNI's 1B pocket model (2606.03948), if its 25 languages include Chinese.

## Wider search, 13 December 2026

A second, wider search looked beyond phones: other interpreter apps, conference systems, hearing aids,
full-duplex voice assistants, live captioning and human interpreting. Each item below was read at its
source unless it is marked "search summary only".

### Candidates to measure

| Item | Why it matters | Facts | Next step |
| --- | --- | --- | --- |
| [Hy-MT3-1.8B](https://huggingface.co/tencent/Hy-MT3-1.8B) (Tencent, 24/11/2026) | Direct successor to the app's Hy-MT2 | Apache 2.0 in the metadata (the LICENSE file returned 404, so no territory clause was read). 102 languages. GGUF Q8_0 1.91 GB, Q4_K_M 1.35 GB. Context 8192. Terminology and context prompt templates. No Chinese-English numbers in the card text | Measured 13/12/2026, see "Hy-MT3-1.8B on the checklist" below: more errors than Hy-MT2, not adopted |
| [Hy-SimulMT 30B-A3B](https://github.com/Tencent-Hunyuan/Hy-SimulMT) (Tencent, 26/10/2026) | The only open model built for simultaneous Chinese and English, both ways | Speech to translation, about 3 s StreamLAAL (Tencent's figure). FP8 and GGUF builds. Apache 2.0 (search summary only) | Too large for the phone (30B, 3B active). Use it as a desktop reference for what "good" simultaneous output looks like, and read its emit design |
| [Babelfish](https://arxiv.org/abs/2611.37088) (Timekettle) | Chinese and English both ways, weights released | Qwen3-Omni-30B-A3B with LoRA. LAAL 1.74 s English to Chinese, 2.08 s Chinese to English. Beats Hy-SimulMT on COMET by 2.3 to 2.9 | Borrow the method, not the model (below) |
| [VoxNexus-ASR-zh-28M](https://huggingface.co/voxnexusai/VoxNexus-ASR-zh-28M-v1) | A 28M streaming Mandarin recogniser for sherpa | One set of weights for streaming (0.96 s chunks) and offline. 12.76% CER streaming on its own benchmark. Licence: research free, commercial use needs registration and a "Powered by VoxNexus" credit | Only if FireRed or SenseVoice fall short on streaming. Mandarin only, no dialects |
| [Small-footprint mobile AEC](https://arxiv.org/abs/2508.07561) | Echo removal tested on 40 phones at full volume during double talk | Linear AEC, then a 432k-parameter residual suppressor. ASR WER at full volume 20.24% to 11.72% | No code released. It does show that a small suppressor after the linear stage can work on phones |

### Techniques to borrow from elsewhere

1. **Null steering toward the loudspeaker** (conference systems). Patents put a beam null on the device's
   own speaker, and run echo cancelling on each microphone before beamforming. One filing notes that
   a speaker close to the microphone can be over 30 dB louder than the talker, while a linear echo
   canceller removes about 20 dB ([US 12682910](https://image-ppubs.uspto.gov/dirsearch-public/print/downloadPdf/12682910)).
   That gap would explain why AEC3 alone has not been enough on the S24, but nothing measured here
   confirms it yet. The S24 has more than one microphone, so a fixed null toward its own speaker is
   worth measuring.
2. **Own-voice detection from bone conduction** (hearing aids, earbuds). An accelerometer in the ear
   hears the wearer through the skull and not the room. Earbud and hearing-aid patents use it to tell
   the wearer from everyone else ([Weyer and Jax 2026](https://arxiv.org/abs/2609.02165),
   [OpenEarable](https://open-earable.teco.edu/)). Ordinary Bluetooth earbuds do not expose this, so it
   is a hardware option for later, not a software change.
3. **Personal VAD** ([2204.03793](https://arxiv.org/abs/2204.03793)). A 130k-parameter detector,
   conditioned on the wearer's voiceprint, labels each frame as wearer, other person or silence. The
   app already learns voiceprints, so this could split "me" from "them" during playback.
4. **Re-translation with masking and bias** (Google Translate live captions,
   [1912.03393](https://arxiv.org/abs/1912.03393), [2006.00249](https://arxiv.org/abs/2006.00249)).
   Re-translate the growing clause, hide the last few words until more source arrives, and favour the
   previous translation's words. Google reported this almost removes flicker. For speech, the shown
   text can run ahead while the voice speaks only the masked, stable part.
5. **Chunks as chat turns, so the KV cache only grows** (Conversational SimulMT,
   [2402.10552](https://arxiv.org/abs/2402.10552), code at github.com/yuriak/LLM-SimulMT). Source chunks
   go in as user turns and translations as assistant turns, so nothing is recomputed. Up to 2 times
   faster on Llama2-7B. ExPosST ([2603.14903](https://arxiv.org/abs/2603.14903)) fixes the position
   problem this causes, but needs fine-tuning.
6. **End of sentence means wait** (Babelfish). Feed audio in 320 ms steps. If the model's best next
   token is end of sentence, it has nothing confident to add yet, so wait for more. For Hy-MT2, the text
   version: translate the growing clause, and treat an output that stops early as a wait.
7. **Half duplex as a fallback** ([OpenTraduko](https://github.com/Verlintas/OpenTraduko)). Without
   headphones it stops listening while it speaks. With headphones it listens all the time. It admits it
   can miss the next sentence. Translater already lowers playback to 35% instead, which is the better
   trade, but this is the safe fallback if echo cancelling cannot be made reliable.
8. **Human interpreters' lag** (Chinese and English studies). Professionals run about 3.5 s behind on
   average, and 4 to 5 s when Chinese and English word order differ. They also cut long sentences into
   short independent pieces ("salami"). A target of about 2 s for machine output is already faster than
   a professional, so the gain is in cutting long sentences into self-contained clauses, not in speed.

### Reference implementations

- [InstantCaption](https://github.com/zmxhot/InstantCaption) (Apache 2.0): SenseVoice and Hy-MT2-1.8B on
  Android, the same chain as Translater. On an S25+, Gemma 4 on the NPU through Qualcomm QNN/Genie took
  324 ms per line and Hy-MT2 on the CPU 1,768 ms. First caption 1.46 s after speech starts. Captions
  only, no spoken output, so it has no echo problem to solve. Its QNN/Genie path is worth reading next
  to the app's llama.cpp Hexagon build.
- [offline-interpreter](https://github.com/chosenecho/offline-interpreter): HarmonyOS dev preview with
  SenseVoice, CAM++ speaker clustering, Hy-MT3-1.8B and MeloTTS. Early, unproven on real devices.
- [SimulStreaming](https://github.com/ufal/SimulStreaming) (MIT): the reference for agreement on the
  translation output (see above).

### Watch list (search summary only, not read)

- Dual-stream 2D grid attention ([2609.34902](https://arxiv.org/abs/2609.34902)): Chinese to English on
  Qwen2.5-0.5B with LoRA, beats wait-k by 10 COMET. Needs training. No code.
- MOSS-TTS-Nano (about 0.1B, Chinese and English, streaming on CPU, llama.cpp and ONNX paths) and
  Qwen3-TTS 0.6B: streaming voices that could start speaking before a whole sentence is synthesised.
- Full-duplex dialogue models (Moshi and the [2026 survey](https://arxiv.org/html/2606.19453v1)): they
  listen and speak at once by modelling both streams. Useful framing for barge-in, nothing to adopt.
- Gemma 4 E2B on LiteRT-LM: about 52 tokens per second decode on an Android GPU (Google's figure, S26
  Ultra). No Chinese-English translation figures found.

## Hy-MT3-1.8B on the checklist, 13 December 2026

Question: is Hy-MT3-1.8B better than the app's Hy-MT2 on the Stage 3 checklist (64 lines, both
directions, the app's own prompts with two lines of context)?

Method. The phone was locked, so this ran on the desktop: `scripts/translation-checklist-desktop.py`
feeds `checklist.prompts.txt` through llama-cpp-python 0.3.35 (4 threads) with the app's sampling
(greedy after a 1.05 repetition penalty over 64 tokens, at most 256 tokens), and
`scripts/translation-checklist.mjs score` scores the rows unchanged. The licence was read first:
Hy-MT3's LICENSE.txt is plain Apache 2.0 with "no additional restrictions", so it is usable in the UK.
Both Tencent files were tested, because Tencent's own Hy-MT2 Q8_0 had leaked context until it was
rebuilt from Q4_K_M.

| File | Errors, Chinese to English (151 checks) | Errors, English to Chinese (126) | Context leaks | Median ms, Chinese to English |
| --- | --- | --- | --- | --- |
| Hy-MT2 Q4KM-as-Q8_0 (in the app) | 3 | 0 | 0 | 672 |
| Hy-MT3 Q8_0 (Tencent) | 10 | 1 | 2 | 721 |
| Hy-MT3 Q4_K_M (Tencent) | 10 | 1 | 2 | 595 |

For reference, Tencent's own Hy-MT2 Q8_0 file on the desktop: 51 errors and 13 leaks, Chinese to
English. The app's file on the phone (NPU, 13/12/2026) had 6 errors and 1 leak Chinese to English and
1 error English to Chinese, against 3, 0 and 0 here, so desktop and phone counts are close but not
identical.

Findings.

- Hy-MT3 is worse at both quantisations, so this is the model, not a faulty file.
- Both leaks are real and happen on short idiomatic lines. "恁都饿了吧？中午吃的啥？" came out as the
  line before ("Everyone, come on, sit down, the dumplings are about to be served."), and
  "不用客气，就当是自己家一样。" came out as "You're here, come in quickly, is it cold outside?"
  Hy-MT2 translated both correctly.
- Hy-MT3 also drops meaning the checklist asks for (自己家, 坐, 早点) and misses one Henan dialect word.
- Hy-MT3 writes em dashes in English; harmless for speech, but noted.

Decision: keep Hy-MT2. Retest Hy-MT3 if Tencent publishes a revised file, or with the context leak
check on, since the app would retry these two lines without context.
