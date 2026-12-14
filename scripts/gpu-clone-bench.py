"""Chinese in Jeremy's voice from the larger GPU cloning models, to compare by ear with ZipVoice.

Stage 1 of docs/VOICE_CLONING.md: find the generator that sounds most like him before making hours of
training audio for the Matcha voice. Each engine needs its own environment, so run this script with that
engine's Python (from the app folder):

  CosyVoice 3 or 2 (.local/venv-gpu, code in .local/gpu-code/CosyVoice):
    .local/venv-gpu/Scripts/python scripts/gpu-clone-bench.py --engine cosyvoice3 \
        --model .local/candidate-models/cloning/Fun-CosyVoice3-0.5B
  IndexTTS 2 (its own uv environment, code in .local/gpu-code/index-tts):
    .local/gpu-code/index-tts/.venv/Scripts/python scripts/gpu-clone-bench.py --engine indextts2 \
        --model .local/candidate-models/cloning/IndexTTS-2

The reference defaults to the DPDFNet-cleaned phone clip and its transcript. Lines are read from
scripts/tts-bench.py as text, not imported, because that module needs sherpa-onnx, which these
environments do not have. The time printed is the GPU wall time for one line after a warm-up line, so the
RTF tells how long a few hours of training audio would take.
"""
import argparse
import ast
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
CODE = ROOT / ".local" / "gpu-code"
CLIP = ROOT / ".local" / "voice-clips" / "jeremy-enhanced-48k.wav"
WORDS = ("I got back from the market about an hour ago, and honestly, the queue for fresh bread was so long "
         "I nearly gave up and went home.")
# CosyVoice 3 reads a system prompt before the transcript; the marker ends it.
SYSTEM = "You are a helpful assistant.<|endofprompt|>"


def bench_lines(language: str) -> list[tuple[str, str]]:
    """LINES from tts-bench.py without importing it."""
    tree = ast.parse((ROOT / "scripts" / "tts-bench.py").read_text(encoding="utf-8"))
    for node in tree.body:
        if isinstance(node, ast.Assign) and any(getattr(t, "id", "") == "LINES" for t in node.targets):
            return ast.literal_eval(node.value)[language]
    raise SystemExit("LINES not found in scripts/tts-bench.py")


def cosyvoice(model: Path, version: int, lines, clip: Path, out: Path) -> None:
    sys.path[:0] = [str(CODE / "CosyVoice"), str(CODE / "CosyVoice" / "third_party" / "Matcha-TTS")]
    import torch
    import torchaudio
    from cosyvoice.cli.cosyvoice import CosyVoice2, CosyVoice3

    tts = (CosyVoice3 if version == 3 else CosyVoice2)(str(model), fp16=False)
    prefix = SYSTEM if version == 3 else ""
    # Zero-shot continues the clip from its transcript; cross-lingual takes the voice alone. Both are kept
    # because an English transcript before Chinese text can carry English rhythm into the line.
    modes = {
        "zeroshot": lambda text: tts.inference_zero_shot(text, prefix + WORDS, str(clip), stream=False),
        "crosslingual": lambda text: tts.inference_cross_lingual(prefix + text, str(clip), stream=False),
    }
    for name, run in modes.items():
        list(run(lines[0][1]))  # warm-up
        for label, text in lines:
            torch.cuda.synchronize()
            began = time.perf_counter()
            audio = torch.cat([part["tts_speech"] for part in run(text)], dim=1)
            torch.cuda.synchronize()
            spent = time.perf_counter() - began
            seconds = audio.shape[1] / tts.sample_rate
            print(f"  {name:12s} {label:5s} {seconds:5.2f} s of speech in {spent:5.2f} s  RTF {spent / seconds:.3f}")
            torchaudio.save(str(out / f"zh-{label}-{name}.wav"), audio, tts.sample_rate)


def indextts2(model: Path, lines, clip: Path, out: Path) -> None:
    sys.path.insert(0, str(CODE / "index-tts"))
    import soundfile as sf
    from indextts.infer_v2 import IndexTTS2

    tts = IndexTTS2(cfg_path=str(model / "config.yaml"), model_dir=str(model), use_fp16=True, use_cuda_kernel=False)
    tts.infer(spk_audio_prompt=str(clip), text=lines[0][1], output_path=str(out / "warm-up.wav"), verbose=False)
    (out / "warm-up.wav").unlink()
    for label, text in lines:
        path = out / f"zh-{label}.wav"
        began = time.perf_counter()
        tts.infer(spk_audio_prompt=str(clip), text=text, output_path=str(path), verbose=False)
        spent = time.perf_counter() - began
        seconds = sf.info(str(path)).duration
        print(f"  {label:5s} {seconds:5.2f} s of speech in {spent:5.2f} s  RTF {spent / seconds:.3f}")


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--engine", choices=["cosyvoice3", "cosyvoice2", "indextts2"], required=True)
    parser.add_argument("--model", type=Path, required=True)
    parser.add_argument("--reference", type=Path, default=CLIP, help="The cleaned clip of the voice to copy")
    parser.add_argument("--label", default="jeremy-enhanced")
    parser.add_argument("--out", type=Path, default=ROOT / ".local" / "tts-samples" / "cloning")
    args = parser.parse_args()

    out = args.out / f"{args.engine}-{args.label}"
    out.mkdir(parents=True, exist_ok=True)
    lines = bench_lines("zh")
    print(f"{args.engine}: {args.model.name}, reference {args.reference.name}")
    if args.engine == "indextts2":
        indextts2(args.model, lines, args.reference, out)
    else:
        cosyvoice(args.model, int(args.engine[-1]), lines, args.reference, out)
    print(f"  samples in {out}")


if __name__ == "__main__":
    main()
