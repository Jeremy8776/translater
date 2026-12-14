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
   Measured 13/12/2026, see "Agreement on the translation output, cost measured" below: 3.3 times the
   NPU time and a new error in about one line in four. Not built.
2. **Reuse the context's KV cache** (HPO keeps a fixed prefix and a sliding window, re-applying RoPE).
   The two context lines are sent again with every call. If llama.cpp's prompt cache kept them, each
   call would only process the new clause. This needs no training, only a check of how the app calls
   llama.cpp today.
   Measured 13/12/2026, see "Reusing the context's KV cache, measured" below: no gain on the NPU,
   not built.
3. **Trim context at the last full stop** (DOA found this better than keeping a fixed number of words).
   Context that ends mid-thought is a possible trigger for the context leaks, but nothing measured so
   far shows that. Worth testing on the context-leak bench (`scripts/context-leak-bench.mjs`).
   Measured 13/12/2026, see "Trimming the context, measured" below: the recogniser writes no full
   stops, and 1 context line leaked more than 2. Not adopted.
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

## Reusing the context's KV cache, measured, 13 December 2026

Question: would keeping the context's KV cache between calls (idea 2 above) make each translation
faster? Measured from the phone bench rows already recorded (`.local\bench\translator-device\
2026-12-13-1317-clauses-3-q4km-as-q8_0-{hexagon,cpu}.tsv`: the app's file and prompt, 22 family-zh
clauses, 3 passes, with and without context) and the model's tokenizer on the PC.

Where the time goes in one call, per backend:

| Backend | Prompt tokens, without / with context | Prompt ms, without / with context | Prompt ms per extra token | Output ms | Prompt share of a call with context |
| --- | --- | --- | --- | --- | --- |
| NPU (in the app) | 24 / 46 | 90 / 84 | -0.2 (flat, about 94 ms fixed) | 612 | 12% |
| CPU (fallback) | 24 / 46 | 236 / 418 | 8.4 | 741 | 36% |

How much of a prompt a cache could keep. The app sends the two lines before as context, so the
window slides: line N-1 is the second context line in one call and the first in the next. Exact prefix
reuse, which is what llama.cpp's prompt cache does, can only keep the tokens up to the first change.
Tokenising the 65 consecutive context prompts: median 42 tokens, of which 7 are shared with the
previous prompt (the label "前文（仅供参考，不要翻译）："), at most 18. The chat template adds the same
2 or 3 tokens to each.

Findings.

- On the NPU, prompt time does not depend on prompt length between 19 and 56 tokens. A call costs
  about 90 ms before the first output token, however many tokens it reuses. KV reuse would save
  nothing measurable in the app as shipped.
- On the CPU fallback, reusing the shared 9 or 10 tokens would save about 80 ms of about 1,160 ms (7%).
- Keeping line N-1's cache too, shifted to its new position (HPO's method), would save about 10 more
  tokens on the CPU. Those cache entries were computed while line N-2 was still in front of them, so
  the output can change, and the leak and checklist scores would need rerunning. Not worth it for
  about 85 ms on the fallback path only.
- The real cost is output: about 53 ms a token on the NPU, 11 to 14 tokens a line. Anything that
  speeds up translation has to shorten or speed up decoding, not the prompt.

Decision: do not build KV reuse. This also lowers the cost estimate for idea 1 (agreement on the
output): a second call on a growing clause costs another full decode, so its price is set by output
tokens, about 0.6 s a call on the NPU.

Method, to repeat: `awk` over the bench TSV (columns `prompt_tokens`, `prompt_ms`, `output_ms`), and
`llama_cpp.Llama(model, vocab_only=True).tokenize()` from `.local\venv-mt` on the context prompts in
`clauses-3.prompts.txt`, counting the common prefix of each pair in order.

## Trimming the context, measured, 13 December 2026

Question: does context that ends mid-thought cause the leaks, so that trimming it (idea 3 above, from
DOA) would help?

First finding: there is no full stop to trim at. The shipped recogniser (FireRed) writes no
punctuation. In the room run on the adopted build, 0 of 157 Chinese lines had any. So DOA's trim cannot
be applied as described. The nearest test is a shorter window: 1 earlier line as context against the
app's 2. That removes the older line, which is the part most likely to belong to another thought.

Method: the 157 recognised lines of the room run, in order, through `scripts/context-leak-bench.mjs`
(new options `--lines` and `--context N`) and `scripts/translation-checklist-desktop.py --name`, on the
desktop with the app's file (Hy-MT2 Q4KM-as-Q8_0), greedy. Leak check as the app runs it, over the same
window as the context. Rows: `.local\bench\translator-device\2026-12-13-230{2,5}-room-ctx{2,1}-*.tsv`,
scores in `room-ctx{2,1}.score.txt`.

