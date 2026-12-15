"""Stage 2, step 2: everyday Chinese lines for the voice to read, from Tatoeba (CC BY 2.0 FR).

  .local/venv-tts/Scripts/python scripts/voice_tune/pick_sentences.py \
      .local/voice-tune/text/cmn_sentences.tsv .local/voice-tune/text/lines.txt --count 4000

Kept: Simplified script only (Tatoeba mixes in Traditional), 8 to 30 characters, no Latin letters or digits
(the Chinese voice on the phone has no English lexicon and numbers go through rule FSTs, so a line must read
the same to CosyVoice and to sherpa), and every character in the shipped lexicon, so no sound is skipped.
Longer lines are favoured, since the app speaks whole clauses. The draw is seeded, so it repeats.

--cover KEPT (15/12/2026): instead of a random draw, pick lines that cover the tone syllables KEPT has used
fewer than 10 times (syllable_cover.py), weighted by how often they occur in the usable Tatoeba lines. Lines
already in --exclude are skipped.

  .local/venv-tts/Scripts/python scripts/voice_tune/pick_sentences.py .local/voice-tune/text/cmn_sentences.tsv \
      .local/voice-tune/text/lines-r1.txt --count 1500 --cover .local/voice-tune/kept-v3.jsonl \
      --exclude .local/voice-tune/text/lines.txt
"""
import argparse
import json
import random
from collections import Counter
import re
from pathlib import Path

import hanzidentifier

import syllable_cover

ROOT = Path(__file__).resolve().parents[2]
MODEL = ROOT / ".local" / "candidate-models" / "tts" / "matcha-icefall-zh-en"
LEXICON = MODEL / "lexicon.txt"
CJK = re.compile(r"[一-鿿]")
ALLOWED = re.compile(r"^[一-鿿，。！？、；：“”‘’…（）《》—]+$")


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("source", type=Path)
    parser.add_argument("target", type=Path)
    parser.add_argument("--count", type=int, default=4000)
    parser.add_argument("--seed", type=int, default=14122026)
    parser.add_argument("--cover", type=Path, help="Kept lines (with sherpa IDs) whose rare syllables to cover")
    parser.add_argument("--exclude", type=Path, help="Lines already read, one per row")
    args = parser.parse_args()

    lexicon_lines = LEXICON.read_text(encoding="utf-8").splitlines()
    known = {line.split(maxsplit=1)[0] for line in lexicon_lines if line.strip()}
    known = {word for word in known if len(word) == 1}
    seen, kept = set(), []
    if args.exclude:
        seen.update(line.strip() for line in args.exclude.read_text(encoding="utf-8").splitlines())
    for row in args.source.read_text(encoding="utf-8").splitlines():
        parts = row.split("\t")
        if len(parts) < 3:
            continue
        text = parts[2].strip().replace(",", "，").replace("?", "？").replace("!", "！")
        hanzi = CJK.findall(text)
        if not (8 <= len(hanzi) <= 30) or not ALLOWED.match(text) or text in seen:
            continue
        if hanzidentifier.identify(text) not in (hanzidentifier.SIMPLIFIED, hanzidentifier.BOTH):
            continue
        if any(char not in known for char in hanzi):
            continue
        seen.add(text)
        kept.append(text)
    if args.cover:
        picked = cover(kept, lexicon_lines, args.cover, args.count)
    else:
        picked = draw(kept, args.count, args.seed)
    args.target.parent.mkdir(parents=True, exist_ok=True)
    args.target.write_text("\n".join(picked) + "\n", encoding="utf-8")
    chars = sum(len(CJK.findall(text)) for text in picked)
    print(f"{len(kept)} usable of Tatoeba; picked {len(picked)}, {chars} characters "
          f"(about {chars / 5 / 3600:.1f} h at 5 characters a second) -> {args.target}")


def cover(kept: list[str], lexicon_lines: list[str], kept_path: Path, count: int) -> list[str]:
    names = {}
    for line in (MODEL / "tokens.txt").read_text(encoding="utf-8").splitlines():
        parts = line.rsplit(" ", 1)
        if len(parts) == 2 and parts[1].isdigit():
            names[int(parts[1])] = parts[0]
    seen, pairs = Counter(), set()
    for line in kept_path.read_text(encoding="utf-8").splitlines():
        tokens = [names[i] for i in json.loads(line)["ids"] if names.get(i, "")[-1:].isdigit()]
        seen.update(tokens)
        pairs.update(zip(tokens, tokens[1:]))
    words = syllable_cover.load_lexicon(lexicon_lines)
    longest = max(len(word) for word in words)
    candidates = [(text, syllable_cover.segment(text, words, longest)) for text in kept]
    everyday = Counter(token for _, tokens in candidates for token in tokens)
    rare = [t for t in everyday if seen[t] < syllable_cover.FLOOR]
    print(f"{len(seen)} tone syllables in {kept_path.name}; {len(everyday)} in Tatoeba, "
          f"{len(rare)} of them under {syllable_cover.FLOOR} uses ({sum(seen[t] == 0 for t in rare)} never)")
    return syllable_cover.pick(candidates, seen, pairs, everyday, count)


def draw(kept: list[str], count: int, seed: int) -> list[str]:
    rng = random.Random(seed)
    # Weight by length so clause-length lines dominate without dropping short replies.
    picked = []
    pool = kept[:]
    weights = [len(CJK.findall(text)) for text in pool]
    while pool and len(picked) < count:
        index = rng.choices(range(len(pool)), weights=weights)[0]
        picked.append(pool.pop(index))
        weights.pop(index)
    return picked


if __name__ == "__main__":
    main()
