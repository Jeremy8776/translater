"""Stage 2, step 2: everyday Chinese lines for the voice to read, from Tatoeba (CC BY 2.0 FR).

  .local/venv-tts/Scripts/python scripts/voice_tune/pick_sentences.py \
      .local/voice-tune/text/cmn_sentences.tsv .local/voice-tune/text/lines.txt --count 4000

Kept: Simplified script only (Tatoeba mixes in Traditional), 8 to 30 characters, no Latin letters or digits
(the Chinese voice on the phone has no English lexicon and numbers go through rule FSTs, so a line must read
the same to CosyVoice and to sherpa), and every character in the shipped lexicon, so no sound is skipped.
Longer lines are favoured, since the app speaks whole clauses. The draw is seeded, so it repeats.
"""
import argparse
import random
import re
from pathlib import Path

import hanzidentifier

ROOT = Path(__file__).resolve().parents[2]
LEXICON = ROOT / ".local" / "candidate-models" / "tts" / "matcha-icefall-zh-en" / "lexicon.txt"
CJK = re.compile(r"[一-鿿]")
ALLOWED = re.compile(r"^[一-鿿，。！？、；：“”‘’…（）《》—]+$")


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("source", type=Path)
    parser.add_argument("target", type=Path)
    parser.add_argument("--count", type=int, default=4000)
    parser.add_argument("--seed", type=int, default=14122026)
    args = parser.parse_args()

    known = {line.split(maxsplit=1)[0] for line in LEXICON.read_text(encoding="utf-8").splitlines() if line.strip()}
    known = {word for word in known if len(word) == 1}
    seen, kept = set(), []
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
    rng = random.Random(args.seed)
    # Weight by length so clause-length lines dominate without dropping short replies.
    picked = []
    pool = kept[:]
    weights = [len(CJK.findall(text)) for text in pool]
    while pool and len(picked) < args.count:
        index = rng.choices(range(len(pool)), weights=weights)[0]
        picked.append(pool.pop(index))
        weights.pop(index)
    args.target.parent.mkdir(parents=True, exist_ok=True)
    args.target.write_text("\n".join(picked) + "\n", encoding="utf-8")
    chars = sum(len(CJK.findall(text)) for text in picked)
    print(f"{len(kept)} usable of Tatoeba; picked {len(picked)}, {chars} characters "
          f"(about {chars / 5 / 3600:.1f} h at 5 characters a second) -> {args.target}")


if __name__ == "__main__":
    main()
