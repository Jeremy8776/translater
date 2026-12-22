"""Listen bench: replay saved room recordings the way the phone's RollingRecognizer hears them, once per option.

Usage (from the app folder, the venv with sherpa_onnx and soundfile):
  .local/venv-tts/Scripts/python.exe scripts/listen-decode-bench.py WAV [WAV ...] --options base,level-20,wpe,eager-0.2
      [--script family-zh] [--phone-factor 2.4] [--show]

Chinese Listen decodes each utterance once with FireRedASR2 AED. This mirrors accept() in RollingRecognizer: 100 ms
chunks, Silero on a streaming GTCRN copy, 0.5 s pause, 4 s window cut at the quietest 0.1 s of its last 1.2 s, and a
silent piece decoded again behind 0.3 s of silence. Each option changes one thing:

- base: the app.
- level-N: each utterance scaled by one constant gain to -N dBFS (90th percentile of 20 ms frames) before decoding.
- wpe: weighted prediction error dereverberation (Nakatani et al. 2010) on the utterance, single channel, no model.
- tail-S / lead-S: S seconds of silence after / before the audio.
- eager-S: start decoding after S seconds of pause and keep the result if the pause reaches 0.5 s; if speech resumes
  the decode is thrown away. Same words are expected, sooner; the cost is the thrown-away decodes, which hold the one
  decoding thread, including those made in talk that runs on to the window's cut.
- pause-S: Silero with an S second pause instead of 0.5 s.
- fire-gtcrn / fire-raw: FireRedVAD instead of Silero, on the denoised copy or on the raw audio, with the app's 0.5
  threshold, 0.25 s of speech and 0.5 s pause. Needs fire-red-vad-probs.py first; its header has the three commands.

Reported per option: error in conversation order over the whole script (score-latency.py's alignment), lines with no
word matched, and, with every decode charged at desktop time times --phone-factor on one thread, how long after an
utterance's last speech its text was ready. That last speech is the detector's own opinion, so it cannot compare two
detectors; the last column can. It takes every script character both this option and the first one got right, and says
how much later (+) or sooner (-) its text was ready, mean and 90th percentile. Recordings stay under .local/, which git ignores.
"""
import argparse
import importlib.util
import time
from pathlib import Path

import numpy as np
import sherpa_onnx
import soundfile as sf

ROOT = Path(__file__).resolve().parents[1]
RATE = 16000
CHUNK = RATE // 10
PAUSE = 0.5
WINDOW = 4 * RATE
LOOK_BACK = RATE * 6 // 5
ONSET_PAD = RATE * 3 // 5
MODELS = ROOT / ".local" / "candidate-models"


