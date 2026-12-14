"""Shared pieces for fine-tuning the shipped Matcha zh-en voice on Windows, without building icefall.

The model code is icefall's (egs/ljspeech/TTS/matcha, cloned to .local/gpu-code/icefall). Two parts of it
need a Linux build: the Cython monotonic alignment, replaced here by a numba version of the same
algorithm, and lhotse, which only the data loader uses. Everything here runs in .local/venv-gpu.

Invariants, checked by check_start.py before any training:
- Model shape and token IDs are those of the shipped model-steps-3.onnx (2190 tokens, the phone's
  tokens.txt), so a fine-tuned checkpoint exports to a drop-in file.
- Mel features match vocos-16khz-univ.onnx: 16 kHz, n_fft 1024, hop 256, window 1024, 80 HTK bands to
  8 kHz, natural log (see mel()); the inverse STFT is the one the model author's inference script uses.
"""
import sys
import types
from pathlib import Path

import numba
import numpy as np
import torch

ROOT = Path(__file__).resolve().parents[2]
LOCAL = ROOT / ".local"
MATCHA_CODE = LOCAL / "gpu-code" / "icefall" / "egs" / "ljspeech" / "TTS" / "matcha"
SHIPPED = LOCAL / "candidate-models" / "tts" / "matcha-icefall-zh-en"
WEIGHTS = LOCAL / "candidate-models" / "tts" / "matcha-zh-en-pytorch"
VOCOS = LOCAL / "candidate-models" / "tts" / "vocos-16khz-univ.onnx"

SAMPLE_RATE = 16000
N_FFT, HOP, WIN, N_MELS, F_MIN, F_MAX = 1024, 256, 1024, 80, 0, 8000


@numba.njit(cache=True)
def _maximum_path_each(path, value, t_x, t_y):
    neg = -1e9
    for y in range(t_y):
        for x in range(max(0, t_x + y - t_y), min(t_x, y + 1)):
            v_cur = neg if x == y else value[x, y - 1]
            if x == 0:
                v_prev = 0.0 if y == 0 else neg
            else:
                v_prev = value[x - 1, y - 1]
            value[x, y] = max(v_cur, v_prev) + value[x, y]
    index = t_x - 1
    for y in range(t_y - 1, -1, -1):
        path[index, y] = 1
        if index != 0 and (index == y or value[index, y - 1] < value[index - 1, y - 1]):
            index -= 1


def maximum_path(value, mask):
    """Same contract as icefall's Cython monotonic_align.maximum_path: value and mask are [b, t_x, t_y]."""
    value = value * mask
    device, dtype = value.device, value.dtype
    value = value.detach().cpu().numpy().astype(np.float32)
    path = np.zeros_like(value, dtype=np.int32)
    mask = mask.detach().cpu().numpy()
    t_x_max = mask.sum(1)[:, 0].astype(np.int32)
    t_y_max = mask.sum(2)[:, 0].astype(np.int32)
    for i in range(value.shape[0]):
        _maximum_path_each(path[i], value[i], t_x_max[i], t_y_max[i])
    return torch.from_numpy(path).to(device=device, dtype=dtype)


def _import_icefall():
    if "monotonic_align" not in sys.modules:
        stub = types.ModuleType("monotonic_align")
        stub.maximum_path = maximum_path
        sys.modules["monotonic_align"] = stub
    if str(MATCHA_CODE) not in sys.path:
        sys.path.insert(0, str(MATCHA_CODE))
    from models.matcha_tts import MatchaTTS  # noqa: E402  (needs the path and stub above)
    return MatchaTTS


