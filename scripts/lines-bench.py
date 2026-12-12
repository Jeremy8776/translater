"""Recogniser comparison on perfect line cuts: one scripted line per WAV, one decode each.

This isolates the model from detection and windowing, which is how FireRedASR2 was chosen over
SenseVoice (docs/FLUID_INTERPRETATION.md, "Listen: recognisers, gain, live rooms"). Decoding and
scoring are separate steps because Dolphin needs its own PyTorch venv while the sherpa-onnx models
need the system Python.

  py scripts/lines-bench.py decode .local/test-conversations/family-zh-lines --out .local/bench/zh-firered.lines.tsv \
      --fire-red .local/candidate-models/sherpa-onnx-fire-red-asr2-zh_en-int8-2026-02-26
  py scripts/lines-bench.py decode ...family-zh-lines --out .local/bench/zh-sense.lines.tsv \
      --sense-voice .local/candidate-models/sensevoice-2024-07-17 --language zh
  .local/venv-dolphin/Scripts/python scripts/lines-bench.py decode ...family-zh-lines \
      --out .local/bench/zh-dolphin.lines.tsv --dolphin .local/candidate-models/dolphin-cn-dialect-small-streaming
  py scripts/lines-bench.py score .local/bench/zh-dolphin.lines.tsv --script config/test-conversations/family-zh.tsv

The decode step writes index, seconds of audio, decode seconds and text. Scoring reuses
score-conversation.py's units, number normalisation and edit distance, so figures sit beside the
existing tables. Error is per line and overall, counting characters for Chinese and words for English.
"""
import argparse
import csv
import importlib.util
import re
import sys
import time
from pathlib import Path

import numpy as np
import soundfile as sf

ROOT = Path(__file__).resolve().parents[1]
RATE = 16000

# Lines are Chinese; a Windows console defaults to cp1252 and would fail on the first decode printed.
for stream in (sys.stdout, sys.stderr):
    if hasattr(stream, "reconfigure"):
        stream.reconfigure(encoding="utf-8", errors="replace")


def read_mono(wav: Path) -> np.ndarray:
    """16 kHz mono float32, channel 0, resampled if the clip is not already at RATE."""
    audio, rate = sf.read(str(wav), dtype="float32", always_2d=True)
    samples = audio[:, 0]
    if rate != RATE:
        times = np.arange(0, len(samples) / rate, 1 / RATE)
        samples = np.interp(times, np.arange(len(samples)) / rate, samples).astype(np.float32)
    return np.ascontiguousarray(samples)


def sherpa_engine(args: argparse.Namespace):
    import sherpa_onnx
    if args.fire_red:
        return sherpa_onnx.OfflineRecognizer.from_fire_red_asr(
            encoder=str(args.fire_red / "encoder.int8.onnx"), decoder=str(args.fire_red / "decoder.int8.onnx"),
            tokens=str(args.fire_red / "tokens.txt"), num_threads=args.threads)
    return sherpa_onnx.OfflineRecognizer.from_sense_voice(
        model=str(args.sense_voice / "model.int8.onnx"), tokens=str(args.sense_voice / "tokens.txt"),
        num_threads=args.threads, use_itn=True, language=args.language)


def decode_sherpa(clips: list[Path], args: argparse.Namespace) -> list[tuple[int, float, float, str]]:
    began = time.perf_counter()
    engine = sherpa_engine(args)
    print(f"model load {time.perf_counter() - began:.1f} s, {len(clips)} lines, {args.threads} threads")
    rows = []
    for index, clip in enumerate(clips):
        samples = read_mono(clip)
        started = time.perf_counter()
        stream = engine.create_stream()
        stream.accept_waveform(RATE, samples)
        engine.decode_stream(stream)
        took = time.perf_counter() - started
        rows.append((index, len(samples) / RATE, took, stream.result.text.strip()))
    return rows


def decode_dolphin(clips: list[Path], args: argparse.Namespace) -> list[tuple[int, float, float, str]]:
    """Same decoding as the Dolphin package's own transcribe.py: CTC prefix beam plus attention rescoring."""
    import torch
    import dolphin
    torch.set_num_threads(args.threads)
    began = time.perf_counter()
    model = dolphin.load_model(args.model_name, args.dolphin, "cpu")
    print(f"model load {time.perf_counter() - began:.1f} s, {len(clips)} lines, {args.threads} threads, "
          f"{args.model_name} lang {args.lang} region {args.region}")
    pick = lambda value: None if value in (None, "none") else value
    # Encoder-level contextual biasing, which small.cn.streaming supports: family names, kinship and
    # dialect words are exactly the long-tail phrases the recogniser keeps missing.
    hotwords = [line.strip() for line in args.hotwords.read_text(encoding="utf-8").splitlines() if line.strip()] \
        if args.hotwords else []
    extra = {"hotwords": hotwords, "use_deep_biasing": True, "use_two_stage_filter": True} if hotwords else {}
    if hotwords:
        print(f"{len(hotwords)} hotwords: {' '.join(hotwords)}")
    rows = []
    for index, clip in enumerate(clips):
        samples = read_mono(clip)
        waveform = torch.from_numpy(samples).unsqueeze(0)
        started = time.perf_counter()
        result = dolphin.transcribe(model, waveform, lang_sym=pick(args.lang), region_sym=pick(args.region),
                                    decoding_method=args.method, **extra)
        took = time.perf_counter() - started
        text = re.sub(r"<[^>]*>", "", result.text).replace("▁", " ").strip()
        rows.append((index, len(samples) / RATE, took, re.sub(r"\s+", " ", text)))
    return rows


