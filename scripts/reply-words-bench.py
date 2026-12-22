"""Reply words bench: does a tapped reply end at the right time when the words can overrule the voice detector?

Usage (from the app folder, the venv with sherpa_onnx):
  .local/venv-tts/Scripts/python.exe scripts/reply-words-bench.py .local/recordings-reply/*.wav

Plays each saved reply, then 8 s stretches of the same recordings where nobody replied and the phone was silent,
through the rule in native/recognition/ReplyEnd.java and ReplyRecognizer.read(), copied here as run(). Each is played
with the detector as the phone has it, with it hearing nothing at all, and (stretches) as if it cried speech at the
start. Prints how each ended, and the words only of the stretches, where they are made up. Decoding is taken as
instant. Recordings stay under .local/.
"""
import collections
import glob
import importlib
import re
import sys
from pathlib import Path

import numpy as np
import sherpa_onnx

sys.path.insert(0, str(Path(__file__).resolve().parent))
end_bench = importlib.import_module("reply-end-bench")
end_bench.GAIN = 12
RATE, STEP = end_bench.RATE, end_bench.STEP
PACK = end_bench.ROOT / ".local" / "candidate-models" / "sensevoice-2024-07-17"
INVENTED = {"i", "ii", "the", "in", "a"}
RECOGNISER = sherpa_onnx.OfflineRecognizer.from_sense_voice(
    str(PACK / "model.int8.onnx"), tokens=str(PACK / "tokens.txt"), num_threads=4, language="en", use_itn=True)


def words(samples: np.ndarray) -> list[str]:
    stream = RECOGNISER.create_stream()
    stream.accept_waveform(RATE, samples)
    RECOGNISER.decode_stream(stream)
    found = re.sub(r"[^\w ]", " ", stream.result.text.lower().replace("'", "")).split()
    return [] if len(found) == 1 and found[0] in INVENTED else found


def run(samples: np.ndarray, heard: list[tuple[bool, float]]) -> tuple[str, float, list[str]]:
    rule, before, asked, empty, paused = end_bench.Rule(0.6, 15), [], 0.0, False, False
    for index, frame in enumerate(heard):
        now = (index + 1) * STEP / RATE
        done = rule.hear(*frame)
        if rule.quiet == 0:
            paused = False
        if done:
            return "detector", now, words(samples[:(index + 1) * STEP])
        if rule.said >= rule.need:
            if rule.quiet >= 0.3 and not paused:
                paused = True
                if not words(samples[:(index + 1) * STEP]):
                    rule.said = rule.loudest = 0.0
                    paused = False
            continue
        if empty and rule.quiet >= 0.6:
            return "silent", now, []
        if now - asked >= 1:
            asked, found = now, words(samples[:(index + 1) * STEP])
            sentence = found if len(found) > 1 else []
            if sentence and sentence == before:
                return "words", now, found
            before, empty = sentence, not sentence and now >= 8
    return "still open", len(samples) / RATE, []


def main() -> None:
    paths = [path for pattern in sys.argv[1:] for path in sorted(glob.glob(pattern))]
    rng = np.random.default_rng(1)
    for name, deaf in (("detector as on the phone", False), ("detector hears nothing", True)):
        ends, late = collections.Counter(), []
        for path in paths:
            for reply in end_bench.replies(path):
                heard = end_bench.frames(reply)
                spans = end_bench.truth(reply)
                floor = np.sqrt(np.percentile([power for _, power in heard], 10))
                played = np.concatenate([reply, rng.normal(0, max(floor, 1e-4), 10 * RATE).astype(np.float32)])
                how, at, found = run(played, [(speech and not deaf, power) for speech, power in end_bench.frames(played)])
                ends[how if how in ("silent", "still open") or found else "no words"] += 1
                if how in ("words", "detector") and spans:
                    last = max((span[1] for span in spans if span[1] * STEP / RATE <= at), default=spans[0][1])
                    late.append(at - (last + 1) * STEP / RATE)
        print(f"replies, {name}: {dict(ends)}, after the last word {np.median(late):.2f} s median, {np.percentile(late, 90):.2f} s 90%")
    empty = []
    for path in paths:
        audio = end_bench.channels(path)
        if audio.shape[1] < 4:
            continue
        for start in range(0, len(audio) - 9 * RATE, 9 * RATE):
            part = audio[start:start + 9 * RATE]
            if np.abs(part[:, 3]).max() == 0 and np.any(part[:, 1]):
                empty.append(part[:, 0])
    kinds = {"no speech detected": [], "some detected": []}
    for part in empty:
        heard = end_bench.frames(part)
        kinds["some detected" if sum(speech for speech, _ in heard) * STEP / RATE >= 0.25 else "no speech detected"].append((part, heard))
    for name, parts in kinds.items():
        for label, fooled in (("", False), (", detector fooled for the first second", True)):
            results = [run(part, [(speech or (fooled and index < 31), power) for index, (speech, power) in enumerate(heard)]) for part, heard in parts]
            ends = collections.Counter(how if found or how in ("silent", "still open") else "no words" for how, _, found in results)
            made_up = [" ".join(found) for _, _, found in results if found]
            print(f"stretches, {name}{label}: {dict(ends)} of {len(parts)}; words {made_up[:12]}")


if __name__ == "__main__":
    main()