| Context | Lines flagged by the leak check | Real leaks among them | 考上哪了 (cousin, female) |
| --- | --- | --- | --- |
| 2 lines (the app) | 7 of 157 | 0 | she 1, he 2, he on retry 1 |
| 1 line | 7 of 157 | 7 | she 1, I 3 |

Findings.

- With 1 line, all 7 flags are real leaks: the line before is rendered with the line.
  "带着表妹一起表妹今年考上大学了" came out 4 times as "He hasn't been back for a few years, but... His
  cousin got into university this year.", and "啤酒还是白酒" 3 times as "What is JEREMY drinking? What
  is beer or baijiu?" or similar. The app's retry would catch these, at the cost of a second call.
- With 2 lines, none of the 7 flags is a wrong translation. 6 are "十八号下午三点多高铁东站" as "They
  will arrive on the 18th at around 3 p.m. at East High-speed Railway Station": the subject comes from
  the context two lines back, which is correct. The check still flags it, so each costs a retry.
- 1 line also got the pronoun wrong more often ("Where did I get in?" 3 times).
- The desktop did not reproduce the phone's 好上哪了 leak with either window ("How is he doing now?"
  and "How's it going?"), so desktop and phone leak counts are not interchangeable.
- 87 of 157 final translations differ in wording between the two windows. There is no reference here,
  so this is not a quality score.

Decision: keep 2 context lines. A shorter window leaked more, not less, so nothing here supports
"context ending mid-thought causes leaks". Revisit sentence-bounded context only if the recogniser
gains punctuation. Open: the leak check flags correct translations that take a subject from the
context (6 extra retries here); not seen in the phone replay of the same run.

## Leak check flags on correct lines, checked, 13 December 2026

Question: why did the leak check flag correct translations in the 2-line run above, and can it stop?

Cause, from the rows. Both cases fire the 60% rule (an earlier translation with at least 3 words, most
of them reappearing), not the length rule. The earlier lines are short, so 2 or 3 ordinary words
reach 60%:

- "十八号下午三点多高铁东站" as "They will arrive on the 18th at around 3 p.m. at East High-speed Railway
  Station" after "What day will they arrive?": 3 of 5 words (will, they, arrive).
- "考上哪了" as "Where did he get into university?" after "Got into university": 2 of 3.

