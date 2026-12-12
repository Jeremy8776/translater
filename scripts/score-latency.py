"""Score a conversation for accuracy and for how late each line is finished.

Usage (from the app folder):
  python scripts/score-latency.py EVENTS.tsv [...] --script=NAME [--entries] [--offset=SECONDS]

Committed text (final events, or screen entries with --entries) is aligned to the whole script in order,
character by character for Chinese and word by word for English, so text attributed to the wrong line
window still counts as correct. Each script unit then carries the time the unit aligned to it was
emitted. A line's completion delay is when its last matched unit arrived, measured from when the line
finished being spoken (start plus its audio length from NAME-lines). First text per line, the older
measure, hides a line that starts on time but only finishes after the next speaker.

Phone recordings are aligned with the same first-speech detection as score-conversation.py. Desktop
bench events have no recording beside them and use offset 0 unless --offset is given.
"""
import csv
import importlib.util
import sys
from pathlib import Path

import numpy as np
import soundfile as sf

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location("score_conversation", ROOT / "scripts" / "score-conversation.py")
scorer = importlib.util.module_from_spec(spec)
spec.loader.exec_module(scorer)


def align(reference: list[str], hypothesis: list[str]) -> list[int | None]:
    """For each reference unit, the index of the hypothesis unit it matched exactly, or None."""
    rows, cols = len(reference), len(hypothesis)
    cost = np.zeros((rows + 1, cols + 1), dtype=np.int32)
    cost[:, 0] = np.arange(rows + 1)
    cost[0, :] = np.arange(cols + 1)
    for i in range(1, rows + 1):
        for j in range(1, cols + 1):
            cost[i, j] = min(cost[i - 1, j] + 1, cost[i, j - 1] + 1, cost[i - 1, j - 1] + (reference[i - 1] != hypothesis[j - 1]))
    matched: list[int | None] = [None] * rows
    i, j = rows, cols
    while i > 0 and j > 0:
        if cost[i, j] == cost[i - 1, j - 1] + (reference[i - 1] != hypothesis[j - 1]):
            if reference[i - 1] == hypothesis[j - 1]:
                matched[i - 1] = j - 1
            i, j = i - 1, j - 1
        elif cost[i, j] == cost[i - 1, j] + 1:
            i -= 1
        else:
            j -= 1
    return matched


def main() -> None:
    arguments = sys.argv[1:]
    name = next((a.split("=", 1)[1] for a in arguments if a.startswith("--script=")), None)
    if not name:
        raise SystemExit("--script=NAME is required")
    entries = "--entries" in arguments
    fixed = next((float(a.split("=", 1)[1]) for a in arguments if a.startswith("--offset=")), None)
    conversations = ROOT / ".local" / "test-conversations"
    lines = list(csv.DictReader((conversations / f"{name}.tsv").open(encoding="utf-8"), delimiter="\t"))
    clips = sorted((conversations / f"{name}-lines").glob("*.wav"))
    ends = [float(line["start_s"]) + (sf.info(str(clips[index])).duration if index < len(clips) else 0.0) for index, line in enumerate(lines)]
    reference, owner = [], []
    for index, line in enumerate(lines):
        for unit in scorer.units(line["text"]):
            reference.append(unit)
            owner.append(index)

    for path in (Path(a) for a in arguments if not a.startswith("--")):
        wav = path.with_name(path.name.replace(".events.tsv", ".wav"))
        offset = fixed if fixed is not None else (scorer.first_speech(wav) - float(lines[0]["start_s"]) if wav.exists() else 0.0)
        rows = list(csv.DictReader(path.open(encoding="utf-8"), delimiter="\t"))
        emitted: list[tuple[float, str]] = []
        if entries:
            latest: dict[str, tuple[float, str]] = {}
            for row in rows:
                parts = row["value"].split("|") if row["type"] == "entry" else []
                if len(parts) >= 3:
                    latest[parts[0]] = (int(row["ms"]) / 1000 - offset, parts[2])
            emitted = sorted(latest.values())
        else:
            emitted = [(float(row["ms"]) / 1000 - offset, row["value"]) for row in rows if row["type"] == "final"]
        hypothesis, times = [], []
        for time, text in emitted:
            for unit in scorer.units(text):
                hypothesis.append(unit)
                times.append(time)
        matched = align(reference, hypothesis)
        errors = scorer.distance(reference, hypothesis)
        delays, missing = [], 0
        for index, line in enumerate(lines):
            arrived = [times[m] for u, m in enumerate(matched) if owner[u] == index and m is not None]
            if not arrived:
                missing += 1
                continue
            delays.append(max(arrived) - ends[index])
        label = "entries" if entries else "finals"
        if delays:
            print(f"{path.name} ({label}, offset {offset:+.1f} s): in order {errors / len(reference):.0%}; "
                  f"line finished after it was spoken: median {np.median(delays):.1f} s, 90th {np.percentile(delays, 90):.1f} s, "
                  f"worst {max(delays):.1f} s; lines with nothing matched {missing}")
        else:
            print(f"{path.name} ({label}): in order {errors / len(reference):.0%}; nothing matched")


if __name__ == "__main__":
    main()
