"""Fine-tune the 24 kHz Vocos vocoder (charactr/vocos-mel-24khz) on Jeremy's training audio.

  .local/venv-gpu/Scripts/python scripts/voice_tune/train_vocoder.py --kept kept-v3.jsonl --steps 20000

Why: every off-the-shelf vocoder (16 kHz univ, 22 kHz Vocos, HiFi-GAN, 24 kHz Vocos) lost some of his voice
against the training audio, 14/12/2026. A vocoder adapted to one speaker rebuilds that speaker much closer.

Same losses as the Vocos recipe (vocos.experiment.VocosExp): multi-period and multi-resolution
discriminators, feature matching, mel L1 x 45. The released checkpoint has no discriminators, so they
start fresh: the first --disc-warmup steps train only them (generator frozen) so their first gradients
are not noise. Plain loop, no Lightning. --init continues from a saved generator (there is no full resume).

Every --save-every steps: generator weights in .local/voice-tune/vocoder/step-NNNNN.pt, held-out mel L1,
and round trips of the held-out clips in .local/tts-samples/voice-tune/vocoder/step-NNNNN/.
Invariant: features are the vocoder's own (MelSpectrogramFeatures: 24 kHz, n_fft 1024, hop 256, 100 bands,
centred, log floor 1e-7); the acoustic model must be trained on exactly these to use the result.
"""
import argparse
import json
import random
from pathlib import Path

import numpy as np
import soundfile as sf
import torch
import torchaudio
from vocos import Vocos
from vocos.discriminators import MultiPeriodDiscriminator, MultiResolutionDiscriminator
from vocos.loss import DiscriminatorLoss, FeatureMatchingLoss, GeneratorLoss, MelSpecReconstructionLoss

ROOT = Path(__file__).resolve().parents[2]
WORK = ROOT / ".local" / "voice-tune"
BASE = ROOT / ".local" / "candidate-models" / "vocoder" / "vocos-mel-24khz"
SAMPLES = ROOT / ".local" / "tts-samples" / "voice-tune" / "vocoder"
RATE = 24000


def load_audio(rows: list[dict]) -> list[torch.Tensor]:
    clips = []
    for row in rows:
        audio, rate = sf.read(str(ROOT / row["wav"]), dtype="float32", always_2d=True)
        audio = torch.from_numpy(audio.mean(1))
        clips.append(torchaudio.functional.resample(audio, rate, RATE) if rate != RATE else audio)
    return clips


def batch(clips: list[torch.Tensor], size: int, seconds: float, rng: random.Random) -> torch.Tensor:
    n = int(seconds * RATE) // 256 * 256  # whole frames, so the output is the same length
    out = torch.zeros(size, n)
    for i in range(size):
        clip = clips[rng.randrange(len(clips))]
        if len(clip) > n:
            start = rng.randrange(len(clip) - n)
            out[i] = clip[start:start + n]
        else:
            out[i, : len(clip)] = clip
        out[i] *= 10 ** (rng.uniform(-6, 1) / 20)  # level variety, as the recipe's gain augmentation
    return out.clamp(-1, 1)


def load_vocos(checkpoint: Path | None = None) -> Vocos:
    model = Vocos.from_hparams(str(BASE / "config.yaml"))
    model.load_state_dict(torch.load(str(checkpoint or BASE / "pytorch_model.bin"), map_location="cpu"))
    return model


def synth(model: Vocos, x: torch.Tensor) -> torch.Tensor:
    """Vocos.forward runs under inference_mode, which blocks training; call its parts instead."""
    return model.head(model.backbone(model.feature_extractor(x)))


