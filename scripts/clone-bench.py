"""Speed and samples for a voice cloned from one short clip: ZipVoice (Chinese and English) and Pocket TTS (English).

Usage (from the app folder, with the sherpa-onnx version the phone runs):
  .local/venv-tts/Scripts/python scripts/clone-bench.py --engine zipvoice \
      --model .local/candidate-models/cloning/sherpa-onnx-zipvoice-distill-int8-zh-en-emilia \
      --vocoder .local/candidate-models/cloning/vocos_24khz.onnx \
      --reference my-voice.wav --reference-text "The exact words spoken in the clip." --steps 4,8 --threads 2,4

The reference clip is the voice to copy: 6 to 10 s of one person in a quiet room. ZipVoice also needs the
exact words in it, because it continues the clip; a wrong transcript bleeds into every line. Pocket takes
the clip alone. Lines and the RTF report match scripts/tts-bench.py, so figures compare with the voices
measured in docs/FLUID_INTERPRETATION.md (Lena 0.028). The app makes a whole clause before it plays, so the
time for a short line is the wait the listener hears. Samples are written for listening, not played.
"""
import argparse
import importlib.util
import statistics
import time
from pathlib import Path

import numpy as np
import psutil
import sherpa_onnx
import soundfile as sf

ROOT = Path(__file__).resolve().parents[1]

# The same lines as tts-bench.py, so a cloned voice is judged on what the app actually speaks.
_spec = importlib.util.spec_from_file_location("tts_bench", ROOT / "scripts" / "tts-bench.py")
_bench = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(_bench)
LINES = _bench.LINES
first = _bench.first


def pick(model: Path, stem: str) -> str:
    """The int8 build of a model file when the folder has one, else the fp32 one."""
    found = first(model, f"{stem}.int8.onnx", f"{stem}.onnx")
    if not found:
        raise SystemExit(f"{model.name} has no {stem}.onnx")
    return found


def build(engine: str, model: Path, vocoder: Path | None, threads: int, english: str = "", guidance: float = 1.0) -> sherpa_onnx.OfflineTts:
    if engine == "zipvoice":
        if vocoder is None:
            raise SystemExit("ZipVoice needs --vocoder (vocos_24khz.onnx).")
        # The model's own lexicon is Chinese only; English came from espeak-ng, which sherpa-onnx 2.x dropped.
        # Without --lexicon an English clip's transcript reads as almost no sounds, and since ZipVoice sizes
        # each line from the clip's seconds per sound, every line comes out 20 to 50 times too long.
        lexicons = ",".join(item for item in (first(model, "lexicon.txt"), english) if item)
        config = sherpa_onnx.OfflineTtsModelConfig(zipvoice=sherpa_onnx.OfflineTtsZipvoiceModelConfig(
            tokens=str(model / "tokens.txt"), encoder=pick(model, "encoder"), decoder=pick(model, "decoder"),
            vocoder=str(vocoder), data_dir=first(model, "espeak-ng-data"), lexicon=lexicons, guidance_scale=guidance),
            num_threads=threads)
    else:
        config = sherpa_onnx.OfflineTtsModelConfig(pocket=sherpa_onnx.OfflineTtsPocketModelConfig(
            lm_flow=pick(model, "lm_flow"), lm_main=pick(model, "lm_main"), encoder=pick(model, "encoder"),
            decoder=pick(model, "decoder"), text_conditioner=pick(model, "text_conditioner"),
            vocab_json=str(model / "vocab.json"), token_scores_json=str(model / "token_scores.json")),
            num_threads=threads)
    return sherpa_onnx.OfflineTts(sherpa_onnx.OfflineTtsConfig(model=config, max_num_sentences=1))


def enhanced(samples: np.ndarray, rate: int, model: Path) -> tuple[np.ndarray, int]:
    """The clip through DPDFNet first. The clone copies the room as well as the voice, so a phone clip's echo
    comes out in every line; the 48 kHz model keeps the top of the voice that GTCRN (16 kHz) would cut.
    Preferred by ear on 14 December 2026 over the raw clip, at 8 steps."""
    config = sherpa_onnx.OfflineSpeechDenoiserConfig(model=sherpa_onnx.OfflineSpeechDenoiserModelConfig(
        dpdfnet=sherpa_onnx.OfflineSpeechDenoiserDpdfNetModelConfig(model=str(model)), num_threads=4))
    result = sherpa_onnx.OfflineSpeechDenoiser(config)(samples, rate)
    return np.array(result.samples, dtype=np.float32), result.sample_rate