def load(name: str):
    spec = importlib.util.spec_from_file_location(name.replace("-", "_"), ROOT / "scripts" / f"{name}.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def silero(pause: float):
    config = sherpa_onnx.VadModelConfig()
    config.silero_vad.model = str(MODELS / "silero_vad.onnx")
    config.silero_vad.threshold = 0.5
    config.silero_vad.min_silence_duration = pause
    config.silero_vad.min_speech_duration = 0.25
    config.silero_vad.max_speech_duration = 30
    config.sample_rate = RATE
    return sherpa_onnx.VoiceActivityDetector(config, buffer_size_in_seconds=600)


def denoised(samples: np.ndarray) -> list[np.ndarray]:
    """What the phone's detector hears: GTCRN run chunk by chunk with its state kept."""
    model = sherpa_onnx.OfflineSpeechDenoiserModelConfig(
        gtcrn=sherpa_onnx.OfflineSpeechDenoiserGtcrnModelConfig(model=str(ROOT / "native" / "models" / "gtcrn_simple.onnx")))
    engine = sherpa_onnx.OnlineSpeechDenoiser(sherpa_onnx.OnlineSpeechDenoiserConfig(model=model))
    return [np.asarray(engine.run(samples[at:at + CHUNK], RATE).samples, dtype="float32") for at in range(0, len(samples), CHUNK)]


def speaking(chunks: list[np.ndarray], pause: float) -> list[bool]:
    vad, out = silero(pause), []
    for chunk in chunks:
        vad.accept_waveform(chunk)
        while not vad.empty():
            vad.pop()
        out.append(vad.is_speech_detected())
    return out


def fire_speaking(probabilities: np.ndarray, lengths: list[int]) -> list[bool]:
    """sherpa-onnx's FireRedVadModel::IsSpeech over 10 ms frames, read at the end of each chunk the detector was fed."""
    begun = quiet = 0
    on, frame, heard, out = False, 0, 0, []
    for length in lengths:
        heard += length
        while frame < len(probabilities) and frame * 160 + 400 <= heard:
            value, frame = float(probabilities[frame]), frame + 1
            at = frame * 160
            if value > 0.5:
                quiet = 0
                begun = begun or at
                on = on or at - begun >= RATE // 4
            elif not on:
                begun = 0
            elif value > 0.35:
                quiet = 0
            else:
                quiet = quiet or at
                if at - quiet >= PAUSE * RATE:
                    on, begun, quiet = False, 0, 0
        out.append(on)
    return out


def quietest(samples: np.ndarray, start: int, end: int) -> int:
    """Mirror of DecodeWindow.quietest."""
    size = RATE // 10
    starts = range(start, end - size + 1, size // 4)
    return min(starts, key=lambda at: float(np.sum(samples[at:at + size] ** 2))) + size // 2 if len(starts) else end


def utterances(samples: np.ndarray, states: list[bool]) -> list[tuple[int, int, int, bool]]:
    """(start, end, sample at which the decode is asked for, ended by a pause) as accept() schedules them."""
    out, inside, start, began = [], False, 0, 0
    for index, detected in enumerate(states):
        now = min(len(samples), (index + 1) * CHUNK)
        if detected and inside and now - began >= WINDOW:
            cut = quietest(samples, max(start, now - LOOK_BACK), now)
            out.append((start, cut, now, False))
            start = began = cut
        if detected and not inside:
            inside, start, began = True, max(0, now - ONSET_PAD), now
        elif inside and not detected:
            inside = False
            out.append((start, now, now, True))
    if inside:
        out.append((start, len(samples), len(samples), True))
    return out


def dereverberated(samples: np.ndarray, taps: int = 10, delay: int = 3, rounds: int = 3) -> np.ndarray:
    """Single-channel WPE: subtract what the frames DELAY to DELAY+TAPS back predict of each frequency bin."""
    size, hop = 512, 128
    if len(samples) < size * 4:
        return samples
    window = np.hanning(size + 1)[:-1]
    padded = np.pad(samples.astype(np.float64), (size, size + hop))
    count = (len(padded) - size) // hop
    frames = np.stack([padded[i * hop:i * hop + size] * window for i in range(count)])
    observed = np.fft.rfft(frames).T  # bins, frames
    bins = observed.shape[0]
    past = np.zeros((bins, taps, count), complex)
    for tap in range(taps):
        shift = delay + tap
        past[:, tap, shift:] = observed[:, :count - shift]
    clean = observed
    for _ in range(rounds):
        power = np.maximum(np.abs(clean) ** 2, 1e-10 * np.max(np.abs(observed) ** 2))
        weighted = past / power[:, None, :]
        matrix = weighted @ past.conj().transpose(0, 2, 1)
        matrix += 1e-6 * np.trace(matrix, axis1=1, axis2=2).real[:, None, None] / taps * np.eye(taps) + 1e-12 * np.eye(taps)
        vector = weighted @ observed.conj()[:, :, None]
        clean = observed - (np.linalg.solve(matrix, vector).conj().transpose(0, 2, 1) @ past)[:, 0, :]
    frames = np.fft.irfft(clean.T, size) * window
    out, norm = np.zeros(len(padded)), np.zeros(len(padded))
    for i in range(count):
        out[i * hop:i * hop + size] += frames[i]
        norm[i * hop:i * hop + size] += window ** 2
    return (out / np.maximum(norm, 1e-6))[size:size + len(samples)].astype(np.float32)


def levelled(samples: np.ndarray, target: float) -> np.ndarray:
    size = RATE // 50
    count = len(samples) // size
    if not count:
        return samples
    loud = np.percentile(np.sqrt(np.mean(samples[:count * size].reshape(count, size) ** 2, axis=1)), 90)
    gain = min(10 ** (target / 20) / max(loud, 1e-6), 0.99 / max(float(np.max(np.abs(samples))), 1e-6))
    return (samples * gain).astype(np.float32)


def prepared(option: str, samples: np.ndarray) -> np.ndarray:
    name, _, value = option.partition("-")
    silence = np.zeros(int(float(value or 0) * RATE), np.float32) if name in ("tail", "lead") else None
    if name == "level":
        return levelled(samples, -float(value))
    if name == "wpe":
        return dereverberated(samples)
    if name == "tail":
        return np.concatenate([samples, silence])
    if name == "lead":
        return np.concatenate([silence, samples])
    return samples


class Decoder:
    """FireRed as OnceDecoder runs it, remembering each audio span so shared decodes are paid for once."""

    def __init__(self, directory: Path):
        self.engine = sherpa_onnx.OfflineRecognizer.from_fire_red_asr(
            encoder=str(directory / "encoder.int8.onnx"), decoder=str(directory / "decoder.int8.onnx"),
            tokens=str(directory / "tokens.txt"), num_threads=2)
        self.seen: dict[tuple, tuple[str, float]] = {}

    def once(self, samples: np.ndarray) -> str:
        stream = self.engine.create_stream()
        stream.accept_waveform(RATE, samples)
        self.engine.decode_stream(stream)
        return stream.result.text.replace("<sil>", "").strip()

    def __call__(self, key: tuple, samples: np.ndarray) -> tuple[str, float]:
        if key not in self.seen:
            began = time.perf_counter()
            text = self.once(samples)
            if not text and len(samples) >= RATE * 3 // 2:
                text = self.once(np.concatenate([np.zeros(RATE * 3 // 10, np.float32), samples]))
            self.seen[key] = (text, time.perf_counter() - began)
        return self.seen[key]


def run(option: str, wav: Path, samples: np.ndarray, chunks, states, decoder: Decoder, factor: float):
    """Texts in order, when each was ready, seconds from each pause-ended utterance's last speech to its text, decodes, thrown-away decodes."""
    eager = float(option.split("-")[1]) if option.startswith("eager") else 0.0
    early = speaking(chunks, eager) if eager else states
    free, texts, ready, waits, decodes, wasted = 0.0, [], [], [], 0, 0
    kind = "base" if eager or option.startswith(("fire-", "pause-")) else option
    for start, end, asked, paused in utterances(samples, states):
        result = None
        if eager:
            first, last = start // CHUNK, asked // CHUNK
            for index in range(first + 1, last):
                # The early detector went quiet: decode what there is, unless a decode is still running.
                if early[index - 1] and not early[index] and (index + 1) * CHUNK - start >= RATE // 2:
                    at = (index + 1) * CHUNK
                    if free > at / RATE:
                        continue
                    text, spent = decoder((wav.name, kind, start, at), prepared(kind, samples[start:at]))
                    free = at / RATE + spent * factor
                    decodes += 1
                    # Talk that runs on to the window's cut is decoded again there, so its early decode is always lost.
                    if not paused or any(early[index:last]):
                        wasted += 1
                    else:
                        result = (text, max(free, asked / RATE))
        if result is None:
            text, spent = decoder((wav.name, kind, start, end), prepared(kind, samples[start:end]))
            free = max(free, asked / RATE) + spent * factor
            decodes += 1
            result = (text, free)
        texts.append(result[0])
        ready.append(result[1])
        if paused:
            waits.append(result[1] - (asked / RATE - PAUSE))
    return texts, ready, waits, decodes, wasted


def spread(waits: list[float]) -> str:
    """Median / 90th percentile; a recording the detector heard nothing in has neither."""
    return f"{np.median(waits):.2f} / {np.percentile(waits, 90):.2f}" if waits else "none"


def shift(later: list[float]) -> str:
    return f"{np.mean(later):+.2f} / {np.percentile(later, 90):+.2f}" if later else "none"


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("wavs", type=Path, nargs="+")
    parser.add_argument("--options", default="base")
    parser.add_argument("--script", default="family-zh")
    parser.add_argument("--fire-red", type=Path, default=MODELS / "sherpa-onnx-fire-red-asr2-zh_en-int8-2026-02-26")
    parser.add_argument("--phone-factor", type=float, default=2.4)
    parser.add_argument("--save-detection", type=Path, help="write the audio FireRedVAD needs here, and stop")
    parser.add_argument("--detection", type=Path, help="where fire-red-vad-probs.py left its probabilities")
    parser.add_argument("--show", action="store_true")
    args = parser.parse_args()

    latency = load("score-latency")
    scorer = latency.scorer
    lines = [row.split("\t")[3] for row in (ROOT / "config" / "test-conversations" / f"{args.script}.tsv")
             .read_text(encoding="utf-8").splitlines()[1:] if row.strip()]
    units = [scorer.units(line) for line in lines]
    reference = [unit for line in units for unit in line]
    decoder = Decoder(args.fire_red)
    totals = {option: [0, 0, 0, [], 0, 0] for option in args.options.split(",")}
    shifts = {option: [] for option in totals}
    print("recording\toption\terror\tlines lost\ttext ready after speech, median / 90th\tdecodes\tthrown away\tlater than first option, mean / 90th")
    for wav in args.wavs:
        audio, rate = sf.read(str(wav), dtype="float32", always_2d=True)
        assert rate == RATE, f"{wav} is {rate} Hz"
        samples = np.ascontiguousarray(audio[:, 1 if audio.shape[1] > 1 else 0])
        chunks = denoised(samples)
        if args.save_detection:
            args.save_detection.mkdir(parents=True, exist_ok=True)
            np.savez(args.save_detection / f"{wav.stem}.audio.npz", gtcrn=np.concatenate(chunks), raw=samples)
            continue
        states = speaking(chunks, PAUSE)

        def heard_by(option: str) -> list[bool]:
            if option.startswith("pause-"):
                return speaking(chunks, float(option.split("-")[1]))
            if not option.startswith("fire-"):
                return states
            source = option.split("-")[1]
            lengths = [len(chunk) for chunk in chunks] if source == "gtcrn" else [len(samples[at:at + CHUNK]) for at in range(0, len(samples), CHUNK)]
            return fire_speaking(np.load(args.detection / f"{wav.stem}.probs.npz")[source], lengths)

        first = None
        for option, total in totals.items():
            texts, ready, waits, decodes, wasted = run(option, wav, samples, chunks, heard_by(option), decoder, args.phone_factor)
            heard = scorer.units(" ".join(texts))
            when = [at for text, at in zip(texts, ready) for _ in scorer.units(text)]
            assert len(when) == len(heard)
            edits = scorer.distance(reference, heard)
            matched, lost, at = latency.align(reference, heard), 0, 0
            arrival = [None if m is None else when[m] for m in matched]
            first = first or arrival
            later = [b - a for a, b in zip(first, arrival) if a is not None and b is not None]
            shifts[option] += later
            for line in units:
                lost += all(m is None for m in matched[at:at + len(line)])
                at += len(line)
            total[0] += edits; total[1] += len(reference); total[2] += lost; total[3] += waits; total[4] += decodes; total[5] += wasted
            print(f"{wav.stem}\t{option}\t{100 * edits / len(reference):.1f}%\t{lost}\t{spread(waits)}\t{decodes}\t{wasted}\t{shift(later)}", flush=True)
            if args.show:
                print("  " + " | ".join(texts), flush=True)
    if args.save_detection:
        return
    for option, (edits, count, lost, waits, decodes, wasted) in totals.items():
        print(f"ALL\t{option}\t{100 * edits / count:.1f}%\t{lost}\t{spread(waits)}\t{decodes}\t{wasted}\t{shift(shifts[option])}")


if __name__ == "__main__":
    main()
