"""Token IDs for Chinese lines exactly as the phone makes them, read from sherpa-onnx's own debug log.

The fine-tuned voice must learn from the same IDs the phone will feed it, so this asks sherpa-onnx 2.0.2
(the phone's version, .local/venv-tts) rather than re-implementing its lexicon lookup, sentence split and
punctuation rules. Each line may come out as several chunks (sherpa splits at punctuation); the chunks are
joined, and the count is kept so lines the phone would split can be told apart.

  .local/venv-tts/Scripts/python scripts/voice_tune/sherpa_tokens.py lines.txt tokens.jsonl
Input: one line of text per row. Output: one JSON object per row: {"text", "ids", "chunks", "pieces"} (pieces: the IDs of each chunk).
"""
import json
import os
import re
import subprocess
import sys
import tempfile
from pathlib import Path

import sherpa_onnx

ROOT = Path(__file__).resolve().parents[2]
MODEL = ROOT / ".local" / "candidate-models" / "tts" / "matcha-icefall-zh-en"
VOCODER = ROOT / ".local" / "candidate-models" / "tts" / "vocos-16khz-univ.onnx"
FINAL = re.compile(r"Sentence \d+ final IDs \(\d+\): \[([0-9, ]*)\]")
MARK = "@@line@@"


def build() -> sherpa_onnx.OfflineTts:
    rules = ",".join(str(MODEL / name) for name in ("date-zh.fst", "number-zh.fst", "phone-zh.fst"))
    config = sherpa_onnx.OfflineTtsModelConfig(matcha=sherpa_onnx.OfflineTtsMatchaModelConfig(
        acoustic_model=str(MODEL / "model-steps-3.onnx"), vocoder=str(VOCODER), tokens=str(MODEL / "tokens.txt"),
        lexicon=str(MODEL / "lexicon.txt")), num_threads=4, debug=True)
    return sherpa_onnx.OfflineTts(sherpa_onnx.OfflineTtsConfig(model=config, rule_fsts=rules))


def main() -> None:
    source, target = Path(sys.argv[1]), Path(sys.argv[2])
    lines = [line.strip() for line in source.read_text(encoding="utf-8").splitlines() if line.strip()]
    if len(sys.argv) > 3 and sys.argv[3] == "--child":
        # Child: sherpa's C++ log goes to this process's stderr, which the parent sent to a file. Redirecting
        # fd 2 inside one process does not reach the sherpa DLL's own C runtime on Windows.
        tts = build()
        for text in lines:
            sys.stderr.write(f"\n{MARK}\n")
            sys.stderr.flush()
            tts.generate(text, sid=0, speed=1.0)
        return
    descriptor, name = tempfile.mkstemp(suffix=".log")
    os.close(descriptor)
    log = Path(name)
    with log.open("wb") as handle:
        subprocess.run([sys.executable, __file__, str(source), str(target), "--child"], stderr=handle, check=True)
    text_log = log.read_text(encoding="utf-8", errors="replace")
    log.unlink()
    blocks = text_log.split(MARK)[1:]
    if len(blocks) != len(lines):
        raise SystemExit(f"log has {len(blocks)} blocks for {len(lines)} lines")
    with target.open("w", encoding="utf-8") as out:
        for text, block in zip(lines, blocks):
            chunks = [[int(v) for v in found.split(",") if v.strip()] for found in FINAL.findall(block)]
            ids = [value for chunk in chunks for value in chunk]
            out.write(json.dumps({"text": text, "ids": ids, "chunks": len(chunks), "pieces": chunks}, ensure_ascii=False) + "\n")
    print(f"{len(lines)} lines -> {target}")


if __name__ == "__main__":
    main()
