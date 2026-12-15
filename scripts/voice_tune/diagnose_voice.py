"""Render a fine-tuned voice in torch under one changed setting at a time, to find where syllables get lost.

  .local/venv-gpu/Scripts/python scripts/voice_tune/diagnose_voice.py .local/voice-tune/exp-w4/step-01000.pt \
      .local/voice-tune/text/seen-test.txt .local/voice-tune/diagnose --renders 3 --vocoder .local/voice-tune/vocoder/step-05000.pt \
      --case audio --case vocoder --case pred:3:0.2 --case mas:3:0.2

Lines must be training lines (kept-v3-pieces.jsonl): the case needs their audio. Each line is rendered the way
sherpa-onnx speaks it, piece by piece with the piece's own token IDs, and the pieces joined with 150 ms of
silence. Cases, each written to OUT/CASE/NN-R.wav (CASE with ':' as '_'):
- audio: the training audio itself (the ceiling).
- vocoder: training audio -> mel24 -> the 24 kHz vocoder (a vocoder round trip, no Matcha).
- pred:STEPS:TEMP: Matcha as shipped (predicted durations), STEPS Euler steps, noise temperature TEMP.
  The phone runs pred:3:0.2 (export noise factor 0.2 times sherpa's default 1.0).
- mas:STEPS:TEMP: the same decoder, but token durations from monotonic alignment of the training audio
  (as in training), so the duration predictor is taken out.
- mas-enc: the encoder's own output (mu) on MAS durations, no decoder: shows what the text encoder knows.
Then score with measure_voice.py --wavs OUT/CASE --lines LINES --renders R.
"""
import argparse
import json
import math
import sys
from pathlib import Path

import numpy as np
import soundfile as sf
import torch
import torchaudio

sys.path.insert(0, str(Path(__file__).resolve().parent))
import features24  # noqa: E402
import matcha_kit as kit  # noqa: E402

GAP = np.zeros(int(0.15 * features24.RATE), dtype=np.float32)


def training_pieces(texts: list[str], kept: Path) -> list[list[dict]]:
    rows = [json.loads(line) for line in kept.read_text(encoding="utf-8").splitlines()]
    out = []
    for text in texts:
        found = sorted((r for r in rows if r["text"] == text), key=lambda r: r.get("piece", 0))
        if not found:
            raise SystemExit(f"not a training line: {text}")
        out.append(found)
    return out


def load_audio(path: str) -> np.ndarray:
    audio, rate = sf.read(str(kit.ROOT / path), dtype="float32", always_2d=True)
    audio = torch.from_numpy(audio.mean(1))
    if rate != features24.RATE:
        audio = torchaudio.functional.resample(audio, rate, features24.RATE)
    return audio.numpy()


@torch.inference_mode()
def mas_durations(model, x: torch.Tensor, mel: torch.Tensor):
    """Encoder output and its monotonic alignment to the training mel, exactly as MatchaTTS.forward does it."""
    from model import sequence_mask

    x_lengths = torch.tensor([x.shape[1]], device=x.device)
    mu_x, logw, x_mask = model.encoder(x, x_lengths, None)
    y = ((mel - model.mel_mean) / model.mel_std)[None]
    y_mask = sequence_mask(torch.tensor([y.shape[-1]], device=x.device), y.shape[-1]).unsqueeze(1).to(x_mask)
    attn_mask = x_mask.unsqueeze(-1) * y_mask.unsqueeze(2)
    const = -0.5 * math.log(2 * math.pi) * model.n_feats
    factor = -0.5 * torch.ones_like(mu_x)
    log_prior = (torch.matmul(factor.transpose(1, 2), y ** 2) - torch.matmul(2.0 * (factor * mu_x).transpose(1, 2), y)
                 + torch.sum(factor * mu_x ** 2, 1).unsqueeze(-1) + const)
    attn = kit.maximum_path(log_prior, attn_mask.squeeze(1))  # (1, tokens, frames)
    return mu_x, logw, attn


