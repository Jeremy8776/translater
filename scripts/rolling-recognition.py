"""Rolling recognition bench: commit words as speech arrives instead of waiting for a pause.

Usage (from the app folder):
  python scripts/rolling-recognition.py WAV --events-out OUT.events.tsv [--channel processed|raw]
      [--step 0.5] [--silence 0.8] [--agree 2] [--model DIR]

Silero VAD bounds an utterance; while someone is speaking, SenseVoice re-decodes the utterance so
far every STEP seconds. Words that AGREE consecutive decodes share as a prefix are committed at
once (LocalAgreement, Machacek et al. 2023). When a committed sentence ends, the window moves past
it using SenseVoice token timestamps, so decode cost stays bounded. When the VAD reports SILENCE
seconds without speech, the rest of the utterance is committed.

Each commit is written as a `final` event at the audio time it was emitted, so
score-conversation.py scores it and its --latency flag reports how fast words arrived. This is
the reference behaviour for the phone's RollingRecognizer (docs/FLUID_INTERPRETATION.md).
"""
import argparse
import re
import time
from pathlib import Path

import numpy as np
import sherpa_onnx
import soundfile as sf

ROOT = Path(__file__).resolve().parents[1]
RATE = 16000
SENTENCE_END = re.compile(r"[。？！.?!]$")
CLAUSE_END = set("，。？！；,.?!;")


def normalise(token: str) -> str:
    """Compare words, not their punctuation or case."""
    return re.sub(r"[^\w]", "", token.lower())


def words(tokens: list[str], stamps: list[float]) -> list[tuple[str, str, float]]:
    """(normalised, display text, start time) per word; punctuation joins the preceding word."""
    out: list[tuple[str, str, float]] = []
    for token, stamp in zip(tokens, stamps):
        key = normalise(token)
        if key:
            # SenseVoice splits some English words into pieces ("H", "ello"): a piece without a leading space continues the word.
            if out and not token.startswith(" ") and re.match(r"[A-Za-z']", token) and re.search(r"[A-Za-z']$", out[-1][1]):
                prev = out[-1]
                out[-1] = (prev[0] + key, prev[1] + token, prev[2])
            else:
                out.append((key, token, stamp))
        elif out:
            prev = out[-1]
            out[-1] = (prev[0], prev[1] + token, prev[2])
    return out


def join(texts: list[str]) -> str:
    # Not stripped: an English word's leading space separates it from the previous commit.
    return "".join(texts)


