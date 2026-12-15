"""Stage 2, step 5: export a fine-tuned checkpoint as a drop-in for the phone's model-steps-3.onnx.

  .local/venv-gpu/Scripts/python scripts/voice_tune/export_onnx.py .local/voice-tune/exp/step-04000.pt \
      .local/candidate-models/tts/matcha-jeremy-zh/model-steps-3.onnx

Same wrapper, inputs, opset and dummy length as icefall's baker_zh export_onnx.py, and the shipped file's
metadata copied over (use_eos_bos, sample_rate 16000, or 24000 for a 100-band model, pad_id 0), so sherpa-onnx treats it exactly like the
shipped voice. Optional third argument: a factor baked into noise_scale. The phone never sets noise_scale, so
sherpa-onnx's default 1.0 applies; the 24 kHz voice screeches at 0.667 and up, while 0.2 measures like the training audio (15/12/2026), so it is
exported with 0.2, and 1.0 from the phone becomes 0.2 inside the model. Optional fourth argument: Euler steps (default 3). tokens.txt, lexicon.txt and the rule FSTs are copied beside it unchanged.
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
    def __init__(self, model, steps: int = 3, noise_factor: float = 1.0):
        super().__init__()
        self.model, self.steps, self.noise_factor = model, steps, noise_factor

    def forward(self, x, x_lengths, noise_scale, length_scale):
        return self.model.synthesise(x=x, x_lengths=x_lengths, n_timesteps=self.steps,
                                     temperature=noise_scale * self.noise_factor,
                                     length_scale=length_scale)["mel"]


@torch.inference_mode()
def main() -> None:
    checkpoint, target = Path(sys.argv[1]), Path(sys.argv[2])
    noise_factor = float(sys.argv[3]) if len(sys.argv) > 3 else 1.0
    steps = int(sys.argv[4]) if len(sys.argv) > 4 else 3  # Euler steps baked in; the file name stays model-steps-3.onnx
    target.parent.mkdir(parents=True, exist_ok=True)
    model = kit.load_model(checkpoint, "cpu").eval()
    x = torch.ones(1, 1000, dtype=torch.int64)
    torch.onnx.export(Wrapper(model, steps=steps, noise_factor=noise_factor), (x, torch.tensor([1000]), torch.tensor([1.0]), torch.tensor([1.0])),
                      str(target), opset_version=14, dynamo=False,
                      input_names=["x", "x_length", "noise_scale", "length_scale"], output_names=["mel"],
                      dynamic_axes={"x": {0: "N", 1: "L"}, "x_length": {0: "N"}, "mel": {0: "N", 2: "L"}})
    meta = ort.InferenceSession(str(kit.SHIPPED / "model-steps-3.onnx"), providers=["CPUExecutionProvider"]) \
        .get_modelmeta().custom_metadata_map
    # Keep the shipped voice tag ("zh en-us"): sherpa-onnx 2.0.2 reads it to pick the zh-en text frontend.
    # Any other tag makes it put a blank (0) between every token, which this model never trained on:
    # speech comes out stretched and garbled (15/12/2026). Only the author line names Jeremy.
    meta = dict(meta, model_author="dengcunqin, fine-tuned to Jeremy's voice")
    if model.n_feats == features24.N_MELS:  # 24 kHz mode: pairs with the 24 kHz Vocos (export_vocoder.py)
        meta["sample_rate"] = features24.RATE
    meta["num_ode_steps"] = steps
    if noise_factor != 1.0:
        meta["noise_factor"] = noise_factor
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
