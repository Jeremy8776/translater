"""Speed, memory and samples for a candidate offline voice model, against the phone's current system speech.

Usage (from the app folder, with the sherpa-onnx version the phone runs):
  .local/venv-tts/Scripts/python scripts/tts-bench.py --model .local/candidate-models/tts/matcha-icefall-zh-en \
      --vocoder .local/candidate-models/tts/vocos-16khz-univ.onnx --speakers 0 --threads 1,2,4

Reports, per thread count, how long each test line takes to synthesise and its real-time factor (seconds of
work per second of speech). The app synthesises a whole clause before it plays, so the time for a short line
is the wait before the listener hears anything; that is the number that decides whether a model is usable.
Android's own voices are about 0.06 (VoicePing's benchmark). Nothing is played; samples are written for
listening, one folder per model. The model kind is read from the files in the folder.

With --recogniser (a SenseVoice folder) each sample is transcribed again and printed as "heard", because a model
can be fast and still wrong: sherpa-onnx skips words its lexicon lacks without failing, so English inside a
Chinese model simply goes missing. A clean transcript is not a verdict on how the voice sounds.
"""
import argparse
import statistics
import time
from pathlib import Path

import psutil
import sherpa_onnx
import soundfile as sf

ROOT = Path(__file__).resolve().parents[1]

# What the app actually speaks: short conversational clauses, a longer merged one, and a name from the other language.
LINES = {
    "zh": [("short", "来来来，都坐下吧。"), ("long", "饺子马上就好了，大家先洗手，然后过来坐吧。"), ("mixed", "Daniel 说他明天想去洛阳看看。")],
    "en": [("short", "Come on, everyone, sit down."), ("long", "The dumplings are almost ready, so wash your hands and come to the table."),
           ("mixed", "Xiaoyu says the noodles in Luoyang are the best.")],
}


def first(model: Path, *names: str) -> str:
    """The first of these files or folders that exists in the model folder, or '' so sherpa skips it."""
    for name in names:
        if (model / name).exists():
            return str(model / name)
    return ""


# Kokoro's English lexicon writes diphthongs and affricates as single letters; models trained on espeak's
# alphabet (Piper, Matcha LJSpeech) need them spelt out. sherpa-onnx 2.x has no espeak-ng, so a lexicon is
# the only way any of these models can read English.
SHORTHAND = {"A": "e ɪ", "I": "a ɪ", "O": "o ʊ", "Q": "ə ʊ", "W": "a ʊ", "Y": "ɔ ɪ", "ʤ": "d ʒ", "ʧ": "t ʃ", "ᵊ": "ə"}


def english_lexicon(model: Path, source: Path | None, scratch: Path) -> str:
    """The English lexicon in this model's alphabet: as given when the model knows the shorthand, else expanded."""
    if source is None:
        return ""
    known = {line.rsplit(" ", 1)[0] for line in (model / "tokens.txt").read_text(encoding="utf-8").splitlines() if line.strip()}
    if "A" in known and "ʤ" in known:
        return str(source)
    expanded = scratch / "lexicon-english-expanded.txt"
    lines = []
    for line in source.read_text(encoding="utf-8").splitlines():
        word, *phones = line.split()
        lines.append(" ".join([word] + [SHORTHAND.get(phone, phone) for phone in phones]))
    expanded.write_text("\n".join(lines) + "\n", encoding="utf-8")
    return str(expanded)


def kind_of(model: Path) -> str:
    if (model / "voices.bin").is_file():
        return "kokoro"
    if list(model.glob("model-steps-*.onnx")):
        return "matcha"
    if (model / "duration_predictor.int8.onnx").is_file() or (model / "duration_predictor.onnx").is_file():
        return "supertonic"
    return "vits"