class Rolling:
    def __init__(self, engine, agree: int):
        self.engine = engine
        self.agree = agree
        self.reset(0)

    def reset(self, start: int) -> None:
        self.start = start          # sample index where the current window begins
        self.history: list[list[tuple[str, str, float]]] = []
        # Normalised text of this window's words already committed; tracked as text because decodes re-split tokens.
        self.committed_keys = ""
        self.real_stamps = True

    def decode(self, audio: np.ndarray, end: int) -> list[tuple[str, str, float]]:
        stream = self.engine.create_stream()
        stream.accept_waveform(RATE, audio[self.start:end])
        self.engine.decode_stream(stream)
        result = stream.result
        stamps = list(result.timestamps)
        self.real_stamps = bool(stamps) or not result.tokens
        if not stamps and result.tokens:
            # Qwen3-ASR has no timestamps: spread tokens evenly so the window can still move past a sentence.
            seconds = (end - self.start) / RATE
            stamps = [seconds * index / len(result.tokens) for index in range(len(result.tokens))]
        return words(list(result.tokens), stamps)

    def committed_length(self, hypothesis: list[tuple[str, str, float]]) -> int:
        """Mirror of RollingCommit.committedLength: find the committed text's last characters near their expected end."""
        committed = self.committed_keys
        if not committed:
            return 0
        joined, ends = "", []
        for word in hypothesis:
            joined += word[0]
            ends.append(len(joined))
        expected, match_end = len(committed), -1
        for size in range(min(4, expected), 0, -1):
            tail, start = committed[-size:], joined.find(committed[-size:])
            while start >= 0:
                end = start + size
                if abs(end - expected) <= 6 and (match_end < 0 or abs(end - expected) < abs(match_end - expected)):
                    match_end = end
                start = joined.find(tail, start + 1)
            if match_end >= 0:
                break
        if match_end < 0:
            match_end = expected
        return next((index + 1 for index, end in enumerate(ends) if end >= match_end), len(hypothesis))

    def step(self, audio: np.ndarray, end: int) -> tuple[str, tuple[int, int] | None]:
        """Re-decode and return newly committed text with the sample span it was heard in."""
        hypothesis = self.decode(audio, end)
        start = self.committed_length(hypothesis)
        self.history = (self.history + [hypothesis])[-self.agree:]
        if len(self.history) < self.agree:
            return "", None
        agreed = 0
        for position in range(min(len(h) for h in self.history)):
            if len({h[position][0] for h in self.history}) != 1:
                break
            agreed = position + 1
        if agreed <= start:
            return "", None
        fresh = hypothesis[start:agreed]
        # From the first fresh word to where the next word begins (or the end of the audio decoded).
        span = (self.start + int(fresh[0][2] * RATE),
                self.start + int(hypothesis[agreed][2] * RATE) if agreed < len(hypothesis) else end)
        self.committed_keys += "".join(w[0] for w in fresh)
        text = join([w[1] for w in fresh])
        # Move the window past a finished sentence so the next decodes stay short.
        last_end = max((i for i in range(agreed) if SENTENCE_END.search(hypothesis[i][1])), default=None)
        # Without real timestamps a cut lands mid-word and the next window repeats it, so keep the whole utterance.
        if self.real_stamps and last_end is not None and last_end + 1 < len(hypothesis):
            cut = self.start + int(hypothesis[last_end + 1][2] * RATE)
            self.start = max(self.start, cut - int(0.1 * RATE))
            self.history = []
            # Committed words after the sentence end carry into the shorter window.
            self.committed_keys = "".join(w[0] for w in hypothesis[last_end + 1:agreed])
        return text, span

    def finish(self, audio: np.ndarray, end: int) -> tuple[str, tuple[int, int] | None]:
        hypothesis = self.decode(audio, end)
        rest = hypothesis[self.committed_length(hypothesis):]
        span = (self.start + int(rest[0][2] * RATE), end) if rest else None
        return join([w[1] for w in rest]), span


class EnergyGate:
    """Speech by level above the room: Silero missed 90% of muffled, reverberant speech at 15 dB SNR.

    The noise floor follows each window's energy down at once and creeps up about 0.6 dB/s, so steady
    room noise is learned while talk stays above it. Opens OPEN_DB above the floor, closes after HOLD_S
    below CLOSE_DB.
    """
    OPEN_DB, CLOSE_DB, HOLD_S = 9.0, 5.0, 0.5

    def __init__(self, window: int):
        self.floor = None
        self.open = False
        self.hold = 0
        self.hold_windows = int(self.HOLD_S * RATE / window)
        self.creep = 0.6 * window / RATE

    def update(self, chunk: np.ndarray) -> bool:
        energy = 10 * np.log10(float(np.mean(chunk ** 2)) + 1e-12)
        self.floor = energy if self.floor is None or energy < self.floor else self.floor + self.creep
        if energy > self.floor + self.OPEN_DB:
            self.open, self.hold = True, self.hold_windows
        elif self.open and energy < self.floor + self.CLOSE_DB:
            self.hold -= 1
            self.open = self.hold > 0
        return self.open


