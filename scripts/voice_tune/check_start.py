"""Stage 2, step 1: is the published PyTorch checkpoint the voice the phone ships, and do our mel features
fit the phone's vocoder? Training must not start unless both hold.

  .local/venv-gpu/Scripts/python scripts/voice_tune/check_start.py tokens.jsonl

tokens.jsonl comes from sherpa_tokens.py. For each line the shipped model-steps-3.onnx and each checkpoint
run with no noise and three steps; the mel difference should be near float rounding. Then a real recording
goes to mel and back through vocos-16khz-univ; its mel statistics should sit near the checkpoint's stored
mel_mean and mel_std, and the round trip is written for listening.
"""
import json
import sys
from pathlib import Path

import numpy as np
import onnxruntime as ort
import soundfile as sf
import torch
import torchaudio

sys.path.insert(0, str(Path(__file__).resolve().parent))
import matcha_kit as kit  # noqa: E402

OUT = kit.LOCAL / "tts-samples" / "voice-tune" / "check-start"


def onnx_mel(session, ids):
    feed = {"x": np.array([ids], dtype=np.int64), "x_length": np.array([len(ids)], dtype=np.int64),
            "noise_scale": np.array([0.0], dtype=np.float32), "length_scale": np.array([1.0], dtype=np.float32)}
    return session.run(None, feed)[0][0]


@torch.inference_mode()
def torch_mel(model, ids):
    x = torch.tensor([ids], dtype=torch.long, device="cuda")
    out = model.synthesise(x, torch.tensor([len(ids)], device="cuda"), n_timesteps=3, temperature=0.0)
    return out["mel"][0].float().cpu().numpy()


def main() -> None:
    rows = [json.loads(line) for line in Path(sys.argv[1]).read_text(encoding="utf-8").splitlines()]
    OUT.mkdir(parents=True, exist_ok=True)
    session = ort.InferenceSession(str(kit.SHIPPED / "model-steps-3.onnx"), providers=["CPUExecutionProvider"])
    vocoder = kit.Vocoder()
    for name in ("pytorch_model.bin", "pytorch_model_sherpa.bin"):
        model = kit.load_model(kit.WEIGHTS / name).eval()
        print(f"{name}: mel_mean {float(model.mel_mean):.3f} mel_std {float(model.mel_std):.3f}")
        for index, row in enumerate(rows):
            shipped, ours = onnx_mel(session, row["ids"]), torch_mel(model, row["ids"])
            frames = min(shipped.shape[-1], ours.shape[-1])
            gap = np.abs(shipped[:, :frames] - ours[:, :frames])
            print(f"  line {index}: frames onnx {shipped.shape[-1]} torch {ours.shape[-1]}, "
                  f"mel difference mean {gap.mean():.4f} max {gap.max():.4f}")
            if index == 0:
                sf.write(str(OUT / f"{name.split('.')[0]}-line0.wav"), vocoder(ours), kit.SAMPLE_RATE)
        sf.write(str(OUT / "onnx-line0.wav"), vocoder(onnx_mel(session, rows[0]["ids"])), kit.SAMPLE_RATE)

    clip, rate = sf.read(str(kit.LOCAL / "voice-clips" / "jeremy-enhanced-48k.wav"), dtype="float32", always_2d=True)
    clip = torchaudio.functional.resample(torch.from_numpy(clip.mean(1)), rate, kit.SAMPLE_RATE).numpy()
    log_mel = kit.mel(clip).numpy()
    print(f"real clip mel mean {log_mel.mean():.3f} std {log_mel.std():.3f} (checkpoint's stored values above)")
    shipped_mel = onnx_mel(session, rows[0]["ids"])
    print(f"shipped model output mel mean {shipped_mel.mean():.3f} std {shipped_mel.std():.3f}")
    again = vocoder(log_mel)
    sf.write(str(OUT / "clip-16k.wav"), clip, kit.SAMPLE_RATE)
    sf.write(str(OUT / "clip-roundtrip.wav"), again, kit.SAMPLE_RATE)
    length = min(len(clip), len(again))
    error = kit.mel(again[:length]).numpy() - kit.mel(clip[:length]).numpy()
    print(f"round trip: {len(clip)} -> {len(again)} samples, mel error mean {np.abs(error).mean():.3f}")
    print(f"listen: {OUT}")


if __name__ == "__main__":
    main()
