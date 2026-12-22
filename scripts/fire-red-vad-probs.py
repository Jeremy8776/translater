"""Speech probability per 10 ms frame from FireRedVAD, for listen-decode-bench.py's fire options.

sherpa-onnx 2.0.2, which the app and the desktop venv use, cannot load this model, so it is run directly the way
sherpa's own runtime does (fire-red-vad-model.cc, k2-fsa/sherpa-onnx#4476): 16-bit scale samples, 80-bin Kaldi fbank
over 25 ms every 10 ms without dither, the model's own mean and deviation, one frame at a time with its cache kept.

Usage (from the app folder; this venv has onnxruntime and torchaudio, the bench's does not):
  .local/venv-tts/Scripts/python.exe scripts/listen-decode-bench.py WAV ... --save-detection .local/detection
  .local/venv-gpu/Scripts/python.exe scripts/fire-red-vad-probs.py .local/detection
  .local/venv-tts/Scripts/python.exe scripts/listen-decode-bench.py WAV ... --options base,fire-gtcrn,fire-raw --detection .local/detection
"""
import sys
import time
from pathlib import Path

import numpy as np
import onnxruntime
import torch
import torchaudio.compliance.kaldi as kaldi

MODEL = Path(__file__).resolve().parents[1] / ".local" / "candidate-models" / "fire-red-vad" / "fire_red_vad.onnx"


def main() -> None:
    options = onnxruntime.SessionOptions()
    options.intra_op_num_threads = options.inter_op_num_threads = 1
    session = onnxruntime.InferenceSession(str(MODEL), options, providers=["CPUExecutionProvider"])
    meta = session.get_modelmeta().custom_metadata_map
    mean, deviation = (np.array([float(x) for x in meta[key].split(",")], np.float32) for key in ("neg_mean", "inv_stddev"))

    def probabilities(samples: np.ndarray) -> np.ndarray:
        features = kaldi.fbank(torch.from_numpy(samples * 32768.0)[None], sample_frequency=16000, num_mel_bins=80,
                               frame_length=25, frame_shift=10, dither=0.0, snip_edges=True, energy_floor=0.0).numpy()
        cache, out = np.zeros((8, 1, 128, 19), np.float32), []
        for frame in (features + mean) * deviation:
            value, cache = session.run(["probs", "caches_out"], {"feat": frame.reshape(1, 1, 80).astype(np.float32), "caches_in": cache})
            out.append(value.item())
        return np.array(out, np.float32)

    for path in sorted(Path(sys.argv[1]).glob("*.audio.npz")):
        audio, began = np.load(path), time.perf_counter()
        found = {name: probabilities(audio[name]) for name in ("gtcrn", "raw")}
        spent = time.perf_counter() - began
        np.savez(path.with_name(path.name.replace(".audio.", ".probs.")), **found)
        print(f"{path.name}\tspeech frames {100 * np.mean(found['gtcrn'] > 0.5):.0f}% denoised, {100 * np.mean(found['raw'] > 0.5):.0f}% raw"
              f"\t{1000 * spent / 2 / (len(audio['raw']) / 16000):.1f} ms per second of audio")


if __name__ == "__main__":
    main()
