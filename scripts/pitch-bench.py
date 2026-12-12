"""Score PitchGender's male/female verdict on the labelled voices, clean and across the table.

Usage (from the app folder):
  python scripts/pitch-bench.py

Reproduces the table in docs/FLUID_INTERPRETATION.md so a change to the estimator is measured on the
same 14 voices rather than judged by ear. Prepares the audio exactly as the phone receives it (16 kHz
mono; PitchBench then halves to 8 kHz as RollingRecognizer does), runs the shipped Java, and scores
against the Azure voice names: zh-*-Yun*/Wan* are male, Xiao*/Hiu*/Hsiao* female.

The across-the-table layer is make_test_conversation.across_the_table with its fixed seed, the same
soft, reverberant, 15 dB SNR audio the recognition benches use.
"""
import importlib.util
import subprocess
import sys
import tempfile
from pathlib import Path

import numpy as np
import soundfile as sf

ROOT = Path(__file__).resolve().parent.parent
LINES = ROOT / ".local/test-conversations/voices-zh-lines"
LABELS = ROOT / "config/test-conversations/voices-zh.tsv"
RATE = 16000


def _across_the_table():
    spec = importlib.util.spec_from_file_location("maketc", ROOT / "scripts/make-test-conversation.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module.across_the_table


def gender_of(voice: str) -> str:
    """Azure's naming: Yun and Wan are men's voices, Xiao, Hiu and Hsiao women's."""
    name = voice.split("-")[-1]
    return "male" if name.startswith(("Yun", "Wan")) else "female"


def prepare(folder: Path, table: bool) -> list[Path]:
    """One 16 kHz mono WAV per labelled line, optionally as the phone hears it across a table."""
    room = _across_the_table()
    written = []
    for index, source in enumerate(sorted(LINES.glob("*.wav"))):
        audio, rate = sf.read(source, dtype="float32")
        if audio.ndim > 1:
            audio = audio.mean(axis=1)
        times = np.arange(0, len(audio) / rate, 1 / RATE)
        audio = np.interp(times, np.arange(len(audio)) / rate, audio).astype(np.float32)
        if table:
            audio = room(audio, RATE)
        path = folder / f"{index:02d}.wav"
        sf.write(path, np.clip(audio, -1, 1), RATE, subtype="PCM_16")
        written.append(path)
    return written



def controls(folder: Path) -> list[tuple[str, Path]]:
    """Sounds that are not a voice and must never be given one: a verdict here is someone's wrong voice.

    Room rumble is the noise shape make-test-conversation adds, which is loudest low down, exactly where
    a man's fundamental sits. The hum and the chord stand in for a fridge and for music under dialogue.
    """
    generator = np.random.default_rng(11)
    seconds, times = 2.0, np.arange(int(RATE * 2.0)) / RATE
    made = {
        "white-noise": generator.standard_normal(len(times)) * 0.05,
        "room-rumble": np.fft.irfft(np.fft.rfft(generator.standard_normal(len(times)))
                                    / np.sqrt(1 + np.fft.rfftfreq(len(times), 1 / RATE) / 300.0), n=len(times)) * 3,
        "mains-hum": 0.05 * np.sin(2 * np.pi * 50 * times) + 0.01 * generator.standard_normal(len(times)),
        "music-chord": 0.08 * sum(np.sin(2 * np.pi * hz * times) for hz in (196.0, 246.94, 293.66)),
    }
    written = []
    for name, audio in made.items():
        audio = np.asarray(audio, dtype=np.float32)
        audio = audio / max(float(np.max(np.abs(audio))), 1e-9) * 0.3
        path = folder / f"{name}.wav"
        sf.write(path, audio, RATE, subtype="PCM_16")
        written.append((name, path))
    return written


def estimates(classes: Path, paths: list[Path]) -> list[tuple[int, int, str, float]]:
    java = subprocess.run(["java", "-cp", str(classes), "com.translater.recognition.PitchBench", *map(str, paths)],
                          capture_output=True, text=True, check=True)
    rows = []
    for line in java.stdout.strip().splitlines():
        _, hz, frames, verdict, aperiodic = line.split("\t")
        rows.append((int(hz), int(frames), verdict, float(aperiodic)))
    return rows


def main() -> None:
    labels = [line.split("\t") for line in LABELS.read_text(encoding="utf-8").strip().splitlines()[1:]]
    wanted = [gender_of(row[1]) for row in labels]
    speakers = [row[0] for row in labels]
    if not LINES.is_dir():
        sys.exit(f"Render the labelled lines first; {LINES} is missing.")

    with tempfile.TemporaryDirectory() as temporary:
        classes = Path(temporary) / "classes"
        classes.mkdir()
        subprocess.run(["javac", "-encoding", "UTF-8", "-d", str(classes),
                        str(ROOT / "native/recognition/PitchGender.java"),
                        str(ROOT / "native/recognition/WavSource.java"),
                        str(ROOT / "scripts/PitchBench.java")], check=True)
        for table in (False, True):
            folder = Path(temporary) / ("table" if table else "clean")
            folder.mkdir()
            rows = estimates(classes, prepare(folder, table))
            right = sum(1 for row, want in zip(rows, wanted) if row[2] == want)
            wrong = sum(1 for row, want in zip(rows, wanted) if row[2] != "none" and row[2] != want)
            none = sum(1 for row in rows if row[2] == "none")
            print(f"\n{'voices-zh across the table' if table else 'voices-zh clean'}: "
                  f"{right} right, {wrong} wrong, {none} undecided, of {len(rows)}")
            for speaker, want, (hz, frames, verdict, aperiodic) in zip(speakers, wanted, rows):
                mark = "ok  " if verdict == want else ("MISS" if verdict != "none" else "----")
                print(f"  {mark} {speaker:<12} wanted {want:<6} got {verdict:<6} {hz:>4} Hz over {frames:>3} frames, aperiodicity {aperiodic:.3f}")

        checks = Path(temporary) / "controls"
        checks.mkdir()
        named = controls(checks)
        print()
        print("not a voice (any verdict here is someone's wrong voice)")
        for (name, _), (hz, frames, verdict, aperiodic) in zip(named, estimates(classes, [path for _, path in named])):
            mark = "ok  " if verdict == "none" else "MISS"
            print(f"  {mark} {name:<12} got {verdict:<6} {hz:>4} Hz over {frames:>3} frames, aperiodicity {aperiodic:.3f}")


if __name__ == "__main__":
    main()