def build(model: Path, vocoder: Path | None, threads: int, english: str = "") -> sherpa_onnx.OfflineTts:
    kind = kind_of(model)
    dict_dir = first(model, "dict")
    if kind == "kokoro":
        lexicons = [str(f) for f in (model / "lexicon-us-en.txt", model / "lexicon-zh.txt") if f.is_file()]
        config = sherpa_onnx.OfflineTtsModelConfig(kokoro=sherpa_onnx.OfflineTtsKokoroModelConfig(
            model=first(model, "model.int8.onnx", "model.onnx"), voices=str(model / "voices.bin"),
            tokens=str(model / "tokens.txt"), dict_dir=dict_dir, lexicon=",".join(lexicons)),
            num_threads=threads)
    elif kind == "matcha":
        if vocoder is None:
            raise SystemExit("A Matcha model needs --vocoder (vocos-16khz-univ.onnx, vocos-22khz-univ.onnx or hifigan_v2.onnx).")
        acoustic = sorted(model.glob("model-steps-*.onnx"))[0]
        config = sherpa_onnx.OfflineTtsModelConfig(matcha=sherpa_onnx.OfflineTtsMatchaModelConfig(
            acoustic_model=str(acoustic), vocoder=str(vocoder), tokens=str(model / "tokens.txt"),
            lexicon=",".join(item for item in (first(model, "lexicon.txt"), english) if item), dict_dir=dict_dir),
            num_threads=threads)
    elif kind == "supertonic":
        pick = lambda stem: first(model, f"{stem}.int8.onnx", f"{stem}.onnx")
        config = sherpa_onnx.OfflineTtsModelConfig(supertonic=sherpa_onnx.OfflineTtsSupertonicModelConfig(
            duration_predictor=pick("duration_predictor"), text_encoder=pick("text_encoder"),
            vector_estimator=pick("vector_estimator"), vocoder=pick("vocoder"),
            tts_json=str(model / "tts.json"), unicode_indexer=str(model / "unicode_indexer.bin"),
            voice_style=str(model / "voice.bin")), num_threads=threads)
    else:
        # A release sometimes ships a pointer stub in place of the int8 file; a real model is megabytes.
        candidates = [f for f in sorted(model.glob("*.onnx")) if f.stat().st_size > 1_000_000]
        voice = next((f for f in candidates if f.name.endswith(".int8.onnx")), candidates[0])
        config = sherpa_onnx.OfflineTtsModelConfig(vits=sherpa_onnx.OfflineTtsVitsModelConfig(
            model=str(voice), tokens=str(model / "tokens.txt"), lexicon=first(model, "lexicon.txt") or english,
            dict_dir=dict_dir), num_threads=threads)
    rules = ",".join(str(f) for f in sorted(model.glob("*.fst")))
    return sherpa_onnx.OfflineTts(sherpa_onnx.OfflineTtsConfig(model=config, rule_fsts=rules, max_num_sentences=1))


def recogniser(folder: Path | None):
    if folder is None:
        return None
    return sherpa_onnx.OfflineRecognizer.from_sense_voice(
        model=str(folder / "model.int8.onnx"), tokens=str(folder / "tokens.txt"), num_threads=4, use_itn=True)


def heard(asr, audio) -> str:
    if asr is None:
        return ""
    stream = asr.create_stream()
    stream.accept_waveform(audio.sample_rate, audio.samples)
    asr.decode_stream(stream)
    return f'  heard "{stream.result.text.strip()}"'


def megabytes(model: Path, vocoder: Path | None) -> float:
    size = sum(f.stat().st_size for f in model.rglob("*") if f.is_file())
    return (size + (vocoder.stat().st_size if vocoder else 0)) / 1e6


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--model", type=Path, required=True)
    parser.add_argument("--vocoder", type=Path)
    parser.add_argument("--speakers", default="0")
    parser.add_argument("--threads", default="1,2,4")
    parser.add_argument("--languages", default="zh,en")
    parser.add_argument("--repeats", type=int, default=3)
    parser.add_argument("--lexicon", type=Path, help="English lexicon (Kokoro's lexicon-us-en.txt or lexicon-gb-en.txt)")
    parser.add_argument("--recogniser", type=Path, help="SenseVoice folder, to transcribe each sample back")
    parser.add_argument("--out", type=Path, default=ROOT / ".local" / "tts-samples")
    args = parser.parse_args()

    asr = recogniser(args.recogniser)
    process = psutil.Process()
    folder = args.out / args.model.name
    folder.mkdir(parents=True, exist_ok=True)
    print(f"{args.model.name}: {kind_of(args.model)}, {megabytes(args.model, args.vocoder):.0f} MB on disk")
    speakers = [int(value) for value in args.speakers.split(",")]
    for index, threads in enumerate(int(value) for value in args.threads.split(",")):
        before = process.memory_info().rss
        began = time.perf_counter()
        tts = build(args.model, args.vocoder, threads, english_lexicon(args.model, args.lexicon, folder))
        loaded = time.perf_counter() - began
        if index == 0:
            print(f"  {tts.num_speakers} speakers at {tts.sample_rate} Hz, loaded in {loaded:.2f} s, "
                  f"{(process.memory_info().rss - before) / 1e6:.0f} MB resident after loading")
        for language in args.languages.split(","):
            for label, text in LINES[language]:
                for speaker in speakers:
                    began = time.perf_counter()
                    audio = tts.generate(text, sid=speaker, speed=1.0)
                    cold = time.perf_counter() - began
                    warm = []
                    for _ in range(args.repeats):
                        began = time.perf_counter()
                        tts.generate(text, sid=speaker, speed=1.0)
                        warm.append(time.perf_counter() - began)
                    spent = statistics.median(warm)
                    if not len(audio.samples):
                        print(f"  threads {threads}  {language} {label:5s} speaker {speaker:3d}  no audio: the model cannot read this text")
                        continue
                    seconds = len(audio.samples) / audio.sample_rate
                    print(f"  threads {threads}  {language} {label:5s} speaker {speaker:3d}  {seconds:5.2f} s of speech in "
                          f"{spent:5.2f} s (first call {cold:5.2f} s)  RTF {spent / max(seconds, 1e-6):.3f}"
                          + (heard(asr, audio) if index == 0 else ""))
                    if index == 0:
                        sf.write(str(folder / f"{language}-{label}-speaker-{speaker:03d}.wav"), audio.samples, audio.sample_rate)
        del tts
    print(f"  peak resident memory {process.memory_info().peak_wset / 1e6:.0f} MB; samples in {folder}")


if __name__ == "__main__":
    main()
