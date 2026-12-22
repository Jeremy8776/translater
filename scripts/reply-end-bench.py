"""Reply end bench: how short a silence can finish a tapped reply in Listen without cutting the wearer off?

Usage (from the app folder, the venv with sherpa_onnx):
  .local/venv-tts/Scripts/python.exe scripts/reply-end-bench.py .local/recordings-reply/*.wav [--room ROOM.wav ...]

Real replies are found in the phone's own recordings: while a reply is open the processed channel is digital silence,
and channel 0 still holds the phone's microphone. Each is fed to Silero in 32 ms windows and to the rule in
native/recognition/ReplyEnd.java, copied here as Rule. "cut" is a reply finished while the wearer's own words were
still to come after a pause under 1.5 s (longer ones are separate sentences, and are listed as "split"); "late" is
how long after the last of their speech the rule finished. With --room, other people's talk from saved Listen
recordings is laid over the reply and after it, so the rule must notice the wearer stop while others carry on.
Prints counts and durations only. Recordings stay under .local/.
"""
import argparse
import glob
from pathlib import Path

import numpy as np
import sherpa_onnx

RATE, STEP = 16000, 512
ROOT = Path(__file__).resolve().parents[1]
MODEL = ROOT / ".local" / "candidate-models" / "silero_vad.onnx"


