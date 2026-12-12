"""Desktop bench for Dolphin-CN-Dialect on the same VAD phrases as replay-recognition.py --sense-voice.

Dolphin is PyTorch only, so it lives in its own venv without sherpa-onnx. Two steps:
  python scripts/dolphin-bench.py cut .local/test-conversations/dinner-family-16k.wav
      (system Python: Silero VAD phrases, written beside the WAV as .phrases.json)
  .local/venv-dolphin/Scripts/python scripts/dolphin-bench.py decode WAV --events-out OUT.events.tsv
      (decodes each phrase, writes an events file for score-conversation.py)
"""
import argparse
import json
import re
import sys
import time
from pathlib import Path

import numpy as np
import soundfile as sf

ROOT = Path(__file__).resolve().parents[1]
RATE = 16000
MODEL_DIR = ROOT / ".local" / "candidate-models" / "dolphin-cn-dialect-base-streaming"


def phrases_path(wav: Path) -> Path:
    return wav.with_suffix(".phrases.json")


def cut(wav: Path) -> None:
    """Same Silero settings as replay_sense_voice, so every model sees identical phrases."""
    import sherpa_onnx
    samples, rate = sf.read(str(wav), dtype="float32")
    if rate != RATE or samples.ndim != 1:
        sys.exit(f"{wav.name}: expected mono {RATE} Hz")
    config = sherpa_onnx.VadModelConfig()
    config.silero_vad.model = str(ROOT / ".local" / "candidate-models" / "silero_vad.onnx")
    config.silero_vad.threshold = 0.5
    config.silero_vad.min_silence_duration = 0.4
    config.silero_vad.min_speech_duration = 0.25
    config.silero_vad.max_speech_duration = 12
    config.sample_rate = RATE
    vad = sherpa_onnx.VoiceActivityDetector(config, buffer_size_in_seconds=120)
    window = config.silero_vad.window_size
    found: list[dict] = []

    def drain(at: float) -> None:
        while not vad.empty():
            segment = vad.front
            found.append({"start": segment.start, "end": segment.start + len(segment.samples), "at": at})
            vad.pop()

    for offset in range(0, len(samples) - window + 1, window):
        vad.accept_waveform(samples[offset:offset + window])
        drain((offset + window) / RATE)
    vad.flush()
    drain(len(samples) / RATE)
    phrases_path(wav).write_text(json.dumps(found, indent=1), encoding="utf-8")
    print(f"{wav.name}: {len(found)} phrases -> {phrases_path(wav).name}")


def decode(wav: Path, events_out: Path, lang: str | None, region: str | None, method: str, name: str) -> None:
    import torch
    import dolphin
    torch.set_num_threads(4)
    samples, _ = sf.read(str(wav), dtype="float32")
    phrases = json.loads(phrases_path(wav).read_text(encoding="utf-8"))
    began = time.perf_counter()
    model = dolphin.load_model(name, MODEL_DIR, "cpu")
    print(f"{wav.name}: model load {time.perf_counter() - began:.1f} s, {len(phrases)} phrases, lang {lang} region {region}")
    lines, decoding = ["ms\ttype\tvalue"], 0.0
    for phrase in phrases:
        waveform = torch.from_numpy(np.ascontiguousarray(samples[phrase["start"]:phrase["end"]])).unsqueeze(0)
        started = time.perf_counter()
        result = dolphin.transcribe(model, waveform, lang_sym=lang, region_sym=region, decoding_method=method)
        decoding += time.perf_counter() - started
        # Output carries <zh><CN><asr><notimestamp> tokens and upper-case SentencePiece words (▁WE▁WILL).
        text = re.sub(r"<[^>]*>", "", result.text).replace("▁", " ").strip().capitalize()
        text = re.sub(r"\s+", " ", text)
        print(f"  {phrase['end'] / RATE:7.2f} s  {text}")
        if text:
            lines.append(f"{int(phrase['at'] * 1000)}\tfinal\t{text}")
    events_out.parent.mkdir(parents=True, exist_ok=True)
    events_out.write_text("\n".join(lines) + "\n", encoding="utf-8")
    copy = events_out.with_name(events_out.name.replace(".events.tsv", ".wav"))
    if copy.resolve() != wav.resolve():
        copy.write_bytes(wav.read_bytes())
    print(f"  decode {decoding:.1f} s, RTF {decoding / (len(samples) / RATE):.3f}")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("step", choices=["cut", "decode"])
    parser.add_argument("wav", type=Path)
    parser.add_argument("--events-out", type=Path)
    parser.add_argument("--lang", default="zh", help="language token, or 'none' to let the model choose")
    parser.add_argument("--region", default="none", help="region token such as CN, or 'none'")
    parser.add_argument("--method", default="attention_rescoring")
    parser.add_argument("--model", default="base.cn.streaming")
    args = parser.parse_args()
    if args.step == "cut":
        cut(args.wav)
        return
    if not args.events_out:
        sys.exit("decode needs --events-out")
    pick = lambda value: None if value == "none" else value
    decode(args.wav, args.events_out, pick(args.lang), pick(args.region), args.method, args.model)


if __name__ == "__main__":
    main()