def reference(path: Path, enhancer: Path | None = None) -> tuple[np.ndarray, int]:
    samples, rate = sf.read(str(path), dtype="float32", always_2d=True)
    samples = samples.mean(axis=1)
    if enhancer is not None:
        samples, rate = enhanced(samples, rate, enhancer)
    seconds = len(samples) / rate
    if not 3 <= seconds <= 20:
        print(f"  warning: the reference is {seconds:.1f} s; 6 to 10 s works best")
    return samples, rate


def speak(tts, engine: str, text: str, clip: np.ndarray, rate: int, words: str, steps: int):
    config = sherpa_onnx.GenerationConfig()
    config.reference_audio = clip
    config.reference_sample_rate = rate
    config.reference_text = words
    config.num_steps = steps
    config.speed = 1.0
    return tts.generate(text, config)


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--engine", choices=["zipvoice", "pocket"], required=True)
    parser.add_argument("--model", type=Path, required=True)
    parser.add_argument("--vocoder", type=Path)
    parser.add_argument("--reference", type=Path, required=True, help="The clip of the voice to copy")
    parser.add_argument("--reference-text", default="", help="The exact words in the clip (ZipVoice needs them)")
    parser.add_argument("--steps", default="4", help="Flow-matching steps to try (ZipVoice; more is slower and cleaner)")
    parser.add_argument("--threads", default="2,4")
    parser.add_argument("--languages", default="")
    parser.add_argument("--repeats", type=int, default=2)
    parser.add_argument("--lexicon", type=Path, help="English lexicon for ZipVoice (Kokoro's lexicon-us-en.txt); needed for an English clip")
    parser.add_argument("--guidance", type=float, default=1.0, help="ZipVoice classifier-free guidance scale")
    parser.add_argument("--enhance", type=Path, help="DPDFNet model (dpdfnet2_48khz_hr.onnx) to clean the clip first; give it the 48 kHz original")
    parser.add_argument("--label", default="", help="Sample folder name; defaults to the clip's name")
    parser.add_argument("--out", type=Path, default=ROOT / ".local" / "tts-samples" / "cloning")
    args = parser.parse_args()

    if args.engine == "zipvoice" and not args.reference_text:
        raise SystemExit("ZipVoice needs --reference-text: the exact words in the clip.")
    languages = (args.languages or ("zh,en" if args.engine == "zipvoice" else "en")).split(",")
    steps_list = [int(value) for value in args.steps.split(",")] if args.engine == "zipvoice" else [1]
    clip, rate = reference(args.reference, args.enhance)
    folder = args.out / f"{args.engine}-{args.label or args.reference.stem}"
    folder.mkdir(parents=True, exist_ok=True)
    process = psutil.Process()
    print(f"{args.engine}: {args.model.name}, reference {len(clip) / rate:.1f} s at {rate} Hz")
    for index, threads in enumerate(int(value) for value in args.threads.split(",")):
        before = process.memory_info().rss
        began = time.perf_counter()
        tts = build(args.engine, args.model, args.vocoder, threads,
                    _bench.english_lexicon(args.model, args.lexicon, folder) if args.engine == "zipvoice" else "", args.guidance)
        loaded = time.perf_counter() - began
        if index == 0:
            print(f"  {tts.sample_rate} Hz, loaded in {loaded:.2f} s, "
                  f"{(process.memory_info().rss - before) / 1e6:.0f} MB resident after loading")
        for steps in steps_list:
            for language in languages:
                for label, text in LINES[language]:
                    began = time.perf_counter()
                    audio = speak(tts, args.engine, text, clip, rate, args.reference_text, steps)
                    cold = time.perf_counter() - began
                    warm = []
                    for _ in range(args.repeats):
                        began = time.perf_counter()
                        speak(tts, args.engine, text, clip, rate, args.reference_text, steps)
                        warm.append(time.perf_counter() - began)
                    if not len(audio.samples):
                        print(f"  threads {threads} steps {steps}  {language} {label:5s}  no audio")
                        continue
                    spent = statistics.median(warm) if warm else cold
                    seconds = len(audio.samples) / audio.sample_rate
                    print(f"  threads {threads} steps {steps}  {language} {label:5s}  {seconds:5.2f} s of speech in "
                          f"{spent:5.2f} s (first call {cold:5.2f} s)  RTF {spent / max(seconds, 1e-6):.3f}")
                    if index == 0:
                        sf.write(str(folder / f"{language}-{label}-steps-{steps}.wav"), audio.samples, audio.sample_rate)
        del tts
    print(f"  peak resident memory {process.memory_info().peak_wset / 1e6:.0f} MB; samples in {folder}")


if __name__ == "__main__":
    main()
