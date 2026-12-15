"""Stage 2, step 4: fine-tune the shipped Matcha zh-en voice on the kept lines in Jeremy's voice.

  .local/venv-gpu/Scripts/python scripts/voice_tune/train.py --steps 4000 --save-every 500 \
      --kept kept-v2.jsonl --name v2

Starts from pytorch_model_sherpa.bin, the checkpoint check_start.py proved identical to the phone's
model-steps-3.onnx. Same loss as icefall's recipe (duration + prior + flow matching), same optimiser
(Adam, lr 1e-4), but token IDs come from sherpa itself (no blanks, as the phone feeds them) and mels are
the vocoder's own features (matcha_kit.mel). The checkpoint's mel_mean and mel_std are kept, so the
denormalisation baked into the exported model does not move.

--rate 24000 trains for the tuned 24 kHz Vocos instead (features24.py): 100 bands, the model widened from
the shipped one, mel_mean and mel_std recomputed from the training mels, samples through --vocoder.

Every --save-every steps: a checkpoint in .local/voice-tune/exp, held-out loss, and the bench lines
rendered through the phone's vocoder into .local/tts-samples/voice-tune/step-NNNNN, to choose by ear.
Resumable with --resume (the newest checkpoint). --init continues from another run's checkpoint instead
of the shipped one, keeping its statistics (split_pieces.py, 15/12/2026).
"""
import argparse
import json
import random
import sys
import time
from pathlib import Path

import numpy as np
import soundfile as sf
import torch
import torchaudio

sys.path.insert(0, str(Path(__file__).resolve().parent))
import features24  # noqa: E402
import matcha_kit as kit  # noqa: E402

WORK = kit.LOCAL / "voice-tune"
SAMPLES = kit.LOCAL / "tts-samples" / "voice-tune"


def features(rows: list[dict], cache_path: Path, rate: int = kit.SAMPLE_RATE) -> list[dict]:
    """Mel for every kept clip at the given rate, cached (keyed by clip path) so restarts are quick."""
    to_mel = features24.mel24 if rate == features24.RATE else kit.mel
    cache = torch.load(str(cache_path)) if cache_path.exists() else {}
    for row in rows:
        if row["wav"] not in cache:
            audio, sr = sf.read(str(kit.ROOT / row["wav"]), dtype="float32", always_2d=True)
            audio = torch.from_numpy(audio.mean(1))
            if sr != rate:
                audio = torchaudio.functional.resample(audio, sr, rate)
            cache[row["wav"]] = to_mel(audio.numpy()).half()
    torch.save(cache, str(cache_path))
    return [dict(row, mel=cache[row["wav"]]) for row in rows]


def batches(items: list[dict], max_frames: int, rng: random.Random):
    """Length-sorted buckets of up to max_frames mel frames each, shuffled."""
    order = sorted(items, key=lambda r: r["mel"].shape[1])
    groups, current, frames = [], [], 0
    for row in order:
        length = row["mel"].shape[1]
        if current and (len(current) + 1) * max(frames, length) > max_frames:
            groups.append(current)
            current, frames = [], 0
        current.append(row)
        frames = max(frames, length)
    if current:
        groups.append(current)
    rng.shuffle(groups)
    return groups


def collate(group: list[dict], model, device: str) -> dict:
    from model import fix_len_compatibility  # icefall's, on the path once the model is built

    x_lengths = torch.tensor([len(r["ids"]) for r in group])
    y_lengths = torch.tensor([r["mel"].shape[1] for r in group])
    x = torch.zeros(len(group), int(x_lengths.max()), dtype=torch.long)
    y = torch.zeros(len(group), model.n_feats, fix_len_compatibility(int(y_lengths.max())))
    for i, r in enumerate(group):
        x[i, : len(r["ids"])] = torch.tensor(r["ids"])
        y[i, :, : r["mel"].shape[1]] = (r["mel"].float() - model.mel_mean.cpu()) / model.mel_std.cpu()
    return {"x": x.to(device), "x_lengths": x_lengths.to(device), "y": y.to(device),
            "y_lengths": y_lengths.to(device), "spks": None, "durations": None}


@torch.no_grad()
def held_out_loss(model, held: list[dict], device: str) -> float:
    model.eval()
    torch.manual_seed(0)
    total, count = 0.0, 0
    for group in batches(held, 6000, random.Random(0)):
        losses = model.get_losses(collate(group, model, device))
        total += sum(v.item() for v in losses.values()) * len(group)
        count += len(group)
    model.train()
    return total / max(count, 1)