def decode(args: argparse.Namespace) -> None:
    clips = sorted(args.lines.glob("*.wav"))
    if not clips:
        sys.exit(f"{args.lines}: no line WAVs")
    rows = decode_dolphin(clips, args) if args.dolphin else decode_sherpa(clips, args)
    args.out.parent.mkdir(parents=True, exist_ok=True)
    with args.out.open("w", encoding="utf-8", newline="") as handle:
        writer = csv.writer(handle, delimiter="\t")
        writer.writerow(["line", "audio_s", "decode_s", "text"])
        for index, audio_s, decode_s, text in rows:
            writer.writerow([index, f"{audio_s:.2f}", f"{decode_s:.3f}", text])
            print(f"  {index:02d} {audio_s:5.2f} s  {decode_s:5.2f} s  {text}")
    audio = sum(row[1] for row in rows)
    spent = sum(row[2] for row in rows)
    print(f"{args.out.name}: {len(rows)} lines, {audio:.1f} s audio, {spent:.1f} s decode, RTF {spent / audio:.3f}, "
          f"median {sorted(row[2] for row in rows)[len(rows) // 2]:.2f} s per line")


def cut(args: argparse.Namespace) -> None:
    """Across-the-table line cuts: the processed conversation sliced at each line's own span.

    make-test-conversation.py writes NAME-lines before the room is applied, so those clips are clean
    however the mix was made. Slicing the processed mix instead keeps the muffling, reverb tail, room
    noise and any overlapping neighbour, which is the condition the recogniser tables call
    "across the table".
    """
    samples = read_mono(args.conversation)
    starts = [float(row["start_s"]) for row in csv.DictReader(args.timing.open(encoding="utf-8"), delimiter="\t")]
    clips = sorted(args.clean_lines.glob("*.wav"))
    if len(clips) != len(starts):
        sys.exit(f"{len(clips)} clean lines against {len(starts)} start times")
    args.out_dir.mkdir(parents=True, exist_ok=True)
    for index, (clip, start) in enumerate(zip(clips, starts)):
        length = len(read_mono(clip))
        begin = int(start * RATE)
        sf.write(str(args.out_dir / f"{index:02d}.wav"), samples[begin:begin + length], RATE, subtype="PCM_16")
    print(f"{args.out_dir}: {len(clips)} lines cut from {args.conversation.name}")


def scorer():
    """score-conversation.py is not importable by name, so load it by path and reuse its helpers."""
    path = ROOT / "scripts" / "score-conversation.py"
    spec = importlib.util.spec_from_file_location("score_conversation", path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def score(args: argparse.Namespace) -> None:
    helpers = scorer()
    script = list(csv.DictReader(args.script.open(encoding="utf-8"), delimiter="\t"))
    hypotheses = list(csv.DictReader(args.lines_tsv.open(encoding="utf-8"), delimiter="\t"))
    if len(hypotheses) != len(script):
        print(f"warning: {len(hypotheses)} decoded lines against {len(script)} scripted lines")
    total_units = total_errors = 0
    for row in hypotheses:
        index = int(row["line"])
        if index >= len(script):
            continue
        reference = helpers.units(script[index]["text"])
        hypothesis = helpers.units(helpers.collapse_stutter(row["text"]))
        errors = helpers.distance(reference, hypothesis)
        total_units += len(reference)
        total_errors += errors
        rate = errors / len(reference) if reference else 0
        print(f"  {index:02d} {rate * 100:3.0f}%  {script[index]['text']}")
        print(f"        {row['text']}")
    overall = total_errors / total_units if total_units else 0
    print(f"{args.lines_tsv.name}: {overall * 100:.0f}% over {total_units} units ({total_errors} errors)")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = parser.add_subparsers(dest="step", required=True)

    run = sub.add_parser("decode")
    run.add_argument("lines", type=Path, help="directory of per-line WAVs, as make-test-conversation.py writes")
    run.add_argument("--out", type=Path, required=True)
    run.add_argument("--fire-red", type=Path, help="FireRedASR2 AED sherpa-onnx directory")
    run.add_argument("--sense-voice", type=Path, help="SenseVoice sherpa-onnx directory")
    run.add_argument("--dolphin", type=Path, help="Dolphin model directory (needs the PyTorch venv)")
    run.add_argument("--model-name", default="small.cn.streaming", help="Dolphin registry name")
    run.add_argument("--lang", default="zh", help="Dolphin language token, or none to let the model choose")
    run.add_argument("--region", default="none", help="Dolphin region token such as CN, or none")
    run.add_argument("--method", default="attention_rescoring", help="Dolphin decoding method")
    run.add_argument("--hotwords", type=Path, help="one phrase per line, biased into Dolphin's encoder")
    run.add_argument("--language", default="auto", help="SenseVoice language")
    run.add_argument("--threads", type=int, default=4)

    slice_ = sub.add_parser("cut")
    slice_.add_argument("conversation", type=Path, help="the processed conversation WAV (NAME-casual-16k.wav)")
    slice_.add_argument("--timing", type=Path, required=True, help="NAME-casual.tsv, which carries start_s")
    slice_.add_argument("--clean-lines", type=Path, required=True, help="NAME-casual-lines, for each line's length")
    slice_.add_argument("--out-dir", type=Path, required=True)

    check = sub.add_parser("score")
    check.add_argument("lines_tsv", type=Path)
    check.add_argument("--script", type=Path, default=ROOT / "config" / "test-conversations" / "family-zh.tsv")

    args = parser.parse_args()
    if args.step == "decode":
        if not (args.fire_red or args.sense_voice or args.dolphin):
            sys.exit("decode needs --fire-red, --sense-voice or --dolphin")
        decode(args)
    elif args.step == "cut":
        cut(args)
    else:
        score(args)


if __name__ == "__main__":
    main()
