"""Stage 2, step 3b: keep only generated lines that say what they should, at a sane pace.

  .local/venv-tts/Scripts/python scripts/voice_tune/filter_audio.py --audio audio24-v2 --kept kept-v2.jsonl

Reads --tokens (default text/tokens.jsonl; line order = audio file number) and audio24/*.wav. SenseVoice
reads each clip back; the text and the reading are compared as toneless pinyin syllables, so a homophone
(坐 for 做) is not counted as a fault, a missing or extra sound is. Kept when the syllable error rate is at
most 10%, the pace is 2.5 to 8 syllables a second, and sherpa gave at least one token. Writes kept.jsonl
with the text, the phone's token IDs and the clip path, plus a summary.
"""
import argparse
import json
from pathlib import Path

import numpy as np
import sherpa_onnx
import soundfile as sf
from pypinyin import lazy_pinyin

ROOT = Path(__file__).resolve().parents[2]
WORK = ROOT / ".local" / "voice-tune"
ASR = ROOT / ".local" / "candidate-models" / "sherpa-onnx-sense-voice-zh-en-ja-ko-yue-int8-2025-09-09"
MAX_ERROR, MIN_PACE, MAX_PACE = 0.10, 2.5, 8.0


def syllables(text: str) -> list[str]:
    return [s for s in lazy_pinyin([c for c in text if "一" <= c <= "鿿"]) if s.strip()]


def edit_distance(a: list[str], b: list[str]) -> int:
    row = list(range(len(b) + 1))
    for i, x in enumerate(a, 1):
        prev, row[0] = row[0], i
        for j, y in enumerate(b, 1):
            prev, row[j] = row[j], min(row[j] + 1, row[j - 1] + 1, prev + (x != y))
    return row[-1]


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--audio", default="audio24", help="Clip folder inside .local/voice-tune")
    parser.add_argument("--kept", default="kept.jsonl", help="Output file inside .local/voice-tune")
    parser.add_argument("--tokens", default="text/tokens.jsonl", help="sherpa_tokens.py output inside .local/voice-tune")
    args = parser.parse_args()
    model = next(f for f in ASR.glob("*.onnx"))
    asr = sherpa_onnx.OfflineRecognizer.from_sense_voice(model=str(model), tokens=str(ASR / "tokens.txt"),
                                                         language="zh", use_itn=False, num_threads=8)
    rows = [json.loads(line) for line in (WORK / args.tokens).read_text(encoding="utf-8").splitlines()]
    kept, reasons, seconds = [], {"missing": 0, "no tokens": 0, "words": 0, "pace": 0}, 0.0
    for index, row in enumerate(rows):
        path = WORK / args.audio / f"{index:05d}.wav"
        if not path.exists():
            reasons["missing"] += 1
            continue
        if not row["ids"]:
            reasons["no tokens"] += 1
            continue
        audio, rate = sf.read(str(path), dtype="float32")
        stream = asr.create_stream()
        stream.accept_waveform(rate, audio)
        asr.decode_stream(stream)
        want, heard = syllables(row["text"]), syllables(stream.result.text)
        error = edit_distance(want, heard) / max(len(want), 1)
        pace = len(want) / (len(audio) / rate)
        if error > MAX_ERROR:
            reasons["words"] += 1
            continue
        if not MIN_PACE <= pace <= MAX_PACE:
            reasons["pace"] += 1
            continue
        seconds += len(audio) / rate
        kept.append({"index": index, "text": row["text"], "ids": row["ids"], "wav": str(path.relative_to(ROOT)),
                     "error": round(error, 3), "pace": round(pace, 2)})
    with (WORK / args.kept).open("w", encoding="utf-8") as out:
        for row in kept:
            out.write(json.dumps(row, ensure_ascii=False) + "\n")
    paces = np.array([row["pace"] for row in kept])
    print(f"kept {len(kept)} of {len(rows)} lines, {seconds / 3600:.2f} h; dropped {reasons}; "
          f"pace median {np.median(paces):.1f} syllables/s")


if __name__ == "__main__":
    main()
