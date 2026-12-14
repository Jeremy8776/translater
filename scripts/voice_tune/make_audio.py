"""Stage 2, step 3a: speak every line in Jeremy's voice with CosyVoice 2 zero-shot (his pick, 14/12/2026).

  .local/venv-gpu/Scripts/python scripts/voice_tune/make_audio.py .local/voice-tune/text/lines.txt

Writes .local/voice-tune/audio24/NNNNN.wav (24 kHz, CosyVoice's rate). Resumable: a line whose file exists
is skipped, so the run can be stopped and started again. The clip and its words are encoded once and
reused for every line, the same inputs as the sample he chose.
"""
import argparse
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
CODE = ROOT / ".local" / "gpu-code" / "CosyVoice"
sys.path[:0] = [str(CODE), str(CODE / "third_party" / "Matcha-TTS")]

import torch  # noqa: E402
import torchaudio  # noqa: E402
from cosyvoice.cli.cosyvoice import CosyVoice2  # noqa: E402

CLIP = ROOT / ".local" / "voice-clips" / "jeremy-enhanced-48k.wav"
WORDS = ("I got back from the market about an hour ago, and honestly, the queue for fresh bread was so long "
         "I nearly gave up and went home.")


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("lines", type=Path)
    parser.add_argument("--model", type=Path, default=ROOT / ".local" / "candidate-models" / "cloning" / "CosyVoice2-0.5B")
    parser.add_argument("--out", type=Path, default=ROOT / ".local" / "voice-tune" / "audio24")
    args = parser.parse_args()

    lines = [line.strip() for line in args.lines.read_text(encoding="utf-8").splitlines() if line.strip()]
    args.out.mkdir(parents=True, exist_ok=True)
    tts = CosyVoice2(str(args.model), fp16=False)
    tts.add_zero_shot_spk(WORDS, str(CLIP), "jeremy")
    began, spoken, made = time.perf_counter(), 0.0, 0
    for index, text in enumerate(lines):
        path = args.out / f"{index:05d}.wav"
        if path.exists():
            continue
        parts = [part["tts_speech"] for part in tts.inference_zero_shot(text, "", "", zero_shot_spk_id="jeremy", stream=False)]
        audio = torch.cat(parts, dim=1)
        torchaudio.save(str(path), audio, tts.sample_rate)
        spoken += audio.shape[1] / tts.sample_rate
        made += 1
        if made % 100 == 0:
            spent = time.perf_counter() - began
            print(f"{index + 1}/{len(lines)}  {spoken / 3600:.2f} h of speech in {spent / 3600:.2f} h  RTF {spent / spoken:.2f}",
                  flush=True)
    print(f"done: {made} new lines, {spoken / 3600:.2f} h of speech", flush=True)


if __name__ == "__main__":
    main()