def quietest(samples: np.ndarray, start: int, end: int) -> int:
    """Mirror of DecodeWindow.quietest: the middle of the quietest 0.1 s between start and end."""
    size = RATE // 10
    starts = range(start, end - size + 1, size // 4)
    return min(starts, key=lambda at: float(np.sum(samples[at:at + size] ** 2))) + size // 2 if len(starts) else end


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("wav", type=Path)
    parser.add_argument("--events-out", type=Path, required=True)
    parser.add_argument("--channel", choices=["processed", "raw"], default="processed")
    parser.add_argument("--step", type=float, default=0.5)
    parser.add_argument("--silence", type=float, default=0.8)
    parser.add_argument("--agree", type=int, default=2)
    parser.add_argument("--clauses", action="store_true", help="emit committed text only at clause punctuation, as the phone does before translating")
    parser.add_argument("--model", type=Path, default=ROOT / ".local" / "candidate-models" / "sensevoice-2024-07-17")
    parser.add_argument("--qwen3-asr", type=Path, help="Qwen3-ASR sherpa-onnx directory instead of SenseVoice")
    parser.add_argument("--fire-red-asr", type=Path, help="FireRedASR2 AED sherpa-onnx directory instead of SenseVoice")
    parser.add_argument("--refine-fire-red", type=Path,
                        help="FireRedASR2 AED directory: SenseVoice still segments and commits, and each emitted clause's audio span is re-decoded once by FireRed")
    parser.add_argument("--finish-only", action="store_true",
                        help="no rolling steps: decode each utterance once, when detection ends it or --max-utterance cuts it (for slow recognisers)")
    parser.add_argument("--language", default="auto", choices=["auto", "zh", "en", "yue", "ja", "ko"],
                        help="SenseVoice language; zh fixes one-way Chinese listening instead of detecting per decode")
    parser.add_argument("--detector", choices=["silero", "hybrid"], default="silero",
                        help="hybrid: speech when Silero or the energy gate hears it")
    parser.add_argument("--detect-audio", type=Path,
                        help="aligned WAV (for example denoised) that decides when someone is talking; the recogniser still decodes the original")
    parser.add_argument("--max-utterance", type=float, default=30.0,
                        help="finish and restart the window after this many seconds of continuous speech")
    parser.add_argument("--quiet-cut", type=float, default=0.0,
                        help="move a --max-utterance cut to the quietest 0.1 s of this many seconds before it; the phone uses 1.2 when decoding once (DecodeWindow.java)")
    parser.add_argument("--realtime", type=float, default=0.0,
                        help="charge each decode's desktop time times this factor against the audio clock: commits arrive late and steps are skipped while busy, as on the phone")
    args = parser.parse_args()

    audio, rate = sf.read(str(args.wav), dtype="float32", always_2d=True)
    samples = audio[:, 1 if args.channel == "processed" and audio.shape[1] > 1 else 0]
    if rate != RATE:
        times = np.arange(0, len(samples) / rate, 1 / RATE)
        samples = np.interp(times, np.arange(len(samples)) / rate, samples).astype(np.float32)

    if args.fire_red_asr:
        directory = args.fire_red_asr
        engine = sherpa_onnx.OfflineRecognizer.from_fire_red_asr(
            encoder=str(directory / "encoder.int8.onnx"), decoder=str(directory / "decoder.int8.onnx"),
            tokens=str(directory / "tokens.txt"), num_threads=2)
    elif args.qwen3_asr:
        directory = args.qwen3_asr
        engine = sherpa_onnx.OfflineRecognizer.from_qwen3_asr(
            conv_frontend=str(directory / "conv_frontend.onnx"), encoder=str(directory / "encoder.int8.onnx"),
            decoder=str(directory / "decoder.int8.onnx"), tokenizer=str(directory / "tokenizer"), num_threads=2)
    else:
        engine = sherpa_onnx.OfflineRecognizer.from_sense_voice(
            model=str(args.model / "model.int8.onnx"), tokens=str(args.model / "tokens.txt"),
            num_threads=2, use_itn=True, language=args.language)
    config = sherpa_onnx.VadModelConfig()
    config.silero_vad.model = str(ROOT / ".local" / "candidate-models" / "silero_vad.onnx")
    config.silero_vad.threshold = 0.5
    config.silero_vad.min_silence_duration = args.silence
    config.silero_vad.min_speech_duration = 0.25
    config.silero_vad.max_speech_duration = 30
    config.sample_rate = RATE
    vad = sherpa_onnx.VoiceActivityDetector(config, buffer_size_in_seconds=600)
    window = config.silero_vad.window_size

    rolling = Rolling(engine, args.agree)
    events: list[tuple[float, str]] = []
    in_speech = False
    next_step = 0
    decodes, decode_seconds = 0, 0.0
    pad = int(0.3 * RATE)

    pending = ""
    pending_span: list[int] | None = None
    busy_until = 0.0  # audio time at which the simulated decoder is free again (--realtime)
    refine_busy = 0.0  # the same for the refining recogniser, which runs on its own thread on the phone
    refiner = None
    if args.refine_fire_red:
        directory = args.refine_fire_red
        refiner = sherpa_onnx.OfflineRecognizer.from_fire_red_asr(
            encoder=str(directory / "encoder.int8.onnx"), decoder=str(directory / "decoder.int8.onnx"),
            tokens=str(directory / "tokens.txt"), num_threads=2)

    def emit(at: float, text: str, span: tuple[int, int] | None, force: bool = False) -> None:
        """Committed words wait for a clause end with --clauses, so translation never gets a fragment."""
        nonlocal pending, pending_span, refine_busy
        pending += text
        if span:
            pending_span = [span[0], span[1]] if pending_span is None else [min(pending_span[0], span[0]), max(pending_span[1], span[1])]
        cut = len(pending) if force or not args.clauses else max((i + 1 for i, c in enumerate(pending) if c in CLAUSE_END), default=0)
        out, pending = pending[:cut].strip(), pending[cut:]
        if out:
            if refiner is not None and pending_span is not None:
                # Re-hear exactly this clause; a little context either side keeps edge syllables whole.
                clip = samples[max(0, pending_span[0] - int(0.25 * RATE)):min(len(samples), pending_span[1] + int(0.15 * RATE))]
                stream = refiner.create_stream()
                stream.accept_waveform(RATE, clip)
                began = time.perf_counter()
                refiner.decode_stream(stream)
                spent = time.perf_counter() - began
                at = max(at, refine_busy) + spent * args.realtime
                refine_busy = at
                refined = stream.result.text.replace("<sil>", "").strip()
                if refined:
                    out = refined
            events.append((at, out))
            print(f"  {at:7.2f} s  commit  {out}")
            pending_span = None if not pending else pending_span

    # Side chain: GTCRN denoising lifted Silero from 35% to 84% of speech on muffled room audio but made
    # SenseVoice worse, so a cleaned copy may decide when someone talks while the original is decoded.
    detect = samples
    if args.detect_audio:
        detect, _ = sf.read(str(args.detect_audio), dtype="float32")
        detect = np.pad(detect[:len(samples)], (0, max(0, len(samples) - len(detect))))
    gate = EnergyGate(window)
    utterance_start = 0
    for offset in range(0, len(samples) - window + 1, window):
        end = offset + window
        vad.accept_waveform(detect[offset:end])
        heard = gate.update(samples[offset:end])
        speaking = vad.is_speech_detected() or (args.detector == "hybrid" and heard)
        if in_speech and speaking and end - utterance_start >= args.max_utterance * RATE:
            # Continuous chatter never leaves a pause: commit what is there and start a fresh window.
            cut = quietest(samples, max(rolling.start, end - int(args.quiet_cut * RATE)), end) if args.quiet_cut else end
            began = time.perf_counter()
            text, span = rolling.finish(samples, cut)
            spent = time.perf_counter() - began
            busy_until = max(end / RATE, busy_until) + spent * args.realtime
            emit(busy_until, text, span, force=True)
            decode_seconds += spent
            decodes += 1
            rolling.reset(cut)
            utterance_start = cut
            next_step = end + int(args.step * RATE)
        if speaking and not in_speech:
            in_speech = True
            rolling.reset(max(0, end - pad - int(0.3 * RATE)))
            utterance_start = end
            next_step = end + int(args.step * RATE)
        elif in_speech and not speaking:
            began = time.perf_counter()
            text, span = rolling.finish(samples, end)
            spent = time.perf_counter() - began
            emit(max(end / RATE, busy_until) + spent * args.realtime, text, span, force=True)
            busy_until = max(end / RATE, busy_until) + spent * args.realtime
            decode_seconds += spent
            decodes += 1
            in_speech = False
        elif in_speech and not args.finish_only and end >= next_step and end / RATE >= busy_until:
            began = time.perf_counter()
            text, span = rolling.step(samples, end)
            spent = time.perf_counter() - began
            busy_until = end / RATE + spent * args.realtime
            emit(busy_until, text, span)
            decode_seconds += spent
            decodes += 1
            next_step = end + int(args.step * RATE)
        while not vad.empty():
            vad.pop()
    if in_speech:
        text, span = rolling.finish(samples, len(samples))
        emit(len(samples) / RATE, text, span, force=True)

    args.events_out.parent.mkdir(parents=True, exist_ok=True)
    lines = ["ms\ttype\tvalue"] + [f"{int(at * 1000)}\tfinal\t{text}" for at, text in events]
    args.events_out.write_text("\n".join(lines) + "\n", encoding="utf-8")
    copy = args.events_out.with_name(args.events_out.name.replace(".events.tsv", ".wav"))
    if copy.resolve() != args.wav.resolve():
        copy.write_bytes(args.wav.read_bytes())
    print(f"  {len(events)} commits, {decodes} decodes, mean decode {1000 * decode_seconds / max(decodes, 1):.0f} ms")


if __name__ == "__main__":
    main()
