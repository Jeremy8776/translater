"""Export a train_vocoder.py checkpoint of the 24 kHz Vocos to ONNX in the form sherpa-onnx reads.

  .local/venv-gpu/Scripts/python scripts/voice_tune/export_vocoder.py .local/voice-tune/vocoder/step-05000.pt \
      .local/candidate-models/tts/matcha-jeremy-zh-24k/vocos-24khz-jeremy.onnx

sherpa-onnx runs the inverse STFT itself, so the graph stops before it: input mels (N, 100, T), outputs
mag, x, y with spectrum = mag * (x + i y), as k2-fsa's vocos_24khz.onnx (same input and output names,
the same metadata with the author changed). Checks the ONNX output against the torch model on a real clip.
"""
import sys
from pathlib import Path

import numpy as np
import onnx
import onnxruntime as ort
import soundfile as sf
import torch

sys.path.insert(0, str(Path(__file__).resolve().parent))
import features24  # noqa: E402

ROOT = Path(__file__).resolve().parents[2]
REFERENCE = ROOT / ".local" / "candidate-models" / "cloning" / "vocos_24khz.onnx"


class Spectrum(torch.nn.Module):
    """Vocos backbone plus ISTFTHead up to (not including) the inverse STFT."""

    def __init__(self, vocos):
        super().__init__()
        self.backbone, self.out = vocos.backbone, vocos.head.out

    def forward(self, mels):
        h = self.out(self.backbone(mels)).transpose(1, 2)
        mag, phase = h.chunk(2, dim=1)
        mag = torch.clip(torch.exp(mag), max=1e2)
        return mag, torch.cos(phase), torch.sin(phase)


@torch.inference_mode()
def main() -> None:
    checkpoint, target = Path(sys.argv[1]), Path(sys.argv[2])
    target.parent.mkdir(parents=True, exist_ok=True)
    vocos = features24.Vocos24(checkpoint, "cpu").model
    dummy = torch.randn(1, features24.N_MELS, 200)
    torch.onnx.export(Spectrum(vocos), (dummy,), str(target), opset_version=17, dynamo=False,
                      input_names=["mels"], output_names=["mag", "x", "y"],
                      dynamic_axes={"mels": {0: "batch_size", 2: "time"}, "mag": {0: "batch_size", 2: "time"},
                                    "x": {0: "batch_size", 2: "time"}, "y": {0: "batch_size", 2: "time"}})
    meta = ort.InferenceSession(str(REFERENCE), providers=["CPUExecutionProvider"]).get_modelmeta().custom_metadata_map
    meta = dict(meta, model_author="charactr, fine-tuned to Jeremy's voice", model_filename=target.name)
    graph = onnx.load(str(target))
    del graph.metadata_props[:]
    for key, value in meta.items():
        graph.metadata_props.add(key=key, value=str(value))
    onnx.save(graph, str(target))

    clip_path = ROOT / ".local" / "tts-samples" / "voice-tune" / "vocoder-check" / "jeremy-v3-0-24k.wav"
    clip, _ = sf.read(str(clip_path), dtype="float32")
    mels = features24.mel24(clip)[None]
    mag, x, y = ort.InferenceSession(str(target), providers=["CPUExecutionProvider"]).run(None, {"mels": mels.numpy()})
    spec = torch.from_numpy(mag * x + 1j * (mag * y))[0]
    onnx_audio = torch.istft(spec, 1024, hop_length=256, win_length=1024, window=torch.hann_window(1024), center=True)
    torch_audio = vocos.decode(mels)[0]
    n = min(len(onnx_audio), len(torch_audio))
    error = float(np.abs(onnx_audio[:n].numpy() - torch_audio[:n].numpy()).max())
    print(f"{target} ({target.stat().st_size / 1e6:.1f} MB), max difference from torch {error:.2e}, metadata {meta}")


if __name__ == "__main__":
    main()
