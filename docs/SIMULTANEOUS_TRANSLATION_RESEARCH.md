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
