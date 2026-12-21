"""Reply bench: which recogniser should hear the wearer's language while Listen's reply button is held?

Usage (from the app folder, the venv with sherpa_onnx and soundfile):
  .local/venv-tts/Scripts/python.exe scripts/reply-press-bench.py [--script family-en] [--show]
  .local/venv-tts/Scripts/python.exe scripts/reply-press-bench.py --wav SESSION.wav --presses 17.5-20.5,83.8-101

Listen for Chinese runs FireRedASR2, which decodes each utterance once. A press is one stretch of the wearer's
speech with a known start and end, so each line of a test conversation stands for one press: the line with 0.3 s
either side, over other people talking (Chinese lines from family-zh) at each SNR. The phone is in the wearer's
hand, so 20 and 10 dB bracket a table; there is no reverberation, which flatters every option equally.

- firered: the model Listen already has loaded, whole press.
- firered-4s: the same, cut every 4 s, as Listen cuts speech that never pauses.
- sv-en: SenseVoice fixed to English (the sentence pack every install has).
- sv-auto: SenseVoice detecting the language, as Speaker mode does.

With --wav there is no reference: every option's text is printed for reading. Recordings stay under .local/.
"""
import argparse
import importlib.util
from pathlib import Path
import time

import numpy as np
import soundfile as sf

ROOT = Path(__file__).resolve().parents[1]
RATE = 16000
CONVERSATIONS = ROOT / ".local" / "test-conversations"
OPTIONS = ["firered", "firered-4s", "sv-en", "sv-auto"]


def _bench():
    spec = importlib.util.spec_from_file_location("speaker_wer_bench", ROOT / "scripts" / "speaker-wer-bench.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def read(path: Path) -> np.ndarray:
    audio, rate = sf.read(str(path), dtype="float32", always_2d=True)
    # Session recordings hold the raw microphone first, then the copy after echo removal and gain, then other channels.
    samples = audio[:, 1 if audio.shape[1] > 1 else 0]
    if rate != RATE:
        times = np.arange(0, len(samples) / rate, 1 / RATE)
        samples = np.interp(times, np.arange(len(samples)) / rate, samples).astype(np.float32)
    return samples


def mixed(line: np.ndarray, talk: np.ndarray, snr: float | None, offset: int) -> np.ndarray:
    pad = np.zeros(int(0.3 * RATE), np.float32)
    press = np.concatenate([pad, line, pad])
    if snr is None:
        return press
    behind = np.take(talk, np.arange(offset, offset + len(press)), mode="wrap")
    gain = np.sqrt(np.mean(line ** 2) / max(np.mean(behind ** 2), 1e-12) / 10 ** (snr / 10))
    return (press + behind * gain).astype(np.float32)


def hear(recogniser, samples: np.ndarray, window: float) -> str:
    size = int(window * RATE) if window else len(samples)
    texts = []
    for start in range(0, len(samples), size):
        stream = recogniser.create_stream()
        stream.accept_waveform(RATE, samples[start:start + size])
        recogniser.decode_stream(stream)
        texts.append(stream.result.text.replace("<sil>", "").strip())
    return " ".join(text for text in texts if text)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--script", default="family-en", help="test conversation whose lines are the presses")
    parser.add_argument("--wav", type=Path, help="a recording to read instead; needs --presses")
    parser.add_argument("--presses", default="", help="from-to seconds, comma separated")
    parser.add_argument("--options", default=",".join(OPTIONS))
    parser.add_argument("--show", action="store_true")
    args = parser.parse_args()
    bench = _bench()
    scorer = bench._scorer()
    engines = {}

    def option_text(option: str, samples: np.ndarray) -> str:
        name = option.removesuffix("-4s")
        if name not in engines:
            engines[name] = bench.engine(name)
        return hear(engines[name], samples, 4.0 if option.endswith("-4s") else 0)

    if args.wav:
        samples = read(args.wav)
        for span in args.presses.split(","):
            start, end = (float(value) for value in span.split("-"))
            print(f"press {span}")
            for option in args.options.split(","):
                print(f"  {option}\t{option_text(option, samples[int(start * RATE):int(end * RATE)])}")
        return

    table = (CONVERSATIONS / f"{args.script}.tsv").read_text(encoding="utf-8").splitlines()[1:]
    references = [row.split("\t")[2] for row in table if row.strip()]
    lines = [read(CONVERSATIONS / f"{args.script}-lines" / f"{index:02d}.wav") for index in range(len(references))]
    talk = read(CONVERSATIONS / "family-zh-16k.wav")
    print("option\tSNR\tWER\tpresses with Chinese\tdecode s per press")
    for option in args.options.split(","):
        option_text(option, lines[0])  # load outside the timing
        for snr in (None, 20.0, 10.0):
            edits = total = chinese = 0
            began = time.perf_counter()
            heard = [option_text(option, mixed(line, talk, snr, index * 5 * RATE)) for index, line in enumerate(lines)]
            took = (time.perf_counter() - began) / len(lines)
            for reference, text in zip(references, heard):
                wrong, count = bench.word_error(reference, text, scorer)
                edits, total = edits + wrong, total + count
                chinese += any("\u4e00" <= character <= "\u9fff" for character in text)
                if args.show:
                    print(f"    {reference}\n      {text}")
            print(f"{option}\t{'clean' if snr is None else f'{snr:g} dB'}\t{100 * edits / total:.1f}%\t{chinese} of {len(lines)}\t{took:.2f}")


if __name__ == "__main__":
    main()
