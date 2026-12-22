"""Reply phrase bench: can finished phrases leave an open microphone while the wearer is still talking?

Usage (from the app folder; the first with the venv that has sherpa_onnx, the second with llama-cpp-python):
  .local/venv-tts/Scripts/python.exe scripts/reply-phrase-bench.py cut .local/recordings-reply/*.wav [--out NAME] [--show]
  .local/venv-mt/Scripts/python.exe scripts/reply-phrase-bench.py translate NAME [--model MODEL.gguf]

cut: speech is played through the rule in native/recognition/ReplyPhrases.java, copied here as settled(): the audio so
far is decoded every STEP seconds, and a phrase leaves when the three words before a mark are the same in two decodes
running and more words have followed. The audio is then cut at the quietest moment between the two words, so what is left is
decoded afresh. Compared with one decode of the whole line. Three kinds of speech:
- replies: the saved replies as they were said;
- run-on: the same replies end to end with every silence shortened to 0.2 s, so nothing ever pauses. His voice, with
  joins nobody would say;
- voice: the synthetic family conversation, three lines at a time with silences shortened likewise. The words are known.
"changed" is the word error of the phrases put together against the one decode; "error" is against the known words.

translate: each phrase with the app's prompt and the two before it as context, beside the whole lines, for reading.
Decoding is taken as instant. --long cuts a line with no mark after that many seconds at its widest gap, as the app does at 9;
--joins also cuts before a word that begins a new clause ("and", "but") when this many words have followed it.
Recordings and results stay under .local/; the words are printed only with --show.
"""
import argparse
import glob
import importlib
import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
FOLDER = ROOT / ".local" / "bench" / "reply-phrases"
RATE = 16000
SENTENCE, CLAUSE = ".?!。？！", ",;，；、"
JOINS = {"and", "but", "because"}

def join(plain: list[str]) -> str:
    return " ".join(plain)


def plain(text: str) -> list[str]:
    return re.sub(r"[^\w ]", " ", text.lower().replace("'", "")).split()


def error(reference: list[str], found: list[str]) -> int:
    row = list(range(len(found) + 1))
    for left, word in enumerate(reference, 1):
        previous, row[0] = row[0], left
        for right, other in enumerate(found, 1):
            previous, row[right] = row[right], min(row[right] + 1, row[right - 1] + 1, previous + (word != other))
    return row[-1]


def words_of(tokens: list[str], stamps: list[float]) -> list[list]:
    """RollingCommit.words: [key, text, start] per word, punctuation joined to the word before."""
    out = []
    for token, stamp in zip(tokens, stamps):
        key = "".join(letter for letter in token.lower() if letter.isalnum())
        if not key:
            if out:
                out[-1][1] += token
        elif out and not token.startswith((" ", "▁")) and token[0].isascii() and out[-1][1][-1:].isascii() and (out[-1][1][-1].isalpha() or out[-1][1][-1] == "'"):
            out[-1][0] += key
            out[-1][1] += token
        else:
            out.append([key, token, stamp])
    return out


def same(before: list[list] | None, now: list[list], count: int) -> bool:
    """ReplyPhrases.settled: the three words before this point were there, at the same moment, in the decode before."""
    size = min(3, count)
    return any(abs(before[end - 1][2] - now[count - 1][2]) <= 0.25 and [word[0] for word in before[end - size:end]] == [word[0] for word in now[count - size:count]]
               for end in range(size, len(before or []) + 1))


def unmarked(before: list[list] | None, now: list[list], seconds: float, long: float, joins: int) -> int:
    """With no mark to go by: before the last clause word with `joins` words after it, or once `long` seconds have passed at the widest gap."""
    for count in range(len(now) - 1 - joins, 5, -1) if joins else ():
        if now[count][0] in JOINS and same(before, now, count):
            return count
    if not long or seconds < long:
        return 0
    places = [count for count in range(6, len(now)) if same(before, now, count)]
    return max(places, key=lambda count: now[count][2] - now[count - 1][2], default=0)


