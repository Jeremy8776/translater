"""Score a phone recording of the scripted dinner conversation against its transcript.

Usage (from the app folder):
  python scripts/score-conversation.py .local/recordings/session-*.events.tsv [...]

Aligns the recording to dinner-natural.tsv using the first detected speech in the recording
(Silero VAD on the raw channel against the first scripted line), assigns each final to the
scripted line whose window contains it, and reports an error rate per line: characters for
Chinese, words for English, after removing punctuation and case. Lines with no final score 100%.
The phone's text is printed beside each line, so echo contamination stays visible rather than
hidden inside a number.
"""
import csv
import re
import sys
from pathlib import Path

import numpy as np
import sherpa_onnx
import soundfile as sf

ROOT = Path(__file__).resolve().parents[1]
SCRIPT = ROOT / ".local" / "test-conversations" / "dinner-natural.tsv"
VAD_MODEL = ROOT / ".local" / "candidate-models" / "silero_vad.onnx"
HAN = re.compile(r"[㐀-䶿一-鿿豈-﫿]")


CN_DIGITS = {"零": 0, "一": 1, "二": 2, "两": 2, "三": 3, "四": 4, "五": 5, "六": 6, "七": 7, "八": 8, "九": 9}
EN_NUMBERS = {"one": "1", "two": "2", "three": "3", "four": "4", "five": "5", "six": "6", "seven": "7", "eight": "8", "nine": "9",
              "ten": "10", "fifteen": "15", "fifteenth": "15", "fifty": "50", "fiftieth": "50", "hundred": "100", "first": "1"}


def chinese_number(match: re.Match) -> str:
    """一百 -> 100, 十五 -> 15, 五十 -> 50, 九 -> 9, for 0 to 999."""
    text, total, current = match.group(0), 0, 0
    for character in text:
        if character in CN_DIGITS:
            current = CN_DIGITS[character]
        elif character == "十":
            total += (current or 1) * 10
            current = 0
        elif character == "百":
            total += (current or 1) * 100
            current = 0
    return str(total + current)


def normalise_numbers(text: str) -> str:
    """Compare meaning, not number style: SenseVoice writes 15号 and 100多 where the script says 十五号 and 一百多."""
    text = re.sub(r"[零一二两三四五六七八九十百]+(?=[号点个多岁块分月天年]|$|[^一-鿿])", chinese_number, text)
    text = re.sub(r"(\d+)(st|nd|rd|th)\b", r"\1", text, flags=re.IGNORECASE)
    return " ".join(EN_NUMBERS.get(word.lower().strip(".,?!"), word) for word in text.split(" "))


def units(text: str) -> list[str]:
    """Chinese characters individually and English words, lowercase, without punctuation; numbers as digits."""
    tokens: list[str] = []
    for chunk in re.split(r"\s+", normalise_numbers(text).lower()):
        word = ""
        for character in chunk:
            if HAN.match(character):
                if word:
                    tokens.append(word)
                    word = ""
                tokens.append(character)
            elif character.isalnum() or character == "'":
                word += character
        if word:
            tokens.append(word.replace("'", ""))
    return tokens


def distance(reference: list[str], hypothesis: list[str]) -> int:
    previous = list(range(len(hypothesis) + 1))
    for i, ref in enumerate(reference, 1):
        current = [i] + [0] * len(hypothesis)
        for j, hyp in enumerate(hypothesis, 1):
            current[j] = min(previous[j] + 1, current[j - 1] + 1, previous[j - 1] + (ref != hyp))
        previous = current
    return previous[-1]


def first_speech(wav: Path) -> float:
    audio, rate = sf.read(str(wav), dtype="float32", always_2d=True)
    config = sherpa_onnx.VadModelConfig()
    config.silero_vad.model = str(VAD_MODEL)
    config.silero_vad.min_speech_duration = 0.3
    config.sample_rate = rate
    vad = sherpa_onnx.VoiceActivityDetector(config, buffer_size_in_seconds=120)
    window = config.silero_vad.window_size
    samples = audio[:, 0]
    for offset in range(0, len(samples) - window, window):
        vad.accept_waveform(samples[offset:offset + window])
        if not vad.empty():
            return vad.front.start / rate
    return 0.0


def collapse_stutter(text: str) -> str:
    """Mirror of collapseStutter in src/services/textSegments.ts."""
    return re.sub(r"([㐀-䶿一-鿿豈-﫿])\1{2,}", r"\1", text)


def score(events: Path, clean: bool = False, entries: bool = False, script: Path = SCRIPT, latency: bool = False) -> None:
    lines = list(csv.DictReader(script.open(encoding="utf-8"), delimiter="\t"))
    starts = [float(line["start_s"]) for line in lines]
    wav = events.with_name(events.name.replace(".events.tsv", ".wav"))
    offset = first_speech(wav) - starts[0]
    recorded_until = sf.info(str(wav)).duration - offset
    rows = list(csv.DictReader(events.open(encoding="utf-8"), delimiter="\t"))
    if entries:
        # Screen entries logged by the app: id|from>to|original|translated. Updates of a stitched entry
        # replace earlier versions, and the entry is placed at the time its final version was logged.
        latest: dict[str, tuple[float, str]] = {}
        for row in rows:
            if row["type"] == "entry":
                parts = row["value"].split("|")
                if len(parts) >= 3:
                    latest[parts[0]] = (int(row["ms"]) / 1000 - offset, parts[2])
        finals = sorted(latest.values())
    else:
        finals = [(int(row["ms"]) / 1000 - offset, collapse_stutter(row["value"]) if clean else row["value"])
                  for row in rows if row["type"] == "final"]
    mode = "screen entries" if entries else ("stutter collapsed" if clean else "raw finals")
    print(f"\n=== {events.name}  (recording offset {offset:+.1f} s, {mode})")
    total_errors = total_units = 0
    delays: list[float] = []
    for index, line in enumerate(lines):
        start = starts[index]
        end = starts[index + 1] if index + 1 < len(lines) else start + 12
        if end > recorded_until:
            break  # the recording ended before this line could finish
        heard = " ".join(text for time, text in finals if start < time <= end)
        reference = units(line["text"])
        errors = min(distance(reference, units(heard)), max(len(reference), len(units(heard))))
        total_errors += errors
        total_units += len(reference)
        rate = errors / max(len(reference), 1)
        first = min((time for time, _ in finals if start < time <= end), default=None)
        delay = "" if first is None or not latency else f"  first text after {first - start:.1f} s"
        if first is not None:
            delays.append(first - start)
        print(f"  {start:5.1f} s  {rate:5.0%}  {line['voice'].split('-')[-1].removesuffix('Neural'):<9} {line['text']}{delay}\n{'':25}phone: {heard or '(nothing)'}")
    print(f"  overall error rate {total_errors / max(total_units, 1):.0%} over {total_units} units")
    if latency and delays:
        # Measured from the scripted line start, so it includes the length of the first words spoken.
        print(f"  first text per line: median {float(np.median(delays)):.1f} s, worst {max(delays):.1f} s")


if __name__ == "__main__":
    arguments = sys.argv[1:]
    clean = "--clean" in arguments
    entries = "--entries" in arguments
    latency = "--latency" in arguments
    # --script=NAME scores against .local/test-conversations/NAME.tsv instead of dinner-natural.
    named = [argument.split("=", 1)[1] for argument in arguments if argument.startswith("--script=")]
    script = SCRIPT.with_name(f"{named[0]}.tsv") if named else SCRIPT
    for path in (argument for argument in arguments if not argument.startswith("--")):
        score(Path(path), clean, entries, script, latency)
