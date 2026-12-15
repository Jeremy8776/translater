"""Cut each training line into the pieces sherpa-onnx speaks it in, so the voice learns the phone's joins.

  .local/venv-tts/Scripts/python scripts/voice_tune/sherpa_tokens.py lines.txt pieces.jsonl   (texts of KEPT)
  .local/venv-gpu/Scripts/python scripts/voice_tune/split_pieces.py kept-v3.jsonl pieces.jsonl \
      .local/voice-tune/exp-w3/step-02500.pt kept-v3-pieces.jsonl

Why (15/12/2026): sherpa-onnx 2.0.2 splits a line at some punctuation and synthesises each piece on its own,
but the voice was trained on whole lines. At a cut it gave a comma about 80 ms of pause with the fade
clipped, against about 400 ms inside a whole line, and the next piece started with a little noise; Jeremy
heard it as a lag glitch. Training on the pieces themselves matches what the phone feeds the model.

Where to cut: Monotonic Alignment Search with the given checkpoint (the same search training uses) gives
each token its frames; a piece ends after its last token (the punctuation, which holds the pause). Each
piece keeps at most TAIL of that pause and starts with LEAD of silence, like a whole line (studio_chain.py
trims to 120 ms). Lines sherpa keeps whole are copied unchanged. Output in KEPT's folder, audio beside it.
"""
import json
import math
import sys
from pathlib import Path

import numpy as np
import soundfile as sf
import torch

sys.path.insert(0, str(Path(__file__).resolve().parent))
import features24  # noqa: E402
import matcha_kit as kit  # noqa: E402

WORK = kit.LOCAL / "voice-tune"
LEAD, TAIL, FADE = 0.12, 0.30, 0.01  # seconds


@torch.no_grad()
def durations(model, ids: list[int], mel: torch.Tensor, device: str) -> np.ndarray:
    """Frames per token by MAS, as in MatchaTTS.forward."""
    x = torch.tensor([ids], device=device)
    x_lengths = torch.tensor([len(ids)], device=device)
    y = ((mel.float() - model.mel_mean.cpu()) / model.mel_std.cpu())[None].to(device)
    mu_x, _, x_mask = model.encoder(x, x_lengths, None)
    y_mask = torch.ones(1, 1, y.shape[-1], device=device)
    factor = -0.5 * torch.ones_like(mu_x)
    log_prior = (torch.matmul(factor.transpose(1, 2), y ** 2) - torch.matmul(2.0 * (factor * mu_x).transpose(1, 2), y)
                 + torch.sum(factor * mu_x ** 2, 1).unsqueeze(-1) - 0.5 * math.log(2 * math.pi) * model.n_feats)
    attn = kit.maximum_path(log_prior, (x_mask.unsqueeze(-1) * y_mask.unsqueeze(2)).squeeze(1))
    return attn[0].sum(-1).cpu().numpy().astype(int)


def spans(frames, sizes: list[int], rate: int, total: int) -> list[tuple[int, int]]:
    """Sample ranges of each piece. frames: MAS frames per token; sizes: tokens per piece. A piece runs from
    its first token to the end of its last (the punctuation's pause), with at most TAIL of that pause; the
    last piece runs to the end of the audio."""
    hop = rate * 256 // features24.RATE  # 256 samples a frame at 24 kHz
    ends = np.cumsum(frames) * hop
    out, first = [], 0
    for number, size in enumerate(sizes):
        last = first + size - 1
        begin = int(ends[first - 1]) if first > 0 else 0
        if number == len(sizes) - 1:
            end = total
        else:
            speech_end = int(ends[last - 1]) if last > 0 else 0
            end = min(int(ends[last]), speech_end + int(TAIL * rate), total)
        out.append((begin, end))
        first = last + 1
    return out


def edges(audio: np.ndarray, rate: int) -> np.ndarray:
    """Short raised-cosine fades so a cut never clicks."""
    n = min(int(FADE * rate), len(audio) // 2)
    ramp = 0.5 - 0.5 * np.cos(np.linspace(0, np.pi, n))
    audio = audio.copy()
    audio[:n] *= ramp
    audio[len(audio) - n:] *= ramp[::-1]
    return audio


def main() -> None:
    kept, pieces_path, checkpoint, target = sys.argv[1], Path(sys.argv[2]), Path(sys.argv[3]), sys.argv[4]
    rows = [json.loads(line) for line in (WORK / kept).read_text(encoding="utf-8").splitlines()]
    pieces = [json.loads(line) for line in pieces_path.read_text(encoding="utf-8").splitlines()]
    device = "cuda"
    model = kit.load_model(checkpoint, device).eval()
    folder = WORK / (Path(target).stem.replace("kept-", "audio24-"))
    folder.mkdir(parents=True, exist_ok=True)
    out, cut, whole, skipped = [], 0, 0, 0
    for row, split in zip(rows, pieces):
        if split["text"] != row["text"] or split["ids"] != row["ids"]:
            raise SystemExit(f"line {row['index']}: sherpa's IDs differ from the training IDs")
        if split["chunks"] == 1:
            out.append(row)
            whole += 1
            continue
        audio, rate = sf.read(str(kit.ROOT / row["wav"]), dtype="float32")
        frames = durations(model, row["ids"], features24.mel24(audio), device)
        made = []
        for number, (chunk, (begin, end)) in enumerate(zip(split["pieces"], spans(frames, [len(c) for c in split["pieces"]], rate, len(audio)))):
            piece = audio[begin:end]
            if len(piece) < rate // 5:
                made = []
                break
            if number > 0:
                piece = np.concatenate([np.zeros(int(LEAD * rate), np.float32), edges(piece, rate)])
            elif len(split["pieces"]) > 1:
                piece = edges(piece, rate)
            made.append((number, chunk, piece))
        if not made:
            skipped += 1
            continue
        for number, chunk, piece in made:
            wav = folder / f"{row['index']:05d}-{number}.wav"
            sf.write(str(wav), piece, rate)
            out.append({"index": row["index"], "piece": number, "text": row["text"], "ids": chunk,
                        "wav": str(wav.relative_to(kit.ROOT))})
        cut += 1
    (WORK / target).write_text("".join(json.dumps(r, ensure_ascii=False) + "\n" for r in out), encoding="utf-8")
    print(f"{whole} lines whole, {cut} cut into pieces, {skipped} dropped (a piece under 0.2 s), "
          f"{len(out)} rows -> {WORK / target}")


if __name__ == "__main__":
    main()
