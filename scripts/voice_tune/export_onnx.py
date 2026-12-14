"""Stage 2, step 5: export a fine-tuned checkpoint as a drop-in for the phone's model-steps-3.onnx.

  .local/venv-gpu/Scripts/python scripts/voice_tune/export_onnx.py .local/voice-tune/exp/step-04000.pt \
      .local/candidate-models/tts/matcha-jeremy-zh/model-steps-3.onnx

Same wrapper, inputs, opset and dummy length as icefall's baker_zh export_onnx.py, and the shipped file's
metadata copied over (use_eos_bos, sample_rate 16000, or 24000 for a 100-band model, pad_id 0), so sherpa-onnx treats it exactly like the
shipped voice. tokens.txt, lexicon.txt and the rule FSTs are copied beside it unchanged.
"""
import shutil
import sys
from pathlib import Path

import onnx
import onnxruntime as ort
import torch

sys.path.insert(0, str(Path(__file__).resolve().parent))
import features24  # noqa: E402
import matcha_kit as kit  # noqa: E402


class Wrapper(torch.nn.Module):
    def __init__(self, model, steps: int = 3):
        super().__init__()
        self.model, self.steps = model, steps

    def forward(self, x, x_lengths, noise_scale, length_scale):
        return self.model.synthesise(x=x, x_lengths=x_lengths, n_timesteps=self.steps, temperature=noise_scale,
                                     length_scale=length_scale)["mel"]


@torch.inference_mode()
def main() -> None:
    checkpoint, target = Path(sys.argv[1]), Path(sys.argv[2])
    target.parent.mkdir(parents=True, exist_ok=True)
    model = kit.load_model(checkpoint, "cpu").eval()
    x = torch.ones(1, 1000, dtype=torch.int64)
    torch.onnx.export(Wrapper(model), (x, torch.tensor([1000]), torch.tensor([1.0]), torch.tensor([1.0])),
                      str(target), opset_version=14, dynamo=False,
                      input_names=["x", "x_length", "noise_scale", "length_scale"], output_names=["mel"],
                      dynamic_axes={"x": {0: "N", 1: "L"}, "x_length": {0: "N"}, "mel": {0: "N", 2: "L"}})
    meta = ort.InferenceSession(str(kit.SHIPPED / "model-steps-3.onnx"), providers=["CPUExecutionProvider"]) \
        .get_modelmeta().custom_metadata_map
    meta = dict(meta, model_author="dengcunqin, fine-tuned to Jeremy's voice", voice="zh jeremy")
    if model.n_feats == features24.N_MELS:  # 24 kHz mode: pairs with the 24 kHz Vocos (export_vocoder.py)
        meta["sample_rate"] = features24.RATE
    graph = onnx.load(str(target))
    del graph.metadata_props[:]
    for key, value in meta.items():
        graph.metadata_props.add(key=key, value=str(value))
    onnx.save(graph, str(target))
    for name in ("tokens.txt", "lexicon.txt", "date-zh.fst", "number-zh.fst", "phone-zh.fst"):
        shutil.copy(kit.SHIPPED / name, target.parent / name)
    print(f"{target} ({target.stat().st_size / 1e6:.1f} MB), metadata {meta}")


if __name__ == "__main__":
    main()
