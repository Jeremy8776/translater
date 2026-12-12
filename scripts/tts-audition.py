"""Render each candidate neural voice introducing itself, so voices can be chosen by ear and then by name.

Usage (from the app folder):
  python scripts/tts-audition.py --model DIR --language en|zh --out FILE.wav

Names are fixed per speaker id in VOICES below, and gender comes from scripts/voice-pitch.py rather than from
the name: English males measured 103 to 140 Hz and females 187 to 266 Hz on these models, against the 165 Hz
boundary the phone uses (PitchGender).
"""
import argparse
from pathlib import Path

import numpy as np
import sherpa_onnx
import soundfile as sf

ROOT = Path(__file__).resolve().parents[1]

VOICES = {
    "en": [
        (60, "Nora", "female"), (150, "Ivy", "female"), (20, "Ruby", "female"),
        (840, "Willow", "female"), (180, "Hazel", "female"), (450, "Tessa", "female"),
        (90, "Arthur", "male"), (600, "Miles", "male"), (870, "Victor", "male"),
        (720, "Felix", "male"), (360, "Hugo", "male"), (330, "Jonah", "male"),
    ],
    "zh": [
        (7, "婷婷", "female"), (140, "雅琴", "female"), (70, "丽娜", "female"),
        (133, "玉兰", "female"), (77, "小蕊", "female"), (35, "佳颖", "female"),
        (119, "建国", "male"), (163, "志强", "male"), (98, "宏伟", "male"),
        (58, "俊杰", "male"), (153, "明辉", "male"), (21, "志远", "male"),
    ],
}


def build(model: Path, threads: int) -> sherpa_onnx.OfflineTts:
    candidates = [f for f in sorted(model.glob("*.onnx")) if f.name != "model.int8.onnx"]
    voice = next((f for f in candidates if f.name.endswith(".int8.onnx")), candidates[0])
    lexicon = model / "lexicon.txt"
    return sherpa_onnx.OfflineTts(sherpa_onnx.OfflineTtsConfig(
        model=sherpa_onnx.OfflineTtsModelConfig(
            vits=sherpa_onnx.OfflineTtsVitsModelConfig(
                model=str(voice), tokens=str(model / "tokens.txt"),
                lexicon=str(lexicon) if lexicon.is_file() else "",
                data_dir=str(model / "espeak-ng-data") if (model / "espeak-ng-data").is_dir() else "",
                dict_dir=str(model / "dict") if (model / "dict").is_dir() else "",
            ),
            num_threads=threads,
        ),
        max_num_sentences=1,
    ))


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--model", type=Path, required=True)
    parser.add_argument("--language", choices=["en", "zh"], required=True)
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--threads", type=int, default=4)
    args = parser.parse_args()

    tts = build(args.model, args.threads)
    pieces, rate = [], None
    for speaker, name, gender in VOICES[args.language]:
        line = f"Hello, I am {name}." if args.language == "en" else f"你好，我是{name}。"
        audio = tts.generate(line, sid=speaker, speed=1.0)
        rate = rate or audio.sample_rate
        pieces.append(np.asarray(audio.samples, dtype="float32"))
        pieces.append(np.zeros(int(rate * 0.7), dtype="float32"))
        print(f"{name:8s} {gender:6s} speaker {speaker}")
    sf.write(str(args.out), np.concatenate(pieces), rate)
    print("wrote", args.out)


if __name__ == "__main__":
    main()
