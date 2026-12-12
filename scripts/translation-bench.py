"""Translation bench: compare an on-device LLM translator with what ML Kit produced on the phone.

Usage (from the app folder):
  python scripts/translation-bench.py [--model .local/candidate-models/hy-mt2-1.8b/Hy-MT2-1.8B-Q4_K_M.gguf]
      [--recordings 6] [--script family-clean] [--context]

Sources come from two places: the `entry` lines that recent replay recordings logged (id|from>to|
original|translated, so the phone's ML Kit output is shown beside the candidate), and the reference
lines of a scripted conversation. Everything runs locally on the CPU; nothing is uploaded or spoken.
With --context, the previous two source lines are given to the model as background, which is how the
app would use it in a conversation.

Prompts and sampling follow the Hy-MT2 model card (temperature 0.7, top_p 0.6, top_k 20, repetition
penalty 1.05), with a fixed seed so runs are comparable.
"""
import argparse
import csv
import time
from pathlib import Path

from llama_cpp import Llama

ROOT = Path(__file__).resolve().parents[1]
DEFAULT_MODEL = ROOT / ".local" / "candidate-models" / "hy-mt2-1.8b" / "Hy-MT2-1.8B-Q4_K_M.gguf"
NAMES = {"ENGLISH": "English", "CHINESE": "Chinese"}


# Henan words that Hy-MT2 read as Mandarin on family-zh ("得劲" as "effective", "中" as "Mmhm").
GLOSSARY = "中＝好/行（okay）；得劲＝好吃/舒服（tasty, good）；恁＝你们/您（you）；木有＝没有；咋＝怎么；啥＝什么；明儿个＝明天；后儿个＝后天；夜儿个＝昨天；白＝别（don't）"


def prompt(text: str, target: str, context: list[str], glossary: bool = False) -> str:
    background = ""
    if context:
        joined = "\n".join(context)
        background = (f"参考下面的上下文：\n{joined}\n\n" if target == "CHINESE" else f"Context of the conversation so far:\n{joined}\n\n")
    if glossary and target == "ENGLISH":
        background = f"说话人来自河南，可能用方言词：{GLOSSARY}\n\n" + background
    if target == "ENGLISH":
        return f"{background}将以下文本翻译成英语，注意只需要输出翻译后的结果，不要额外解释：\n\n{text}"
    return f"{background}Translate the following text into Chinese. Note that you should only output the translated result without any additional explanation:\n\n{text}"


def recorded_entries(count: int) -> list[tuple[str, str, str]]:
    """(target, source, ML Kit translation) from the newest recordings, first occurrence of each source."""
    seen: set[str] = set()
    rows: list[tuple[str, str, str]] = []
    files = sorted((ROOT / ".local" / "recordings").glob("*.events.tsv"), key=lambda path: path.stat().st_mtime, reverse=True)[:count]
    for path in files:
        for row in csv.DictReader(path.open(encoding="utf-8"), delimiter="\t"):
            parts = row["value"].split("|") if row["type"] == "entry" else []
            if len(parts) >= 4 and parts[2] not in seen:
                seen.add(parts[2])
                rows.append((parts[1].split(">")[1], parts[2], parts[3]))
    return rows


def script_lines(name: str) -> list[tuple[str, str, str]]:
    path = ROOT / "config" / "test-conversations" / f"{name}.tsv"
    rows = []
    for row in csv.DictReader(path.open(encoding="utf-8"), delimiter="\t"):
        target = "ENGLISH" if row["voice"].startswith("zh-") else "CHINESE"
        rows.append((target, row["text"], ""))
    return rows


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--model", type=Path, default=DEFAULT_MODEL)
    parser.add_argument("--recordings", type=int, default=6)
    parser.add_argument("--script", default="family-clean")
    parser.add_argument("--context", action="store_true")
    parser.add_argument("--threads", type=int, default=8)
    parser.add_argument("--glossary", action="store_true", help="tell the model about Henan dialect words when translating into English")
    args = parser.parse_args()

    llm = Llama(model_path=str(args.model), n_ctx=2048, n_threads=args.threads, seed=0, verbose=False)
    timings: list[float] = []
    for title, rows in (("phone recordings (ML Kit beside)", recorded_entries(args.recordings)), (f"script {args.script}", script_lines(args.script))):
        print(f"\n=== {title}")
        history: list[str] = []
        for target, source, mlkit in rows:
            began = time.perf_counter()
            result = llm.create_chat_completion(
                messages=[{"role": "user", "content": prompt(source, target, history[-2:] if args.context else [], args.glossary)}],
                temperature=0.7, top_p=0.6, top_k=20, repeat_penalty=1.05, max_tokens=256, seed=0)
            elapsed = time.perf_counter() - began
            timings.append(elapsed)
            output = result["choices"][0]["message"]["content"].strip()
            print(f"  {source}\n    Hy-MT2 ({elapsed * 1000:.0f} ms): {output}" + (f"\n    ML Kit: {mlkit}" if mlkit else ""))
            history.append(source)
    if timings:
        timings.sort()
        print(f"\n{len(timings)} translations, median {timings[len(timings) // 2] * 1000:.0f} ms, worst {timings[-1] * 1000:.0f} ms on {args.threads} desktop threads")


if __name__ == "__main__":
    main()
