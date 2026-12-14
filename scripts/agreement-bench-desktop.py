"""What agreement on the translation output would cost, on the desktop, before anything is built.

The idea (SimulStreaming, LocalAgreement-2): translate a Chinese line again each time it grows, and
commit only the English words two translations in a row agree on, so speech can start before the line
ends. Committed words are fed back as the start of the answer, so later translations must continue them.
When the line is complete, one last call finishes the translation from what is committed.

For each line this runs every growing prompt from `GrowingPrompts.java` (the app's prompt and context,
built by TranslationPrompt), then the whole line once without anything committed: the app's call today,
as the baseline. Decoding follows the app: the model's chat template, tokenised as translator_core.h does
(special tokens parsed, BOS added), greedy after a 1.05 repetition penalty over the last 64 tokens.

Phone cost is estimated from the phone bench of the app's file (FLUID / research doc, 13/12/2026): on
the NPU a call is about NPU_FIXED_MS plus NPU_TOKEN_MS per output token, whatever the prompt length.
Speech time assumes SPEECH_CHARS_PER_S Chinese characters a second (shortcut: a typical conversational
rate, not measured on the family recordings; replace with timestamps from a replay if this goes further).

English to Chinese (--to-chinese): prompts from GrowingPrompts with FROM EN and TO ZH, which grow a word
at a time. Agreement is then on Chinese characters, committed text is fed back without spaces, and
speech time assumes SPEECH_WORDS_PER_S English words a second (shortcut: a typical conversational rate,
not measured on the wearer's recordings).

Usage (from the app folder, the venv with llama-cpp-python 0.3.35, PYTHONIOENCODING=utf-8):
  java -cp CLASSES com.translater.translate.GrowingPrompts LINES.txt .local/bench/translator-device/NAME.prompts.tsv STEP
  .local/venv-mt/Scripts/python.exe scripts/agreement-bench-desktop.py MODEL.gguf NAME
  .local/venv-mt/Scripts/python.exe scripts/agreement-bench-desktop.py MODEL.gguf NAME --rows ROWS.tsv   (summary only)
"""
import argparse
import difflib
import re
import statistics
import time
from datetime import datetime
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
FOLDER = ROOT / ".local" / "bench" / "translator-device"
MAX_TOKENS = 256
NPU_FIXED_MS = 94
NPU_TOKEN_MS = 53.7
SPEECH_CHARS_PER_S = 4.0
SPEECH_WORDS_PER_S = 2.5
TEMPLATE = "<｜hy_begin▁of▁sentence｜><｜hy_User｜>{prompt}<｜hy_Assistant｜>"


def norm(word: str) -> str:
    return re.sub(r"[^\w']", "", word.lower())


def units(text: str, chinese: bool) -> list[str]:
    """The pieces agreement counts: words for English output, characters for Chinese."""
    return [c for c in text if not c.isspace()] if chinese else text.split()


def joined(pieces: list[str], chinese: bool) -> str:
    return "".join(pieces) if chinese else " ".join(pieces)


def agreed(a: list[str], b: list[str]) -> int:
    """Words at the start of b that a also starts with, ignoring case and punctuation."""
    count = 0
    while count < min(len(a), len(b)) and norm(a[count]) == norm(b[count]):
        count += 1
    return count


def run(model: str, name: str, chinese: bool) -> Path:
    from llama_cpp import Llama

    llm = Llama(model_path=model, n_ctx=2048, n_threads=4, seed=1, verbose=False, last_n_tokens_size=64)
    rows = [line.split("\t", 3) for line in (FOLDER / f"{name}.prompts.tsv").read_text(encoding="utf-8").splitlines() if line]

    def call(prompt: str, committed: str) -> tuple[str, int, int, float]:
        text = TEMPLATE.format(prompt=prompt.replace("\\n", "\n")) + committed
        tokens = llm.tokenize(text.encode("utf-8"), add_bos=True, special=True)
        llm.reset()
        began = time.perf_counter()
        result = llm.create_completion(tokens, temperature=0.0, top_k=1, top_p=1.0, repeat_penalty=1.05, max_tokens=MAX_TOKENS)
        ms = (time.perf_counter() - began) * 1000
        return result["choices"][0]["text"].replace("\t", " ").replace("\n", " "), len(tokens), result["usage"]["completion_tokens"], ms

    out = []
    by_line: dict[str, list[list[str]]] = {}
    for row in rows:
        by_line.setdefault(row[0], []).append(row)
    for number, prompts in by_line.items():
        committed: list[str] = []
        previous: list[str] | None = None
        for line, cut, length, prompt in prompts:
            final = cut == length
            prefix = joined(committed, chinese)
            text, prompt_tokens, produced, ms = call(prompt, prefix + ("" if chinese else " ") if committed else "")
            words = committed + units(text, chinese)
            if not final and previous is not None:
                keep = agreed(previous, words)
                if keep > len(committed):
                    committed = words[:keep]
            previous = words
            out.append(f"{line}\t{cut}\t{length}\tgrow\t{prompt_tokens}\t{produced}\t{ms:.0f}\t{joined(committed, chinese) if not final else ''}\t{joined(words, chinese)}")
            print(f"{line}/{len(by_line)} {cut}/{length} {joined(words, chinese)}", flush=True)
        text, prompt_tokens, produced, ms = call(prompts[-1][3], "")
        out.append(f"{number}\t{prompts[-1][2]}\t{prompts[-1][2]}\tbaseline\t{prompt_tokens}\t{produced}\t{ms:.0f}\t\t{text.strip()}")
    stamp = datetime.now().strftime("%Y-%m-%d-%H%M")
    path = FOLDER / f"{stamp}-{name}-agreement-desktop.tsv"
    path.write_text("line\tcut\tlength\tkind\tprompt_tokens\toutput_tokens\tdesktop_ms\tcommitted\ttranslation\n" + "\n".join(out) + "\n", encoding="utf-8")
    return path