@torch.inference_mode()
def decode_on(model, mu_x, attn, steps: int, temperature: float) -> torch.Tensor:
    """Decoder on a given alignment (synthesise() after its duration step)."""
    from model import fix_len_compatibility, sequence_mask

    frames = attn.shape[-1]
    padded = fix_len_compatibility(frames)
    attn = torch.nn.functional.pad(attn, (0, padded - frames))
    mu_y = torch.matmul(attn.transpose(1, 2), mu_x.transpose(1, 2)).transpose(1, 2)
    y_mask = sequence_mask(torch.tensor([frames], device=mu_x.device), padded).unsqueeze(1).to(mu_x.dtype)
    out = model.decoder(mu_y, y_mask, steps, temperature, None)[:, :, :frames]
    return out * model.mel_std + model.mel_mean


@torch.inference_mode()
def render_piece(case: str, model, vocoder, piece: dict, device: str) -> np.ndarray:
    if case == "audio":
        return load_audio(piece["wav"])
    mel = features24.mel24(load_audio(piece["wav"])).to(device)
    if case == "vocoder":
        return vocoder(mel.cpu())
    x = torch.tensor([piece["ids"]], device=device)
    if case.startswith("pred"):
        _, steps, temp = case.split(":")
        out = model.synthesise(x, torch.tensor([x.shape[1]], device=device), n_timesteps=int(steps),
                               temperature=float(temp))
        return vocoder(out["mel"][0].cpu())
    mu_x, _, attn = mas_durations(model, x, mel)
    if case == "mas-enc":
        mu_y = torch.matmul(attn.transpose(1, 2), mu_x.transpose(1, 2)).transpose(1, 2)
        return vocoder((mu_y * model.mel_std + model.mel_mean)[0].cpu())
    _, steps, temp = case.split(":")
    return vocoder(decode_on(model, mu_x, attn, int(steps), float(temp))[0].cpu())


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("checkpoint", type=Path)
    parser.add_argument("lines", type=Path)
    parser.add_argument("out", type=Path)
    parser.add_argument("--case", action="append", required=True)
    parser.add_argument("--renders", type=int, default=3)
    parser.add_argument("--vocoder", type=Path, default=None, help="24 kHz: train_vocoder.py checkpoint (the shipped one)")
    parser.add_argument("--kept", type=Path, default=kit.LOCAL / "voice-tune" / "kept-v3-pieces.jsonl")
    args = parser.parse_args()
    device = "cuda" if torch.cuda.is_available() else "cpu"
    texts = [t.strip() for t in args.lines.read_text(encoding="utf-8").splitlines() if t.strip()]
    pieces = training_pieces(texts, args.kept)
    model = kit.load_model(args.checkpoint, device).eval()
    # An 80-band (16 kHz) checkpoint renders through the phone's old 16 kHz vocoder; pred cases only.
    wide = model.n_feats == features24.N_MELS
    vocoder = features24.Vocos24(args.vocoder, device) if wide else kit.Vocoder()
    rate = features24.RATE if wide else kit.SAMPLE_RATE
    for case in args.case:
        folder = args.out / case.replace(":", "_")
        folder.mkdir(parents=True, exist_ok=True)
        torch.manual_seed(15122026)
        draws = 1 if case in ("audio", "vocoder", "mas-enc") else args.renders  # these have no noise
        for number, line in enumerate(pieces):
            for draw in range(args.renders):
                if draw < draws:
                    parts = []
                    for piece in line:
                        parts += [render_piece(case, model, vocoder, piece, device), GAP[: int(0.15 * rate)]]
                    audio = np.concatenate(parts[:-1])
                sf.write(str(folder / f"{number:02d}-{draw}.wav"), audio, rate)
        print(f"{case}: {len(pieces)} lines -> {folder}", flush=True)


if __name__ == "__main__":
    main()
