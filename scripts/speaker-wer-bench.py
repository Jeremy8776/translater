"""Speaker mode recognition bench: word error on the wearer's own voice, per recogniser option.

Usage (from the app folder, the venv with sherpa_onnx and soundfile):
  .local/venv-tts/Scripts/python.exe scripts/speaker-wer-bench.py WAV REFERENCE.txt [--channel processed|raw]
      [--from 0] [--to 0] [--options sv-auto,sv-en,firered,qwen3] [--windows 8,30] [--overlaps 0,1]

Mirrors the phone's RollingRecognizer closely enough to compare options on identical audio:
- Silero VAD with the conversation's 0.3 s pause ends an utterance.
- Talk with no such pause is cut every WINDOW seconds (MAX_WINDOW is 8 s on the phone). With OVERLAP > 0 the
  next window also hears the last OVERLAP seconds before the cut, and words it repeats are removed
  (merge_overlap), which is the change being considered for the cut.
- Each window is decoded once, when it ends. The phone also re-decodes while someone talks, but what it
  finally keeps for a window is this decode.
- SenseVoice auto-detect windows tagged neither en nor zh are dropped, as LanguageGuard does when the
  streaming captions showed no Chinese. shortcut: the caption rescue is not simulated, so drops here are an
  upper bound; add the streaming model if auto-detect comes close to winning.

REFERENCE.txt holds what was said, in order, one or more lines. Word error rate is scored over the whole
run with score-conversation.py's units (lowercase, no punctuation, numbers as digits, Chinese characters
counted one each), so a window heard as Chinese while English was spoken counts against the option.
Recordings stay under .local/, which git ignores.
"""
import argparse
import importlib.util
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
RATE = 16000
MODELS = ROOT / ".local" / "candidate-models"