@torch.no_grad()
def render(model, tests: list[dict], vocoder, folder: Path, device: str, rate: int = kit.SAMPLE_RATE) -> None:
    model.eval()
    folder.mkdir(parents=True, exist_ok=True)
    torch.manual_seed(0)
    for test in tests:
        x = torch.tensor([test["ids"]], device=device)
        out = model.synthesise(x, torch.tensor([x.shape[1]], device=device), n_timesteps=3, temperature=0.667)
        sf.write(str(folder / f"{test['label']}.wav"), vocoder(out["mel"][0].cpu().numpy()), rate)
    # synthesise() runs under inference_mode; a test line longer than any line seen so far rebuilds the
    # rotary cos/sin cache as inference tensors, which training cannot backprop through (run w6, 15/12/2026).
    for module in model.modules():
        if hasattr(module, "cos_cached"):
            module.cos_cached = module.sin_cached = None
    model.train()


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--steps", type=int, default=6000)
    parser.add_argument("--save-every", type=int, default=1000)
    parser.add_argument("--max-frames", type=int, default=0,
                        help="Mel frames per batch; default 24000 at 16 kHz (62.5 a second), 36000 at 24 kHz")
    parser.add_argument("--rate", type=int, default=kit.SAMPLE_RATE, choices=[kit.SAMPLE_RATE, features24.RATE])
    parser.add_argument("--vocoder", default="", help="24 kHz only: train_vocoder.py checkpoint for samples")
    parser.add_argument("--lr", type=float, default=1e-4)
    parser.add_argument("--resume", action="store_true")
    parser.add_argument("--init", default="", help="Start from this checkpoint (its width, mel_mean and mel_std)")
    parser.add_argument("--kept", default="kept.jsonl", help="Kept lines inside .local/voice-tune")
    parser.add_argument("--name", default="", help="Run name: checkpoints in exp-NAME, samples in NAME-step-N")
    args = parser.parse_args()
    wide = args.rate == features24.RATE
    args.max_frames = args.max_frames or (36000 if wide else 24000)
    exp = WORK / (f"exp-{args.name}" if args.name else "exp")
    prefix = f"{args.name}-" if args.name else ""

    device = "cuda"
    rng = random.Random(14122026)
    rows = [json.loads(line) for line in (WORK / args.kept).read_text(encoding="utf-8").splitlines()]
    items = features(rows, WORK / f"features{prefix and '-' + args.name}{'-24k' if wide else ''}.pt", args.rate)
    rng.shuffle(items)
    keep_back = min(60, len(items) // 20)
    held, train = items[:keep_back], items[keep_back:]
    if not train:
        raise SystemExit("no training lines: run filter_audio.py first")
    tests = [json.loads(line) for line in (WORK / "text" / "test-tokens.jsonl").read_text(encoding="utf-8").splitlines()]
    hours = sum(r["mel"].shape[1] for r in train) * kit.HOP / args.rate / 3600
    print(f"{len(train)} training lines ({hours:.2f} h), {len(held)} held out", flush=True)

    exp.mkdir(parents=True, exist_ok=True)
    start = 0
    saved = sorted(exp.glob("step-*.pt"))
    if args.init and not (args.resume and saved):
        model = kit.load_model(Path(args.init), device)
        state = None
    elif args.resume and saved:
        model = kit.load_model(saved[-1], device)
        state = torch.load(str(saved[-1]), map_location="cpu", weights_only=False)
        start = state["step"]
    else:
        model = kit.load_model(kit.WEIGHTS / "pytorch_model_sherpa.bin", device,
                               n_feats=features24.N_MELS if wide else None)
        state = None
        if wide:  # the shipped statistics are for 16 kHz features
            frames = torch.cat([r["mel"].float().flatten() for r in train])
            model.mel_mean.fill_(frames.mean().item())
            model.mel_std.fill_(frames.std().item())
            print(f"mel_mean {model.mel_mean.item():.4f}  mel_std {model.mel_std.item():.4f}", flush=True)
    model.train()
    optimiser = torch.optim.Adam(model.parameters(), lr=args.lr, weight_decay=0.0)
    if state and "optimiser" in state:
        optimiser.load_state_dict(state["optimiser"])
    vocoder = features24.Vocos24(Path(args.vocoder) if args.vocoder else None) if wide else kit.Vocoder()
    if start == 0:
        print(f"step 0: held-out loss {held_out_loss(model, held, device):.4f}", flush=True)
        render(model, tests, vocoder, SAMPLES / f"{prefix}step-00000", device, args.rate)

    step, began = start, time.perf_counter()
    while step < args.steps:
        for group in batches(train, args.max_frames, rng):
            losses = model.get_losses(collate(group, model, device))
            loss = sum(losses.values())
            optimiser.zero_grad(set_to_none=True)
            loss.backward()
            torch.nn.utils.clip_grad_norm_(model.parameters(), 5.0)
            optimiser.step()
            step += 1
            if step % 100 == 0:
                parts = "  ".join(f"{k} {v.item():.3f}" for k, v in losses.items())
                print(f"step {step}  loss {loss.item():.3f}  {parts}  {(time.perf_counter() - began) / (step - start):.2f} s/step",
                      flush=True)
            if step % args.save_every == 0 or step == args.steps:
                path = exp / f"step-{step:05d}.pt"
                torch.save({"model": model.state_dict(), "optimiser": optimiser.state_dict(), "step": step}, str(path))
                print(f"step {step}: held-out loss {held_out_loss(model, held, device):.4f}, saved {path.name}", flush=True)
                render(model, tests, vocoder, SAMPLES / f"{prefix}step-{step:05d}", device, args.rate)
            if step >= args.steps:
                break
    print("done", flush=True)


if __name__ == "__main__":
    main()