@torch.no_grad()
def evaluate(model: Vocos, held: list[torch.Tensor], mel_loss, folder: Path | None, device: str) -> float:
    model.eval()
    total = 0.0
    for i, clip in enumerate(held):
        x = clip[None].to(device)
        y = synth(model, x)[..., : x.shape[-1]]
        total += mel_loss(y, x[..., : y.shape[-1]]).item()
        if folder is not None and i < 4:
            folder.mkdir(parents=True, exist_ok=True)
            sf.write(str(folder / f"held-{i}.wav"), y[0].cpu().numpy(), RATE)
    model.train()
    return total / len(held)


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--kept", default="kept-v3.jsonl")
    parser.add_argument("--steps", type=int, default=20000)
    parser.add_argument("--save-every", type=int, default=2500)
    parser.add_argument("--disc-warmup", type=int, default=1000)
    parser.add_argument("--batch", type=int, default=16)
    parser.add_argument("--seconds", type=float, default=1.0)
    parser.add_argument("--lr-gen", type=float, default=5e-5)
    parser.add_argument("--lr-disc", type=float, default=2e-4)
    parser.add_argument("--init", default="", help="Start from an earlier step-NNNNN.pt (generator only; the "
                        "discriminators restart, so the warm-up runs again). Step numbers continue from it.")
    args = parser.parse_args()

    device = "cuda"
    rng = random.Random(14122026)
    rows = [json.loads(line) for line in (WORK / args.kept).read_text(encoding="utf-8").splitlines()]
    rng.shuffle(rows)
    held_rows, train_rows = rows[:30], rows[30:]
    held, train = load_audio(held_rows), load_audio(train_rows)
    (WORK / "vocoder").mkdir(exist_ok=True)
    (WORK / "vocoder" / "held.jsonl").write_text("\n".join(json.dumps(r, ensure_ascii=False) for r in held_rows), encoding="utf-8")
    print(f"{len(train)} training clips, {len(held)} held out", flush=True)

    init = Path(args.init) if args.init else None
    first = int(init.stem.split("-")[1]) if init else 0
    gen = load_vocos(init).to(device).train()
    mpd, mrd = MultiPeriodDiscriminator().to(device), MultiResolutionDiscriminator().to(device)
    opt_g = torch.optim.AdamW(gen.parameters(), lr=args.lr_gen, betas=(0.8, 0.9))
    opt_d = torch.optim.AdamW(list(mpd.parameters()) + list(mrd.parameters()), lr=args.lr_disc, betas=(0.8, 0.9))
    d_loss, g_loss, fm_loss = DiscriminatorLoss(), GeneratorLoss(), FeatureMatchingLoss()
    mel_loss = MelSpecReconstructionLoss(sample_rate=RATE).to(device)

    print(f"step {first}: held-out mel L1 {evaluate(gen, held, mel_loss, None, device):.4f}", flush=True)
    for step in range(first + 1, args.steps + 1):
        x = batch(train, args.batch, args.seconds, rng).to(device)
        y = synth(gen, x)[..., : x.shape[-1]]

        rs_p, gs_p, _, _ = mpd(y=x, y_hat=y.detach())
        rs_r, gs_r, _, _ = mrd(y=x, y_hat=y.detach())
        lp, lp_r, _ = d_loss(rs_p, gs_p)
        lr_, lr_r, _ = d_loss(rs_r, gs_r)
        loss_d = lp / len(lp_r) + lr_ / len(lr_r)
        opt_d.zero_grad(set_to_none=True)
        loss_d.backward()
        opt_d.step()

        if step > first + args.disc_warmup:
            _, gs_p, fr_p, fg_p = mpd(y=x, y_hat=y)
            _, gs_r, fr_r, fg_r = mrd(y=x, y_hat=y)
            gp, gp_l = g_loss(gs_p)
            gr, gr_l = g_loss(gs_r)
            mel = mel_loss(y, x)
            loss_g = (gp / len(gp_l) + gr / len(gr_l) + fm_loss(fr_p, fg_p) / len(fr_p)
                      + fm_loss(fr_r, fg_r) / len(fr_r) + 45 * mel)
            opt_g.zero_grad(set_to_none=True)
            loss_g.backward()
            torch.nn.utils.clip_grad_norm_(gen.parameters(), 1000.0)
            opt_g.step()
            if step % 250 == 0:
                print(f"step {step}  disc {loss_d.item():.3f}  gen {loss_g.item():.3f}  mel {mel.item():.4f}", flush=True)
        elif step % 250 == 0:
            print(f"step {step}  disc warm-up {loss_d.item():.3f}", flush=True)

        if step % args.save_every == 0 or step == args.steps:
            name = f"step-{step:05d}"
            torch.save(gen.state_dict(), str(WORK / "vocoder" / f"{name}.pt"))
            print(f"{name}: held-out mel L1 {evaluate(gen, held, mel_loss, SAMPLES / name, device):.4f}", flush=True)
    print("done", flush=True)


if __name__ == "__main__":
    main()