def npu_ms(output_tokens: int) -> float:
    return NPU_FIXED_MS + NPU_TOKEN_MS * output_tokens


def summarise(path: Path, chinese: bool) -> None:
    rate = SPEECH_WORDS_PER_S if chinese else SPEECH_CHARS_PER_S
    header, *body = path.read_text(encoding="utf-8").splitlines()
    names = header.split("\t")
    rows = [dict(zip(names, line.split("\t"))) for line in body if line]
    lines = sorted({row["line"] for row in rows}, key=int)
    calls, grow_ms, base_ms, speech_s, early, total, same, similarity, first_at, lead_s = [], 0.0, 0.0, 0.0, 0, 0, 0, [], [], []
    examples = []
    for number in lines:
        grow = [row for row in rows if row["line"] == number and row["kind"] == "grow"]
        base = next(row for row in rows if row["line"] == number and row["kind"] == "baseline")
        length = int(base["length"])
        calls.append(len(grow))
        grow_ms += sum(npu_ms(int(row["output_tokens"])) for row in grow)
        base_ms += npu_ms(int(base["output_tokens"]))
        speech_s += length / rate
        final = units(grow[-1]["translation"], chinese)
        before = units(grow[-2]["committed"], chinese) if len(grow) > 1 else []
        early += len(before)
        total += len(final)
        first = next((int(row["cut"]) for row in grow[:-1] if row["committed"]), None)
        if first is not None:
            first_at.append(first / length)
            # Speech time between the first committed text and the end of the line, before NPU time.
            lead_s.append((length - first) / rate)
        ratio = difflib.SequenceMatcher(None, [norm(w) for w in final], [norm(w) for w in units(base["translation"], chinese)]).ratio()
        similarity.append(ratio)
        same += ratio == 1.0
        examples.append((ratio, number, joined(final, chinese), base["translation"]))
    print(f"{path.name}")
    print(f"lines {len(lines)}, calls per line mean {statistics.mean(calls):.1f} (max {max(calls)})")
    print(f"estimated NPU time per line: agreement {grow_ms / len(lines):.0f} ms, today {base_ms / len(lines):.0f} ms ({grow_ms / base_ms:.1f} times)")
    print(f"estimated NPU busy share of speech time at {rate} {'words' if chinese else 'chars'}/s: agreement {grow_ms / 1000 / speech_s:.0%}, today {base_ms / 1000 / speech_s:.0%}")
    print(f"final {'Chinese characters' if chinese else 'English words'} committed before the line ended: {early} of {total} ({early / total:.0%})")
    if lead_s:
        print(f"first committed text ahead of the line's end: median {statistics.median(lead_s):.1f} s of speech (before NPU time)")
    print(f"lines with an early word: {len(first_at)} of {len(lines)}; first word committed at median {statistics.median(first_at):.0%} of the line" if first_at else "no early words")
    print(f"final translation identical to today's: {same} of {len(lines)}; word similarity median {statistics.median(similarity):.2f}")
    print("least similar:")
    for ratio, number, final, base in sorted(examples)[:12 if not chinese else 400]:
        if ratio == 1.0:
            break
        print(f"  {number}\t{ratio:.2f}\tagreement: {final}\n  \t\ttoday:     {base}")


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("model")
    parser.add_argument("name")
    parser.add_argument("--rows")
    parser.add_argument("--to-chinese", action="store_true")
    args = parser.parse_args()
    summarise(Path(args.rows) if args.rows else run(args.model, args.name, args.to_chinese), args.to_chinese)


if __name__ == "__main__":
    main()