def channels(path: str) -> np.ndarray:
    """Read past the header: a recording the phone has not closed yet still says it is empty."""
    header = np.fromfile(path, dtype="<i2", count=22)
    raw = np.fromfile(path, dtype="<i2", offset=44)
    count = int(header[11])
    return raw[:len(raw) // count * count].reshape(-1, count).astype(np.float32) / 32768


def replies(path: str) -> list[np.ndarray]:
    audio = channels(path)
    if audio.shape[1] < 4:
        return []
    read = RATE // 10
    silent = np.all(audio[:len(audio) // read * read, 1].reshape(-1, read) == 0, axis=1)
    found, start = [], None
    for index, value in enumerate(np.append(silent, False)):
        if value and start is None:
            start = index
        elif not value and start is not None:
            if index - start >= 8:
                found.append(audio[start * read:index * read, 0])
            start = None
    return found


HOLD = 0.1
GAIN = 0.0


def detector() -> sherpa_onnx.VoiceActivityDetector:
    config = sherpa_onnx.VadModelConfig()
    config.silero_vad.model = str(MODEL)
    config.silero_vad.threshold, config.silero_vad.window_size = 0.5, STEP
    config.silero_vad.min_silence_duration, config.silero_vad.min_speech_duration = HOLD, 0.1
    config.silero_vad.max_speech_duration = 60
    config.sample_rate = RATE
    return sherpa_onnx.VoiceActivityDetector(config, buffer_size_in_seconds=70)


def frames(samples: np.ndarray) -> list[tuple[bool, float]]:
    """Per 32 ms: whether Silero hears speech, and the mean square level."""
    vad, out = detector(), []
    for start in range(0, len(samples) - STEP + 1, STEP):
        window = samples[start:start + STEP]
        vad.accept_waveform(np.clip(window * 10 ** (GAIN / 20), -1, 1).astype(np.float32))
        out.append((vad.is_speech_detected(), float(np.mean(window ** 2))))
        while not vad.empty():
            vad.pop()
    return out


class Rule:
    def __init__(self, end: float, gate: float, spoken: float = 0.25, floor: float = -65):
        self.end, self.gate, self.need, self.floor = end, 10 ** (-gate / 10), spoken, 10 ** (floor / 10)
        self.smooth = self.loudest = self.said = self.quiet = 0.0

    def hear(self, talking: bool, power: float) -> bool:
        """Feed one frame; True once the wearer has spoken and then been quiet for long enough."""
        self.smooth += (power - self.smooth) * 0.3
        if talking:
            self.loudest = max(self.loudest, self.smooth)
        if talking and self.smooth > max(self.floor, self.loudest * self.gate):
            self.said += STEP / RATE
            self.quiet = 0.0
        else:
            self.quiet += STEP / RATE
        return self.said >= self.need and self.quiet >= self.end


def finished(heard: list[tuple[bool, float]], end: float, gate: float) -> int | None:
    rule = Rule(end, gate)
    return next((index for index, frame in enumerate(heard) if rule.hear(*frame)), None)


def truth(clean: np.ndarray) -> list[tuple[int, int]]:
    """The wearer's stretches of speech in the clean reply, in frames, kept to the frames with real level."""
    levels = [power for _, power in frames(clean)]
    talking = [speech for speech, _ in frames(clean)]
    if not any(talking):
        return []
    loud = max(power for speech, power in zip(talking, levels) if speech)
    if loud < 10 ** (-55 / 10):
        return []
    marks = [index for index, (speech, power) in enumerate(zip(talking, levels)) if speech and power > loud * 10 ** (-30 / 10) and power > 10 ** (-60 / 10)]
    out = [[marks[0], marks[0]]]
    for mark in marks[1:]:
        if mark - out[-1][1] > 2:
            out.append([mark, mark])
        out[-1][1] = mark
    return [tuple(item) for item in out]


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("wavs", nargs="+")
    parser.add_argument("--room", nargs="*", default=[])
    parser.add_argument("--ends", default="0.4,0.5,0.6,0.7,0.8,1.0")
    parser.add_argument("--gates", default="10,15,20,100")
    parser.add_argument("--behind", default="5,10,15,20", help="dB the room is below the wearer")
    parser.add_argument("--hold", type=float, default=HOLD, help="silence Silero itself waits for, s")
    parser.add_argument("--gain", type=float, default=12, help="dB added for the detector only, as the phone does")
    parser.add_argument("--detect", action="store_true", help="only list how much of each reply the detector calls speech")
    args = parser.parse_args()
    globals()["GAIN"] = args.gain
    globals()["HOLD"] = args.hold
    found = [reply for pattern in args.wavs for path in sorted(glob.glob(pattern)) for reply in replies(path)]
    if args.detect:
        for reply in found:
            heard = [speech for speech, _ in frames(reply)]
            print(f"{len(reply) / RATE:5.1f} s, speech {sum(heard) * STEP / RATE:5.2f} s, first at {heard.index(True) * STEP / RATE if any(heard) else -1:5.2f} s, "
                  f"level {10 * np.log10(np.mean(reply ** 2) + 1e-12):.0f} dBFS")
        return
    known = [(reply, truth(reply)) for reply in found]
    known = [(reply, spans) for reply, spans in known if sum(b - a + 1 for a, b in spans) * STEP >= 0.25 * RATE]
    pauses = sorted(round((b[0] - a[1] - 1) * STEP / RATE, 2) for _, spans in known for a, b in zip(spans, spans[1:]))
    print(f"{len(found)} replies, {len(known)} with speech; pauses inside them (s): {pauses}")
    rooms = [channels(path)[:, 0] for pattern in args.room for path in sorted(glob.glob(pattern))]
    pick = np.random.default_rng(1)
    cases = [("quiet room", None)] + [(f"room {behind} dB below", float(behind)) for behind in args.behind.split(",") if rooms]
    for name, behind in cases:
        sets = []
        for reply, spans in known:
            # The reply up to its last word, then seven seconds of what the room was doing.
            last = (spans[-1][1] + 1) * STEP
            speech = np.concatenate([reply[a * STEP:(b + 1) * STEP] for a, b in spans])
            # The phone's own quiet: a low percentile, since a tap or a breath comes before the first word.
            floor = np.sqrt(np.percentile([power for _, power in frames(reply)], 10))
            body = np.concatenate([reply[:last], pick.normal(0, max(floor, 1e-4), 7 * RATE).astype(np.float32)])
            for room in rooms if behind is not None else [None]:
                mixed = body
                if room is not None:
                    start = int(pick.integers(0, max(1, len(room) - len(body))))
                    talk = np.resize(room[start:start + len(body)], len(body))
                    active = np.sort(talk[:len(talk) // STEP * STEP].reshape(-1, STEP).var(axis=1))[-len(talk) // STEP // 4:].mean()
                    # The room joins from the wearer's first word, so what is measured is the end, not who began.
                    talk = talk * np.sqrt(np.mean(speech ** 2) / max(active, 1e-12) / 10 ** (behind / 10))
                    talk[:spans[0][0] * STEP] = 0
                    mixed = (body + talk).astype(np.float32)
                sets.append((frames(mixed), spans))
        for gate in (float(value) for value in args.gates.split(",")):
            for end in (float(value) for value in args.ends.split(",")):
                cut = split = never = 0
                late = []
                for heard, spans in sets:
                    at = finished(heard, end, gate)
                    if at is None:
                        never += 1
                        continue
                    before = [span for span in spans if span[1] <= at] or [spans[0]]
                    after = next((span for span in spans if span[0] > before[-1][1]), None)
                    if after is not None:
                        if (after[0] - before[-1][1]) * STEP / RATE < 1.5: cut += 1
                        else: split += 1
                    else: late.append((at - spans[-1][1]) * STEP / RATE)
                middle = f"{np.median(late):.2f} / {np.percentile(late, 90):.2f}" if late else "-"
                print(f"{name:18} gate {gate:5.0f} dB  silence {end:.1f} s: cut {cut:3} split {split:3} never {never:3} of {len(sets)}, late median / 90% {middle} s")


if __name__ == "__main__":
    main()
