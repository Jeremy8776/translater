"""Per-quarter figures from a Listen endurance log (logcat -v time, TranslaterTiming and ReactNativeJS).

Usage: python scripts/score-endurance.py LOG [parts] [seconds]

With seconds, only that long from the start is scored; lines still untranslated then are counted as waiting.

Line shown to line translated: each decode that is not marked silence joins a first-in first-out
queue at its log time with its character count; each "translation complete" takes the oldest waiting
line of the same length as the translation call before it, or the oldest line if none matches.
"""
import re
import statistics
import sys
from datetime import datetime

STAMP = re.compile(r"^(\d\d-\d\d \d\d:\d\d:\d\d\.\d{3})")


def when(line):
    found = STAMP.match(line)
    return datetime.strptime("2026-" + found.group(1), "%Y-%m-%d %H:%M:%S.%f").timestamp() if found else None


def pct(values, share):
    ordered = sorted(values)
    return ordered[min(len(ordered) - 1, int(round(share * (len(ordered) - 1))))] if ordered else float("nan")


def main():
    lines = open(sys.argv[1], encoding="utf-8", errors="replace").read().splitlines()
    parts = int(sys.argv[2]) if len(sys.argv) > 2 else 4
    start = end = None
    for line in lines:
        at = when(line)
        if at is None:
            continue
        if start is None and "start to listening" in line:
            start = at
        if "endurance end" in line:
            end = at
    stamps = [when(line) for line in lines if when(line)]
    start = start or stamps[0]
    end = end or stamps[-1]
    limit = float(sys.argv[3]) if len(sys.argv) > 3 else end - start
    span = limit / parts
    rows = [dict(audio=0, compute=0, llm=[], delay=[], thermal="", memory=[], behind=[], retries=0) for _ in range(parts)]
    waiting = []
    sentences = translated = chars = 0
    for line in lines:
        at = when(line)
        if at is None or at < start or at > start + limit:
            continue
        row = rows[min(parts - 1, int((at - start) / span))]
        found = re.search(r"rolling decode (\d+) ms of audio in (\d+) ms", line)
        if found:
            row["audio"] += int(found.group(1))
            row["compute"] += int(found.group(2))
        found = re.search(r"decode finish window .* (\d+) chars, took \d+ ms(, silence)?", line)
        if found and not found.group(2):
            waiting.append((at, int(found.group(1))))
            sentences += 1
        found = re.search(r"llm translation (\d+) chars in (\d+) ms", line)
        if found:
            row["llm"].append(int(found.group(2)))
            chars = int(found.group(1))
        if "retried in" in line:
            row["retries"] += 1
        if "translation complete in" in line and waiting:
            pick = next((i for i, item in enumerate(waiting) if item[1] == chars), 0)
            row["delay"].append((at - waiting.pop(pick)[0]) * 1000)
            translated += 1
        found = re.search(r"endurance minute \d+: audio behind (\d+) ms, memory (\d+) MB \(peak (\d+)\), thermal (\S+),", line)
        if found:
            row["behind"].append(int(found.group(1)))
            row["memory"].append(int(found.group(2)))
            row["thermal"] = found.group(4)
    print(f"scored {limit:.0f} s of {end - start:.0f} s, lines {sentences}, translated {translated}, still waiting {len(waiting)}")
    print("part | thermal | decode/audio | llm median | llm calls | retries | shown-to-translated median | p90 | worst | memory | behind worst")
    for index, row in enumerate(rows, 1):
        ratio = row["compute"] / row["audio"] if row["audio"] else float("nan")
        llm = statistics.median(row["llm"]) if row["llm"] else float("nan")
        delay = statistics.median(row["delay"]) if row["delay"] else float("nan")
        print(f"{index} | {row['thermal']} | {ratio:.2f} | {llm:.0f} | {len(row['llm'])} | {row['retries']} | {delay:.0f} | {pct(row['delay'], 0.9):.0f} | "
              f"{max(row['delay'], default=float('nan')):.0f} | {min(row['memory'], default=0)}-{max(row['memory'], default=0)} | {max(row['behind'], default=0)}"
              f" | llm worst {max(row['llm'], default=0)}")
    for line in lines:
        if "endurance end" in line or "llm model load" in line:
            print(line[line.find("): ") + 3:])


main()
