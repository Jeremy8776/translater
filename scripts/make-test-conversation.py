"""Generate a natural-voice test conversation from a script file, for acoustic and replay tests.

Usage (from the app folder):
  python scripts/make-test-conversation.py [config/test-conversations/NAME.tsv] [--relaxed]

The script is tab-separated with columns speaker, voice, gap_s and text. gap_s is the pause before
the line; a negative value starts the line before the previous one ends, so people talk over each
other. --relaxed replaces every gap with 5 s for turn-taking tests. Without a script path, the
original four-voice dinner lines below are used.

Microsoft neural voices are used through edge-tts; only the scripted lines are sent to the service.
Writes to .local/test-conversations: NAME-24k.wav for speaker playback, NAME-16k.wav for the replay
bench and phone test input, and NAME.tsv with the actual start time of every line for scoring.
"""
import asyncio
import csv
import sys
import tempfile
from pathlib import Path

import edge_tts
import numpy as np
import soundfile as sf

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / ".local" / "test-conversations"
RATE = 24000

DEFAULT_LINES = [
    ("Xiaoxiao", "zh-CN-XiaoxiaoNeural", 5.0, "你来啦，快坐快坐，饭马上就好。"),
    ("Ryan", "en-GB-RyanNeural", 5.0, "Thank you, it smells amazing. What are we having tonight?"),
    ("Yunxi", "zh-CN-YunxiNeural", 5.0, "今天做了红烧肉，还有你上次说喜欢的饺子。"),
    ("Ava", "en-US-AvaNeural", 5.0, "I love dumplings. Did your mum make them by hand?"),
    ("Xiaoxiao", "zh-CN-XiaoxiaoNeural", 5.0, "对呀，她下午包了两个多小时呢。"),
    ("Ryan", "en-GB-RyanNeural", 5.0, "We are not leaving until half past four tomorrow, so there is no rush."),
    ("Yunxi", "zh-CN-YunxiNeural", 5.0, "他说十五还是五十？我没听清楚。"),
    ("Ava", "en-US-AvaNeural", 5.0, "Fifteen. I have already eaten, but I would like some tea."),
    ("Xiaoxiao", "zh-CN-XiaoxiaoNeural", 5.0, "好的，我去泡茶。周末我们一起去 shopping 吧。"),
    ("Yunxi", "zh-CN-YunxiNeural", 5.0, "不是明天，是后天。等他回来再吃饭。"),
]


async def synthesise(voice: str, text: str, path: Path, rate: str = "+0%") -> None:
    await edge_tts.Communicate(text, voice, rate=rate).save(str(path))