The same 东站 flag appears in the phone bench rows: Q4_K_M on the NPU and the app's file on the CPU,
3 of 66 lines each. The app's file on the NPU had none, and neither did the phone room run. A false flag
costs one retry (about 0.7 s on the NPU), and the line is then shown and spoken from the retry
translation. For 东站 that is still correct ("At around 3 p.m. on the 18th, at the East High-speed
Railway Station"). For 考上哪了 it is worse ("Where did I get in?").

Two fixes were tried against every scored run on hand (8 phone bench runs of 66 lines, the 2 desktop
room runs of 157 lines), by replaying the leak check before and after.

| Fix | False flags cleared | Real leaks lost |
| --- | --- | --- |
| The 60% rule also needs 3 words of the earlier line in a row, in order | 13 lines (东站 in 3 runs, 考上哪了); not the Q4_0 file's 东站 | 9 lines in 3 runs |
| After a retry, keep the context translation when at most a third of its words are missing from the retry translation | 东站, all variants | None on this data, but the margin is thin |

- The first fails because a real leak does not copy the earlier translation. It translates the
  earlier Chinese again, so the wording changes: "He hasn't come back for several years, but..." came
  back as "He hasn't been back for a few years, but...", with no 3 words in a row.
- The second uses the retry the app already makes: words the context translation adds beyond the
  line-alone translation are what the context put in. Across 39 distinct flagged translations, the correct
  ones (东站) added 20 to 33% new words and the real leaks 39 to 100%. The gap is 6 points, on one
  sentence type. 考上哪了 (correct) sits at 50%, among the leaks, so this would not fix it.

Decision: no change to the check for now. False flags cost one retry and are rare on the app's file
on the NPU (none in 66 bench lines and none in the room run), while a missed leak speaks the wrong
sentence. Revisit the retry comparison when more phone runs give flagged lines to label. Tools:
`.local\bench\translator-device\why.mjs` (which rule fired, per flagged line) and `extra.mjs` (new-word
share per flagged line, over a folder of score files).

## Agreement on the translation output, cost measured, 13 December 2026

Question: what would idea 1 (SimulStreaming's agreement on the output) cost, and what would it buy?

Method: `scripts/agreement-bench-desktop.py`, desktop, the app's file, on the 157 room-run lines. Each
line is translated again every 2 characters (about 0.5 s of speech), with the app's prompt and two
context lines (`scripts/GrowingPrompts.java`, built by TranslationPrompt). English words that two
translations in a row agree on are committed and fed back as the start of the answer, so later calls
must continue them. One last call finishes the line. Baseline: the whole line once, as the app does
now; it matched the earlier desktop run word for word. Phone NPU time is estimated from the phone bench
(94 ms a call plus 53.7 ms an output token). Speech time assumes 4 characters a second; this rate was
not measured on the recordings. Rows: `.local\bench\translator-device\
2026-12-13-2331-room-grow2-agreement-desktop.tsv`.

| | Agreement | Today |
| --- | --- | --- |
| Calls per line | 5.3 (up to 11) | 1 |
| Estimated NPU time per line | 2,342 ms | 719 ms |
| NPU busy, share of speech time | 93% | 29% |
| English words ready before the line ends | 41% (first word at a third of the line, median; 99 of 157 lines) | 0% |
| Final text the same as today's | 70 of 157 | |
| Lines with a clear new error | 37 of 157 | 0 on the same checks |

The new errors come from committing words before the Chinese is complete, which the model then has
to continue:

- Chinese left in the English, 12 lines: "This is 韭菜 and egg; that is pork and cabbage."
- Broken or wrong words, 18 lines: "the dumplings iced up", "she iced up to university", "He will be
  riving tomorrow", "That day I had a 12-hour break".
- Wrong meaning, 6 lines: 中午吃的啥 as "Let's eat at noon.", 郑州大学学医的 as "Zhengzhou University
  studies medicine", 这二位喝啥啤酒还是白酒 as "These two are drinking what kind of beer? Or white
  wine?".
- One context leak.

The checks were chosen from the agreement output, so they count only new errors, not every error.

Findings.

- Cost: 3.3 times today's NPU time. At 4 characters a second the NPU would be busy 93% of the time
  someone speaks, so a queue would form in any fast exchange, and that delay would cancel the early
  start.
- Benefit: 41% of the English is ready before the line ends. That is a real gain, but only if speech
  could start on it.
- Quality: Chinese puts the verb and object late, so the first words agreed are often wrong, and once
  committed they cannot be taken back. About one line in four gets a new, clear error.

Decision: do not build it. Smaller variants (a longer step, committing only at a pause or a comma)
would cut the cost but not the cause of the errors. Of the borrowed ideas, the two left need audio
recorded on the phone: the beam null toward the phone's speaker (several microphones), and personal VAD.

## Agreement for English to Chinese (Speaker mode), measured, 14 December 2026

Question: Speaker mode says the wearer's English aloud in Chinese. Would agreement on the output let it
start before the wearer finishes a sentence? The 13 December run measured only Chinese to English.

Method: the same script, `scripts/agreement-bench-desktop.py --to-chinese`, with the app's file on the
desktop. Prompts come from `GrowingPrompts.java` with `EN ZH`, which grow a line one word at a time
(about 0.4 s of speech). Agreement is on Chinese characters. Lines: 210, in
`.local/bench/translator-device/en-speaker.lines.txt`. 30 are the scripted English checklist lines, and
180 are English lines that the S24 recognised in recorded sessions, so many are garbled. Speech time
assumes 2.5 English words a second. This rate was not measured. Rows:
`.local/bench/translator-device/2026-12-14-1308-en-speaker-agreement-desktop.tsv`.

| | Agreement | Today |
| --- | --- | --- |
| Calls per line | 7.0 (up to 18) | 1 |
| Estimated NPU time per line | 1,808 ms | 513 ms |
| NPU busy, share of speech time | 65% | 18% |
| Chinese ready before the line ends | 56% of characters (199 of 210 lines) | 0% |
| First text ready | at 36% of the line, median 1.6 s of speech before it ends | at the end |
| Final text the same as today's | 54 of 210 | |
| Lines with a clear new error | 30 of 210 (14%); 3 of the 30 scripted lines | |

All 156 changed lines were read by hand. Most changes are rewordings or a different, acceptable word
order. The clear new errors:

- Wrong word order, 8 lines. English puts "tonight" or "today" last, Chinese before the verb, and the
  verb was already committed: "我永远无法完成它们今晚", "有多少个你做了？", "我正在开车回明天早上".
- Wrong tense, 5 lines. "I'm driving" was committed as 我正在开车 (driving now) before "in the
  morning" arrived.
- Wrong meaning, 13 lines. "Thank you for inviting us" became "谢谢。请允许我们参加。", "how many did she
  make" became 到底有多少人呢 (how many people), "you're going to understand" became 你要去理解.
- Earlier lines leaked into the answer, 4 lines: "我们永远也完成不了它们" added to an unrelated line.

The checks were chosen from the agreement output, so they count only new errors.

Findings.

- Cost: 3.5 times today's NPU time. The NPU would be busy 65% of the time the wearer speaks, against
  93% for Chinese to English, so a short burst is fine but a long monologue would queue.
- Benefit: real. Half of the Chinese is ready before the wearer stops, and the first words come about
  1.6 s early, before NPU time.
- Quality: better than Chinese to English (one line in seven, not one in four), but the cause is the
  same. The information that decides the Chinese verb and its position (a time word, "in the morning")
  comes last in English. Spoken Chinese cannot be taken back.

Recommendation: do not build it yet. Test Speaker mode at each pause first. If the wait at a pause is
what bothers Jeremy, the cheaper variant to measure next is committing at a comma or a short pause
only, which needs no extra calls. Revisit agreement only if that is not enough, and only with a rule
that holds back a verb until a time word has had a chance to arrive.

## Speaker mode a phrase at a time, measured, 14 December 2026

Jeremy wants Speaker mode to play "as I am speaking", with only a small delay. Question: what do
phrase-sized translations give, against whole lines?

First finding: the app already does this. With SenseVoice, `RollingRecognizer` re-decodes every 0.5 s
and `RollingCommit` releases text at each comma and full stop. Speaker mode therefore already translates
a phrase at a time, not a sentence at a time. The 180 recorded lines in the bench are those pieces, so
only 43 of the 210 lines split any further.

Method: `scripts/PhrasePrompts.java` cuts each line at its commas and sentence marks, joins a piece of
three words or fewer ending in a comma to the next one (as the session does), and gives each phrase the
app's prompt with the two phrases before it as context. `scripts/phrase-bench-desktop.py` translates
them with the app's file, then models the timing on the phone. Whole lines are the baseline rows of the
agreement run. Rows: `.local/bench/translator-device/2026-12-14-1322-en-speaker-phrases-desktop.tsv`.

The timing is a model, with these figures:

- Speech at 2.5 English words a second (assumed).
- A phrase is ready 0.75 s after its comma (rolling decodes) and 0.4 s after the end of a line.
- NPU time from the phone bench. 0.44 s to the first audio (a published figure, not measured on the S24).
- Chinese audio takes 0.49 s plus 0.296 s a character. This was fitted to 76 Chinese playback marks in
  the S24 recordings. It is about 3.4 characters a second.

| | Phrases | Whole lines |
| --- | --- | --- |
| NPU time per line | 539 ms | 513 ms (1.05 times) |
| Audio starts after the words end, median (90th) | 1.4 s (2.2 s) | 1.3 s (1.6 s) |
| First audio, on the 43 lines that split | 1.9 s earlier, median (up to 4.5 s) | |
| Lines with a clear new error | 2 of 210 | |

All 43 changed lines were read. The two errors: one context leak ("Yeah, hi, it's not too bad
actually," took on 好了，大家，趁不冷赶紧吃吧 from the line before; the session's `repeatsEarlier`
check may catch it), and one tense ("I'm driving in the morning," as 早上我正在开车). Phrases also
cut some lines into stiff pieces ("I think." as 我认为。 on its own, "tonight." as 今晚。) that are
still correct.

The real limit is the voice, not the translation. Jeremy's English becomes 1.53 Chinese characters a
word, so at 2.5 words a second the phone must say about 3.8 characters a second. It says about 3.4, plus
about 0.5 s for each utterance. Over 30 scripted lines spoken back to back, the model fell 13 s behind
with whole lines and 30 s with phrases, because each phrase adds that fixed cost. The model leaves out
the output queue, which joins waiting lines and speeds up to 1.5 times. So the real lag is smaller, but
it still grows in a long monologue.

Holding the phone near his mouth helps. His voice reaches the microphones far louder than the room, and
the phone's own speaker is no nearer than before, so the echo is quieter compared with his voice. It
does not solve the echo: the phone plays while he talks, and the microphones still hear it.

Recommendation: keep phrase-at-a-time (it costs nothing extra and makes few errors). Do not add
agreement. To keep up in real time, measure the voice next: a faster Chinese rate while he holds, and
joining phrases while one is still playing.