def settled(before: list[list] | None, now: list[list], commas: int, after: int, twice: bool) -> int:
    """
    How many of the latest decode's words may leave: up to the last mark with `after` more words behind it, when the
    three words before the mark were in the decode before, at the same moment. Only those three: the first words of a
    line can change with every decode for as long as it lasts ("It should", "Let should").
    """
    for count in range(len(now) - after, 1, -1):
        mark = now[count - 1][1].strip()[-1:]
        if not (mark in SENTENCE or commas and mark in CLAUSE and count >= commas):
            continue
        for end in range(1, len(before or []) + 1):
            if abs(before[end - 1][2] - now[count - 1][2]) > 0.25 or (twice and before[end - 1][1].strip()[-1:] not in SENTENCE + CLAUSE):
                continue
            size = min(3, count)
            if end >= size and [word[0] for word in before[end - size:end]] == [word[0] for word in now[count - size:count]]:
                return count
    return 0


def cut(args) -> None:
    import numpy as np
    sys.path.insert(0, str(Path(__file__).resolve().parent))
    reply_words = importlib.import_module("reply-words-bench")
    ends = reply_words.end_bench

    def decode(samples):
        stream = reply_words.RECOGNISER.create_stream()
        stream.accept_waveform(RATE, samples)
        reply_words.RECOGNISER.decode_stream(stream)
        return stream.result

    def quietest(part) -> int:
        size, hop = RATE // 10, RATE // 40
        if len(part) < size:
            return len(part) // 2
        return min(range(0, len(part) - size + 1, hop), key=lambda start: float(np.sum(part[start:start + size] ** 2))) + size // 2

    def shorten(samples, longest=0.2):
        """Silences longer than this are cut down to it."""
        spans, keep, last = ends.truth(samples), [], None
        for first, final in spans:
            start = first * ends.STEP
            if last is not None:
                keep.append(samples[last:min(start, last + int(longest * RATE))])
            keep.append(samples[start:(final + 1) * ends.STEP])
            last = (final + 1) * ends.STEP
        return np.concatenate(keep) if keep else samples[:0]

    def play(samples, step, commas, after, twice, pause, long, joins):
        """The phrases with when each was sent, when it ended, and the rest at the end."""
        out, start, before, spans = [], 0, None, ends.truth(samples)
        gaps = [((left[1] + 1) * ends.STEP, right[0] * ends.STEP) for left, right in zip(spans, spans[1:]) if (right[0] - left[1] - 1) * ends.STEP >= 0.3 * RATE]
        moments = [(round(step * index * RATE), None) for index in range(1, int(len(samples) / RATE / step) + 1)]
        if pause:
            moments = sorted(moments + [(right + RATE // 10, (left, right)) for left, right in gaps], key=lambda item: item[0])
        for end, gap in moments:
            if gap:
                # He paused, and has just gone on: what came before the pause is a phrase if it is long enough.
                text = decode(samples[start:gap[0] + int(0.3 * RATE)]).text.strip() if gap[0] > start else ""
                if len(plain(text)) >= pause:
                    place = (gap[0] + gap[1]) // 2
                    out.append((text, end / RATE, gap[0] / RATE))
                    start, before = place, None
                continue
            if end - start < RATE:
                continue
            result = decode(samples[start:end])
            now = words_of(result.tokens, result.timestamps)
            count = settled(before, now, commas, after, twice) or unmarked(before, now, (end - start) / RATE, long, joins)
            before = now
            if count:
                text = "".join(word[1] for word in now[:count]).replace("▁", " ").strip()
                left, right = int(now[count - 1][2] * RATE), int(now[count][2] * RATE)
                place = start + left + quietest(samples[start + left:start + right])
                out.append((text, end / RATE, place / RATE))
                start, before = place, None
        rest = decode(samples[start:]).text.strip()
        if plain(rest):
            out.append((rest, len(samples) / RATE + 0.6, len(samples) / RATE))
        return out

    def saved_replies(path):
        """reply-end-bench's replies(), reading the file from disk as it goes: half an hour of recording is 0.5 GB as floats."""
        raw = np.memmap(path, dtype="<i2", offset=44, mode="r")
        audio = raw[:len(raw) // 4 * 4].reshape(-1, 4)
        read, out, start = RATE // 10, [], None
        silent = [not audio[index * read:(index + 1) * read, 1].any() for index in range(len(audio) // read)] + [False]
        for index, value in enumerate(silent):
            if value and start is None:
                start = index
            elif not value and start is not None:
                if index - start >= 8:
                    out.append(audio[start * read:index * read, 0].astype(np.float32) / 32768)
                start = None
        return out

    paths = [path for pattern in args.wavs for path in sorted(glob.glob(pattern))]
    replies, run_on, voice = [], [], []
    for path in paths:
        found = [reply for reply in saved_replies(path) if len(plain(decode(reply[:RATE * 20]).text)) > 1]
        lines = [line for reply in found for line in reply_words.lines(np.concatenate([reply, np.random.default_rng(1).normal(0, 3e-4, RATE).astype(np.float32)]))]
        replies += [(line, None) for line in lines if len(plain(decode(line).text)) > 1]
        joined = shorten(np.concatenate(found)) if found else np.zeros(0, np.float32)
        for start in range(0, len(joined), 15 * RATE):
            if len(joined) - start > 4 * RATE:
                run_on.append((joined[start:start + 15 * RATE], None))
    press = importlib.import_module("reply-press-bench")
    for script in ("family-en", "family-en-casual", "listen-en"):
        table = press.CONVERSATIONS / f"{script}.tsv"
        if not table.is_file():
            continue
        texts = [row.split("\t")[2] for row in table.read_text(encoding="utf-8").splitlines()[1:] if row.strip()]
        made = [press.read(press.CONVERSATIONS / f"{script}-lines" / f"{index:02d}.wav") for index in range(len(texts))]
        for start in range(0, len(texts), 3):
            samples = np.concatenate(made[start:start + 3])
            # At the level of his voice on the S24, over that room's noise.
            samples = samples / np.sqrt(np.mean(samples ** 2)) * 10 ** (-38 / 20) + np.random.default_rng(2).normal(0, 10 ** (-58 / 20), len(samples))
            voice.append((shorten(samples.astype(np.float32)), " ".join(texts[start:start + 3])))

    saved = {}
    for kind, group in (("replies", replies), ("run-on", run_on), ("voice", voice)):
        whole = [decode(samples).text.strip() for samples, _ in group]
        print(f"{kind}: {len(group)} lines, {sum(len(samples) for samples, _ in group) / RATE:.0f} s"
              + (f", one decode error {100 * sum(error(plain(text), plain(heard)) for (_, text), heard in zip(group, whole)) / sum(len(plain(text)) for _, text in group):.1f}%" if group[0][1] else ""))
        for step in args.steps:
            for commas in args.commas:
                for twice, pause, long, joins in [(twice, pause, long, joins) for twice in args.twice for pause in args.pause for long in args.long for joins in args.joins]:
                    changed = wrong = total = known = split = 0
                    waits, firsts, longest = [], [], []
                    rows = []
                    for (samples, text), heard in zip(group, whole):
                        phrases = play(samples, step, commas, args.after, twice, pause, long, joins)
                        together = plain(join([phrase for phrase, _, _ in phrases]))
                        changed += error(plain(heard), together)
                        total += len(plain(heard))
                        if text:
                            wrong += error(plain(text), together)
                            known += len(plain(text))
                        split += len(phrases) > 1
                        waits += [sent - ended for _, sent, ended in phrases[:-1]]
                        starts = [0.0] + [ended for _, _, ended in phrases[:-1]]
                        longest += [sent - start for (_, sent, _), start in zip(phrases, starts)]
                        if phrases:
                            firsts.append(len(samples) / RATE + 0.6 - phrases[0][1])
                        rows.append({"whole": heard, "phrases": [phrase for phrase, _, _ in phrases], "said": text})
                    saved[f"{kind} step {step} commas {commas} {'twice' if twice else 'once'} pause {pause} long {long} joins {joins}"] = rows
                    print(f"  step {step} commas {commas:2} {'twice' if twice else 'once'} pause {pause} long {long} joins {joins}: split {split}, phrases {sum(len(row['phrases']) for row in rows)}, changed {100 * changed / max(total, 1):.1f}%"
                          + (f", error {100 * wrong / known:.1f}%" if known else "")
                          + (f", sent {np.median(waits):.1f} / {np.percentile(waits, 90):.1f} s after its last word" if waits else "")
                          + f", longest from start to sent {max(longest):.1f} s, first phrase {np.median(firsts):.1f} s earlier than the pause")
                    if args.show:
                        for row in rows:
                            if len(row["phrases"]) > 1:
                                print("     ", " | ".join(row["phrases"]), "\n        =", row["whole"])
    (FOLDER / f"{args.out}.json").write_text(json.dumps(saved, ensure_ascii=False, indent=1), encoding="utf-8")


def translate(args) -> None:
    """The app's prompt (TranslationPrompt.java) and sampling; the lines before are the phrases before, as ReplyTurns gives them."""
    from llama_cpp import Llama
    template = "<｜hy_begin▁of▁sentence｜><｜hy_User｜>{prompt}<｜hy_Assistant｜>"
    llm = Llama(model_path=str(args.model), n_ctx=2048, n_threads=8, n_gpu_layers=0, seed=1, verbose=False, last_n_tokens_size=64)

    def say(text: str, context: list[str]) -> str:
        prompt = ("Earlier lines (for reference only, do not translate):\n" + "\n".join(context) + "\n\n" if context else "") \
            + "Translate the following text into Chinese. Note that you should only output the translated result without any additional explanation:\n\n" + text
        llm.reset()
        tokens = llm.tokenize(template.format(prompt=prompt).encode("utf-8"), add_bos=True, special=True)
        return llm.create_completion(tokens, temperature=0.0, top_k=1, top_p=1.0, repeat_penalty=1.05, max_tokens=256)["choices"][0]["text"].strip()

    for name, rows in json.loads((FOLDER / f"{args.name}.json").read_text(encoding="utf-8")).items():
        if args.only and args.only not in name:
            continue
        print("==", name)
        for row in rows:
            if len(row["phrases"]) < 2:
                continue
            parts = [say(text, row["phrases"][max(0, index - 2):index]) for index, text in enumerate(row["phrases"])]
            print("whole  ", row["whole"], "\n       ", say(row["whole"], []), "\nphrases", " | ".join(row["phrases"]), "\n       ", " | ".join(parts), "\n")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    commands = parser.add_subparsers(dest="command", required=True)
    cutting = commands.add_parser("cut")
    cutting.add_argument("wavs", nargs="+")
    cutting.add_argument("--out", default="phrases")
    cutting.add_argument("--show", action="store_true")
    cutting.add_argument("--steps", type=lambda value: [float(item) for item in value.split(",")], default=[0.7])
    cutting.add_argument("--commas", type=lambda value: [int(item) for item in value.split(",")], default=[0, 4, 6], help="fewest words that may leave at a comma; 0: never")
    cutting.add_argument("--after", type=int, default=1, help="words that must have followed the mark")
    cutting.add_argument("--twice", type=lambda value: [item == "yes" for item in value.split(",")], default=[False], help="yes: the mark itself must have been there twice")
    cutting.add_argument("--pause", type=lambda value: [int(item) for item in value.split(",")], default=[0], help="fewest words that may leave at a pause of 0.3 s when he goes on; 0: never")
    cutting.add_argument("--long", type=lambda value: [float(item) for item in value.split(",")], default=[9.0], help="seconds with no mark before a cut at the widest gap; 0: never")
    cutting.add_argument("--joins", type=lambda value: [int(item) for item in value.split(",")], default=[0], help="words that must follow a clause word (JOINS) for a cut before it; 0: never")
    saying = commands.add_parser("translate")
    saying.add_argument("name")
    saying.add_argument("--only", default="")
    saying.add_argument("--model", type=Path, default=ROOT / ".local/candidate-models/hy-mt2-1.8b-q8-from-q4km/Hy-MT2-1.8B-Q4KM-as-Q8_0.gguf")
    args = parser.parse_args()
    cut(args) if args.command == "cut" else translate(args)


if __name__ == "__main__":
    main()