def model_params(n_vocab: int = 2190, n_feats: int = 80) -> dict:
    """icefall baker_zh train.py _get_model_params, which the shipped checkpoint loads into exactly.
    n_feats 100 is the 24 kHz mode (features24.py)."""
    dp, drop = 256, 0.1
    return dict(
        n_vocab=n_vocab, n_spks=1, spk_emb_dim=64, n_feats=n_feats, out_size=None, prior_loss=True,
        use_precomputed_durations=False, data_statistics={"mel_mean": 0.0, "mel_std": 1.0},
        encoder=AttrDict(encoder_type="RoPE Encoder", encoder_params=AttrDict(
            n_feats=n_feats, n_channels=192, filter_channels=768, filter_channels_dp=dp, n_heads=2, n_layers=6,
            kernel_size=3, p_dropout=drop, spk_emb_dim=64, n_spks=1, prenet=True),
            duration_predictor_params=AttrDict(filter_channels_dp=dp, kernel_size=3, p_dropout=drop)),
        decoder=AttrDict(channels=[256, 256], dropout=0.05, attention_head_dim=64, n_blocks=1, num_mid_blocks=2,
                         num_heads=2, act_fn="snakebeta"),
        cfm=AttrDict(name="CFM", solver="euler", sigma_min=1e-4),
        optimizer=AttrDict(lr=1e-4, weight_decay=0.0),
    )


class AttrDict(dict):
    __getattr__ = dict.__getitem__
    __setattr__ = dict.__setitem__


def load_model(checkpoint: Path, device: str = "cuda", n_feats: int | None = None):
    """MatchaTTS with the given weights. Accepts the ModelScope file (keys prefixed 'model.') and our own
    checkpoints ({'model': state_dict, ...}). n_feats None keeps the checkpoint's width; 100 on an 80-band
    checkpoint widens it for the 24 kHz vocoder (features24.widen_state)."""
    MatchaTTS = _import_icefall()
    state = torch.load(str(checkpoint), map_location="cpu", weights_only=False)
    state = state.get("model", state)
    state = {key.removeprefix("model."): value for key, value in state.items()}
    width = state["encoder.proj_m.bias"].shape[0]
    if n_feats is not None and n_feats != width:
        import features24
        if (width, n_feats) != (80, features24.N_MELS):
            raise ValueError(f"cannot change n_feats {width} to {n_feats}")
        state, width = features24.widen_state(state), n_feats
    model = MatchaTTS(**model_params(n_feats=width))
    model.load_state_dict(state, strict=True)
    return model.to(device)


_MEL = {}


def mel(samples: np.ndarray) -> torch.Tensor:
    """Log mel of 16 kHz float samples, (80, frames), in the form vocos-16khz-univ was trained on: Vocos's
    own features (torchaudio, HTK scale, no band normalisation, magnitude, centred frames, floor 1e-7).
    icefall's fbank.py (Slaney scale, uncentred) round-trips through this vocoder with a spectral error of
    3.45 against 0.58 for this form, measured 14/12/2026, so training must use this one."""
    import torchaudio

    if "transform" not in _MEL:
        _MEL["transform"] = torchaudio.transforms.MelSpectrogram(
            SAMPLE_RATE, n_fft=N_FFT, hop_length=HOP, win_length=WIN, n_mels=N_MELS, f_min=F_MIN, f_max=F_MAX,
            power=1, center=True, norm=None, mel_scale="htk")
    y = torch.as_tensor(np.asarray(samples, dtype=np.float32)).clamp(-1, 1)
    return torch.log(torch.clamp(_MEL["transform"](y), min=1e-7))


class Vocoder:
    """vocos-16khz-univ.onnx plus the inverse STFT the phone uses (n_fft 1024, hop 256, Hann, centred)."""

    def __init__(self, path: Path = VOCOS):
        import onnxruntime as ort
        self.session = ort.InferenceSession(str(path), providers=["CPUExecutionProvider"])

    def __call__(self, log_mel: np.ndarray) -> np.ndarray:
        log_mel = np.asarray(log_mel, dtype=np.float32)
        if log_mel.ndim == 2:
            log_mel = log_mel[None]
        mag, x, y = self.session.run(None, {self.session.get_inputs()[0].name: log_mel})
        spec = torch.from_numpy(mag * x + 1j * (mag * y))[0]
        audio = torch.istft(spec, N_FFT, hop_length=HOP, win_length=WIN, window=torch.hann_window(WIN), center=True)
        return audio.numpy()
