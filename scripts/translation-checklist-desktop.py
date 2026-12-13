"""Stage 3 checklist prompts on the desktop, for comparing translation model files without the phone.

Reads the prompts that `node scripts/translation-checklist.mjs prepare NAME` wrote (one per line, newlines
escaped as \\n), runs each through the model's own chat template with the app's sampling (greedy after a
1.05 repetition penalty over the last 64 tokens, at most 256 new tokens, as translator_core.h and
LlmTranslatorModule.java do), and writes rows in the phone bench's format, so
`node scripts/translation-checklist.mjs score NAME ROWS.tsv` scores them unchanged.

Desktop timings are not phone timings; compare models with each other here, not with the S24.

Usage (from the app folder, with the venv that has llama-cpp-python 0.3.35):
  .local/venv-mt/Scripts/python.exe scripts/translation-checklist-desktop.py MODEL.gguf LABEL [--name checklist]
"""
import argparse
import statistics
import time
from datetime import datetime
from pathlib import Path

from llama_cpp import Llama

ROOT = Path(__file__).resolve().parents[1]
FOLDER = ROOT / ".local" / "bench" / "translator-device"
MAX_TOKENS = 256


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("model")
    parser.add_argument("label")
    parser.add_argument("--name", default="checklist")
    parser.add_argument("--threads", type=int, default=4)
    args = parser.parse_args()

    prompts = [line.replace("\\n", "\n") for line in (FOLDER / f"{args.name}.prompts.txt").read_text(encoding="utf-8").splitlines() if line]
    began = time.perf_counter()
    llm = Llama(model_path=args.model, n_ctx=2048, n_threads=args.threads, seed=1, verbose=False, last_n_tokens_size=64)
    load_ms = round((time.perf_counter() - began) * 1000)

    rows, totals = [], []
    for index, prompt in enumerate(prompts, start=1):
        began = time.perf_counter()
        result = llm.create_chat_completion(
            messages=[{"role": "user", "content": prompt}],
            temperature=0.0, top_k=1, top_p=1.0, repeat_penalty=1.05, max_tokens=MAX_TOKENS,
        )
        total_ms = round((time.perf_counter() - began) * 1000)
        usage = result["usage"]
        text = result["choices"][0]["message"]["content"].strip().replace("\t", " ").replace("\n", " ")
        rows.append(f"1\t{index}\t{usage['prompt_tokens']}\t0\t{usage['completion_tokens']}\t0\t{total_ms}\t{text}")
        totals.append(total_ms)
        print(f"{index}/{len(prompts)} {total_ms} ms {text}", flush=True)

    stamp = datetime.now().strftime("%Y-%m-%d-%H%M")
    out = FOLDER / f"{stamp}-{args.name}-{args.label}-desktop.tsv"
    out.write_text(
        f"load\t{load_ms} ms\tthreads {args.threads}\tdesktop\n"
        "pass\tline\tprompt_tokens\tprompt_ms\toutput_tokens\toutput_ms\ttotal_ms\ttranslation\n"
        + "\n".join(rows)
        + f"\nsummary\tlines {len(rows)}\tmedian_total_ms {statistics.median(totals)}\tworst_total_ms {max(totals)}\n",
        encoding="utf-8",
    )
    print(out)


if __name__ == "__main__":
    main()