def _scorer():
    spec = importlib.util.spec_from_file_location("score_conversation", ROOT / "scripts" / "score-conversation.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def word_error(reference: str, hypothesis: str, scorer=None) -> tuple[int, int]:
    """(edits, reference units): the WER numerator and denominator."""
    scorer = scorer or _scorer()
    ref = scorer.units(reference)
    return scorer.distance(ref, scorer.units(hypothesis)), len(ref)


def merge_overlap(previous: str, following: str, longest: int = 8) -> str:
    """
    The words of `following` after any it repeats from the end of `previous`. Both windows heard the overlap,
    so up to `longest` words at the start of the second may be the same words again; the longest run that
    matches the end of the first is removed. Comparison ignores case and punctuation.
    """
    def norm(word: str) -> str:
        return re.sub(r"[^\w]", "", word.lower())

    # A lone comma from the decoder is not a word, and would hide a match.
    before = [word for word in previous.split() if norm(word)]
    after = [word for word in following.split() if norm(word)]
    tail = [norm(word) for word in before[-longest:]]
    for size in range(min(longest, len(tail), len(after)), 0, -1):
        if tail[-size:] == [norm(word) for word in after[:size]]:
            return " ".join(after[size:])
    return following


def windows(speech: list[tuple[int, int]], window: float, overlap: float) -> list[tuple[int, int, bool]]:
    """
    (start, end, continues) sample spans to decode. Utterances longer than `window` seconds are cut every
    `window` seconds; a piece after a cut starts `overlap` seconds early and is marked as continuing.
    """
    out: list[tuple[int, int, bool]] = []
    size, back = int(window * RATE), int(overlap * RATE)
    for start, end in speech:
        cut, first = start, True
        while cut < end:
            stop = min(end, cut + size)
            out.append((cut if first else max(start, cut - back), stop, not first))
            cut, first = stop, False
    return out


def speech_spans(samples, silence: float) -> list[tuple[int, int]]:
    import sherpa_onnx

    config = sherpa_onnx.VadModelConfig()
    config.silero_vad.model = str(MODELS / "silero_vad.onnx")
    config.silero_vad.threshold = 0.5
    config.silero_vad.min_silence_duration = silence
    config.silero_vad.min_speech_duration = 0.25
    config.silero_vad.max_speech_duration = 600
    config.sample_rate = RATE
    vad = sherpa_onnx.VoiceActivityDetector(config, buffer_size_in_seconds=1200)
    spans: list[tuple[int, int]] = []
    step = config.silero_vad.window_size
    for offset in range(0, len(samples) - step + 1, step):
        vad.accept_waveform(samples[offset:offset + step])
        while not vad.empty():
            spans.append((vad.front.start, vad.front.start + len(vad.front.samples)))
            vad.pop()
    vad.flush()
    while not vad.empty():
        spans.append((vad.front.start, vad.front.start + len(vad.front.samples)))
        vad.pop()
    # The VAD confirms speech late; the phone pads the start the same way (ONSET_PAD is 0.6 s).
    pad = int(0.3 * RATE)
    return [(max(0, a - pad), min(len(samples), b + int(0.1 * RATE))) for a, b in spans]


def engine(option: str):
    import sherpa_onnx

    if option.startswith("sv-"):
        directory = MODELS / "sensevoice-2024-07-17"
        return sherpa_onnx.OfflineRecognizer.from_sense_voice(
            model=str(directory / "model.int8.onnx"), tokens=str(directory / "tokens.txt"), num_threads=2,
            use_itn=True, language={"sv-auto": "auto", "sv-en": "en"}[option])
    if option == "firered":
        directory = MODELS / "sherpa-onnx-fire-red-asr2-zh_en-int8-2026-02-26"
        return sherpa_onnx.OfflineRecognizer.from_fire_red_asr(
            encoder=str(directory / "encoder.int8.onnx"), decoder=str(directory / "decoder.int8.onnx"),
            tokens=str(directory / "tokens.txt"), num_threads=2)
    if option == "qwen3":
        directory = MODELS / "sherpa-onnx-qwen3-asr-0.6B-int8-2026-03-25"
        return sherpa_onnx.OfflineRecognizer.from_qwen3_asr(
            conv_frontend=str(directory / "conv_frontend.onnx"), encoder=str(directory / "encoder.int8.onnx"),
            decoder=str(directory / "decoder.int8.onnx"), tokenizer=str(directory / "tokenizer"), num_threads=2)
    raise SystemExit(f"unknown option {option}")


def transcribe(recogniser, option: str, samples, spans) -> tuple[str, int]:
    """The run's text and how many windows LanguageGuard would drop."""
    text, dropped = "", 0
    for start, end, continues in spans:
        stream = recogniser.create_stream()
        stream.accept_waveform(RATE, samples[start:end])
        recogniser.decode_stream(stream)
        heard = stream.result.text.replace("<sil>", "").strip()
        lang = re.sub(r"[^a-z]", "", getattr(stream.result, "lang", "") or "")
        if option == "sv-auto" and lang and lang not in ("en", "zh"):
            dropped += 1
            continue
        if continues and text:
            heard = merge_overlap(text, heard)
        text = f"{text} {heard}".strip()
    return text, dropped


def main() -> None:
    import numpy as np
    import soundfile as sf

    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("wav", type=Path)
    parser.add_argument("reference", type=Path)
    parser.add_argument("--channel", choices=["processed", "raw"], default="processed")
    parser.add_argument("--from", dest="start", type=float, default=0.0, help="seconds into the recording to start")
    parser.add_argument("--to", type=float, default=0.0, help="seconds into the recording to stop (0 is the end)")
    parser.add_argument("--silence", type=float, default=0.3)
    parser.add_argument("--options", default="sv-auto,sv-en,firered,qwen3")
    parser.add_argument("--windows", default="8,30")
    parser.add_argument("--overlaps", default="0,1")
    parser.add_argument("--show", action="store_true", help="print each option's text")
    args = parser.parse_args()

    audio, rate = sf.read(str(args.wav), dtype="float32", always_2d=True)
    samples = audio[:, 1 if args.channel == "processed" and audio.shape[1] > 1 else 0]
    if rate != RATE:
        times = np.arange(0, len(samples) / rate, 1 / RATE)
        samples = np.interp(times, np.arange(len(samples)) / rate, samples).astype(np.float32)
    samples = samples[int(args.start * RATE):int(args.to * RATE) if args.to else len(samples)]
    reference = args.reference.read_text(encoding="utf-8")
    scorer = _scorer()
    speech = speech_spans(samples, args.silence)
    longest = max(b - a for a, b in speech) / RATE if speech else 0
    print(f"{args.wav.name}: {len(samples) / RATE:.1f} s, {len(speech)} utterances, longest {longest:.1f} s, "
          f"{len(scorer.units(reference))} reference words")
    print("option\twindow\toverlap\tWER\tedits\tdropped")
    for option in args.options.split(","):
        recogniser = engine(option)
        for window in (float(w) for w in args.windows.split(",")):
            for overlap in (float(o) for o in args.overlaps.split(",")):
                if window >= longest and overlap > 0:
                    continue  # nothing is cut, so the overlap changes nothing
                text, dropped = transcribe(recogniser, option, samples, windows(speech, window, overlap))
                edits, total = word_error(reference, text, scorer)
                print(f"{option}\t{window:g}\t{overlap:g}\t{100 * edits / max(total, 1):.1f}%\t{edits}\t{dropped}")
                if args.show:
                    print(f"  {text}")


if __name__ == "__main__":
    main()