def speech_level(audio: np.ndarray, rate: int) -> float:
    """RMS over 20 ms frames within 30 dB of the loudest; a sample threshold only caught peaks after the level drop."""
    size = rate // 50
    frames = audio[:len(audio) // size * size].reshape(-1, size)
    energy = np.sqrt(np.mean(frames ** 2, axis=1))
    active = energy[energy > float(np.max(energy)) * 10 ** (-30 / 20)]
    return float(np.sqrt(np.mean(active ** 2))) if len(active) else 1e-3


def across_the_table(audio: np.ndarray, rate: int, snr_db: float = 15.0) -> np.ndarray:
    """Everyday speech as the phone hears it: soft consonants, room reverb, lower level, background noise.

    TTS lines are studio-clean and over-enunciated, which is why scripted tests scored well while real
    speech at normal cadence failed. Fixed seed, so runs are comparable.
    """
    generator = np.random.default_rng(7)
    spectrum = np.fft.rfft(audio)
    frequencies = np.fft.rfftfreq(len(audio), 1 / rate)
    spectrum *= 1 / np.sqrt(1 + (frequencies / 2500.0) ** 4)  # mumbled: consonant energy above 2.5 kHz rolls off
    tail = np.arange(int(0.4 * rate)) / rate
    impulse = generator.standard_normal(len(tail)) * np.exp(-tail / 0.12)
    impulse[0] = 1.0 / 0.3  # direct path stronger than the room
    spectrum *= np.fft.rfft(impulse, n=len(audio)) * 0.3
    speech = np.fft.irfft(spectrum, n=len(audio)).astype(np.float32)
    speech *= 10 ** (-10 / 20) * 0.99 / max(float(np.max(np.abs(speech))), 1e-6)
    level = speech_level(speech, rate)
    noise = np.fft.irfft(np.fft.rfft(generator.standard_normal(len(audio))) / np.sqrt(1 + frequencies / 300.0), n=len(audio))
    noise *= level * 10 ** (-snr_db / 20) / max(float(np.sqrt(np.mean(noise ** 2))), 1e-9)
    return (speech + noise).astype(np.float32)


def resample(audio: np.ndarray, rate: int, target: int) -> np.ndarray:
    times = np.arange(0, len(audio) / rate, 1 / target)
    return np.interp(times, np.arange(len(audio)) / rate, audio).astype(np.float32)


def load_script(path: Path) -> list[tuple[str, str, float, str]]:
    with path.open(encoding="utf-8") as handle:
        return [(row["speaker"], row["voice"], float(row["gap_s"]), row["text"]) for row in csv.DictReader(handle, delimiter="\t")]


def main() -> None:
    arguments = sys.argv[1:]
    relaxed = "--relaxed" in arguments
    # --casual: 30% faster speech, gaps of 0.4 s at most, and the across-the-table acoustic layer.
    casual = "--casual" in arguments
    paths = [Path(argument) for argument in arguments if not argument.startswith("--")]
    lines = load_script(paths[0]) if paths else DEFAULT_LINES
    name = (paths[0].stem if paths else "dinner-natural") + ("-relaxed" if relaxed else "") + ("-casual" if casual else "")
    OUT.mkdir(parents=True, exist_ok=True)

    placed: list[tuple[int, np.ndarray]] = []
    rows = ["start_s\tvoice\ttext"]
    cursor = 1.0  # seconds; where the previous line ended
    with tempfile.TemporaryDirectory() as temp:
        for index, (speaker, voice, gap, text) in enumerate(lines):
            mp3 = Path(temp) / f"{index}.mp3"
            asyncio.run(synthesise(voice, text, mp3, "+30%" if casual else "+0%"))
            audio, source_rate = sf.read(str(mp3), dtype="float32", always_2d=True)
            mono = audio[:, 0] if source_rate == RATE else resample(audio[:, 0], source_rate, RATE)
            wanted = 5.0 if relaxed else min(gap, 0.4) if casual else gap
            start = max(0.0, cursor + wanted) if index else cursor
            placed.append((int(start * RATE), mono))
            rows.append(f"{start:.2f}\t{voice}\t{text}")
            print(f"  {start:6.2f} s  {speaker:<8} {text}")
            cursor = max(cursor, start + len(mono) / RATE)

    conversation = np.zeros(int((cursor + 1.5) * RATE), dtype=np.float32)
    for offset, mono in placed:
        conversation[offset:offset + len(mono)] += mono
    if casual:
        # --snr=N sets how far the room noise sits below speech, in dB (default 15).
        snr = next((float(argument.split("=", 1)[1]) for argument in arguments if argument.startswith("--snr=")), 15.0)
        conversation = across_the_table(conversation, RATE, snr)
    peak = float(np.max(np.abs(conversation)))
    if peak > 0.99:
        conversation *= 0.99 / peak  # overlapping voices can sum past full scale
    sf.write(str(OUT / f"{name}-24k.wav"), conversation, RATE, subtype="PCM_16")
    sf.write(str(OUT / f"{name}-16k.wav"), resample(conversation, RATE, 16000), 16000, subtype="PCM_16")
    # Each line on its own, so a reactive trial can wait for the phone's translation before the next speaker.
    lines_dir = OUT / f"{name}-lines"
    lines_dir.mkdir(exist_ok=True)
    for index, (_, mono) in enumerate(placed):
        sf.write(str(lines_dir / f"{index:02d}.wav"), mono * (0.99 / peak if peak > 0.99 else 1.0), RATE, subtype="PCM_16")
    (OUT / f"{name}.tsv").write_text("\n".join(rows) + "\n", encoding="utf-8")
    print(f"{len(lines)} lines, {len(conversation) / RATE:.1f} s, written to {OUT} as {name}")


if __name__ == "__main__":
    main()
