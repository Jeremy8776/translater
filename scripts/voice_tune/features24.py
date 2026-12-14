"""24 kHz mode: Matcha trained on the features of the 24 kHz Vocos vocoder (charactr/vocos-mel-24khz).

Why: through the phone's 16 kHz vocoder every fine-tuned voice sounded roomy or robotic, while the model
itself copies its training audio closely (measured 14/12/2026). A 24 kHz Vocos tuned to Jeremy's voice
(train_vocoder.py) rebuilds that audio much closer, so Matcha must produce that vocoder's features.

Invariants:
- mel24() is exactly vocos.feature_extractors.MelSpectrogramFeatures: 24 kHz, n_fft 1024, hop 256,
  100 HTK bands from 0 to 12 kHz, magnitude, centred frames, natural log with floor 1e-7.
  Frames are 93.75 a second (62.5 at 16 kHz).
- widen_state() turns the shipped 80-band checkpoint into a 100-band one. Only the layers whose shape
  depends on n_feats change; they are not random: each new band copies the old band at the same frequency
  (linear interpolation; above 8 kHz, where the old model has no bands, the top band is repeated). The
  duration predictor's bias gains log(1.5) so durations start in 24 kHz frames. mel_mean and mel_std are
  left for the trainer to recompute from the data.
"""
import math
from pathlib import Path

import numpy as np
import torch

RATE = 24000
N_MELS = 100
OLD_MELS, OLD_FMAX, NEW_FMAX = 80, 8000.0, 12000.0
FRAME_RATIO = 1.5  # 93.75 / 62.5 frames a second


_FEATURES = {}


def mel24(samples) -> torch.Tensor:
    """Log mel (100, frames) of 24 kHz float samples, the vocoder's own feature extractor."""
    from vocos.feature_extractors import MelSpectrogramFeatures

    if "fx" not in _FEATURES:
        _FEATURES["fx"] = MelSpectrogramFeatures(sample_rate=RATE, n_fft=1024, hop_length=256, n_mels=N_MELS,
                                                 padding="center")
    y = torch.as_tensor(np.asarray(samples, dtype=np.float32)).clamp(-1, 1)
    return _FEATURES["fx"](y)


def _centres(n: int, f_max: float) -> np.ndarray:
    """Centre frequencies (Hz) of n HTK mel bands from 0 to f_max."""
    top = 2595 * math.log10(1 + f_max / 700)
    mels = np.linspace(0, top, n + 2)[1:-1]
    return 700 * (10 ** (mels / 2595) - 1)


def band_map() -> np.ndarray:
    """(100, 80) matrix: row j interpolates the old bands at new band j's centre frequency."""
    old, new = _centres(OLD_MELS, OLD_FMAX), _centres(N_MELS, NEW_FMAX)
    pos = np.interp(new, old, np.arange(OLD_MELS))  # clamps above the old top band
    out = np.zeros((N_MELS, OLD_MELS), dtype=np.float32)
    for j, p in enumerate(pos):
        lo = int(math.floor(p))
        hi = min(lo + 1, OLD_MELS - 1)
        out[j, lo] += 1 - (p - lo)
        out[j, hi] += p - lo
    return out


def _sin_map(old_dim: int, new_dim: int) -> np.ndarray:
    """(new_dim, old_dim) map between sinusoidal time embeddings (sin half, cos half) by frequency index."""
    oh, nh = old_dim // 2, new_dim // 2
    out = np.zeros((new_dim, old_dim), dtype=np.float32)
    for half in (0, 1):
        for j in range(nh):
            p = j * (oh - 1) / (nh - 1)
            lo = int(math.floor(p))
            hi = min(lo + 1, oh - 1)
            out[half * nh + j, half * oh + lo] += 1 - (p - lo)
            out[half * nh + j, half * oh + hi] += p - lo
    return out


def _inputs(weight: torch.Tensor, a: np.ndarray) -> torch.Tensor:
    """Re-map input channels (dim 1). With new = A @ old, W_new = W_old @ B, B = A^T scaled so every old
    channel keeps a total weight of 1, so W_new @ new is about W_old @ old."""
    b = torch.from_numpy(a.T / np.maximum(a.sum(0)[:, None], 1e-6))  # (old, new)
    return torch.einsum("oi...,in->on...", weight, b.to(weight.dtype))


def widen_state(state: dict) -> dict:
    """Shipped 80-band Matcha state dict (keys without the 'model.' prefix) to 100 bands, as described above."""
    a = band_map()
    a_t = torch.from_numpy(a)
    out = dict(state)
    for key in ("encoder.proj_m", "decoder.estimator.final_proj"):
        w, b = state[f"{key}.weight"], state[f"{key}.bias"]
        out[f"{key}.weight"] = torch.einsum("no,o...->n...", a_t, w)
        out[f"{key}.bias"] = a_t @ b
    pair = np.zeros((2 * N_MELS, 2 * OLD_MELS), dtype=np.float32)  # decoder input is cat(x, mu)
    pair[:N_MELS, :OLD_MELS], pair[N_MELS:, OLD_MELS:] = a, a
    for key in ("decoder.estimator.down_blocks.0.0.block1.block.0.weight",
                "decoder.estimator.down_blocks.0.0.res_conv.weight"):
        out[key] = _inputs(state[key], pair)
    key = "decoder.estimator.time_mlp.linear_1.weight"  # sinusoidal embedding of width 2 * n_feats
    out[key] = _inputs(state[key], _sin_map(2 * OLD_MELS, 2 * N_MELS))
    out["encoder.proj_w.proj.bias"] = state["encoder.proj_w.proj.bias"] + math.log(FRAME_RATIO)
    return out


class Vocos24:
    """The 24 kHz Vocos (stock or a train_vocoder.py checkpoint) as a log-mel to audio function."""

    def __init__(self, checkpoint: Path | None = None, device: str = "cuda"):
        from vocos import Vocos

        base = Path(__file__).resolve().parents[2] / ".local" / "candidate-models" / "vocoder" / "vocos-mel-24khz"
        self.model = Vocos.from_hparams(str(base / "config.yaml"))
        weights = torch.load(str(checkpoint or base / "pytorch_model.bin"), map_location="cpu")
        self.model.load_state_dict(weights)
        self.model = self.model.to(device).eval()
        self.device = device

    @torch.no_grad()
    def __call__(self, log_mel) -> np.ndarray:
        m = torch.as_tensor(np.asarray(log_mel, dtype=np.float32), device=self.device)
        if m.ndim == 2:
            m = m[None]
        return self.model.decode(m)[0].cpu().numpy()
