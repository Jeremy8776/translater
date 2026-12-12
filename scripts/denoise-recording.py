"""Write a GTCRN-denoised copy of a recording, for benches that detect speech the way the phone does.

Usage (from the app folder):
  python scripts/denoise-recording.py IN.wav OUT.wav [--channel processed|raw]

The phone runs Silero on a denoised copy while the recogniser always decodes the original
(docs/FLUID_INTERPRETATION.md): denoising lifted detected speech from 35% to 84% on muffled room audio,
but SenseVoice reads denoised speech worse. A bench without this copy therefore cuts utterances at
different places than the phone does, which is not a fair comparison of anything else.
"""
import argparse
from pathlib import Path

import numpy as np
import sherpa_onnx
import soundfile as sf

ROOT = Path(__file__).resolve().parents[1]
MODEL = ROOT / "native" / "models" / "gtcrn_simple.onnx"
RATE = 16000


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("wav", type=Path)
    parser.add_argument("out", type=Path)
    parser.add_argument("--channel", choices=["processed", "raw"], default="processed")
    parser.add_argument("--model", type=Path, default=MODEL)
    parser.add_argument("--chunk", type=int, default=0,
                        help="denoise in chunks of this many samples, as the phone does per capture frame (1600 = 100 ms); 0 denoises the whole file at once")
    args = parser.parse_args()

    audio, rate = sf.read(str(args.wav), dtype="float32", always_2d=True)
    if rate != RATE:
        raise SystemExit(f"{args.wav} is {rate} Hz; the bench and the phone both run at {RATE} Hz")
    samples = audio[:, 1 if args.channel == "processed" and audio.shape[1] > 1 else 0]

    config = sherpa_onnx.OfflineSpeechDenoiserConfig(
        model=sherpa_onnx.OfflineSpeechDenoiserModelConfig(
            gtcrn=sherpa_onnx.OfflineSpeechDenoiserGtcrnModelConfig(model=str(args.model)),
            num_threads=2,
        )
    )
    if args.chunk > 0:
        # The phone denoises each capture frame as it arrives and keeps the denoiser's state between frames,
        # so a whole-file pass is not what its detector hears.
        streaming = sherpa_onnx.OnlineSpeechDenoiser(sherpa_onnx.OnlineSpeechDenoiserConfig(model=config.model))
        pieces = []
        for at in range(0, len(samples), args.chunk):
            pieces.append(np.asarray(streaming.run(samples[at:at + args.chunk], RATE).samples, dtype="float32"))
        pieces.append(np.asarray(streaming.flush().samples, dtype="float32"))
        cleaned = np.concatenate([piece for piece in pieces if piece.size])[:len(samples)]
        cleaned = np.pad(cleaned, (0, max(0, len(samples) - len(cleaned))))
    else:
        cleaned = np.asarray(sherpa_onnx.OfflineSpeechDenoiser(config)(samples, RATE).samples, dtype="float32")
    sf.write(str(args.out), cleaned, RATE)
    print(f"{args.out}  {len(cleaned) / RATE:.1f} s denoised from {args.channel} channel"
          + (f", {args.chunk}-sample chunks" if args.chunk else ", whole file"))


if __name__ == "__main__":
    main()
