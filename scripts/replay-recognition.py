"""Replay bench: run phone recordings through the desktop recognizer.

Usage (from the app folder):
  python scripts/replay-recognition.py --pull
      Copy recordings from the phone into .local/recordings, then delete them from the phone.
  python scripts/replay-recognition.py .local/recordings/session-*.wav [--channel processed|raw]
      [--endpoint 0.8] [--threads 2] [--model DIR]

Channel 0 of an app recording is the microphone before gain and channel 1 is exactly what the
phone recognizer decoded. Recordings since 14/12/2026 have four channels: 2 is the second
microphone (silence unless a stereo setting was chosen) and 3 is the phone's own playback. Replaying channel 1 with the phone's settings should
reproduce the phone's results (compare with the .events.tsv beside the WAV), which is what makes
any other setting or model a fair comparison on identical audio.

Recordings are private conversation. They stay under .local/, which git ignores, and are never
uploaded by this script.
"""
import argparse
import csv
import json
import subprocess
import sys
import time
from pathlib import Path

import numpy as np
import sherpa_onnx
import soundfile as sf

ROOT = Path(__file__).resolve().parents[1]
MANIFEST = json.loads((ROOT / "config" / "recognition-model.json").read_text(encoding="utf-8"))
PHONE_DIR = "/sdcard/Android/data/com.translater.app/files/recordings"
LOCAL_DIR = ROOT / ".local" / "recordings"
RATE = 16000
CHUNK = 1600  # 100 ms, the phone's read size


def unfinished(wav: Path) -> bool:
    """
    The app writes the WAV sizes only when a recording closes, so a header still saying 0 bytes of
    data means the session is running or the app was killed. Fix the local copy's sizes from the
    file length so it can be replayed, and report it unfinished so the phone copy is kept.
    """
    with wav.open("r+b") as handle:
        header = handle.read(44)
        if len(header) < 44 or header[:4] != b"RIFF" or int.from_bytes(header[40:44], "little") != 0:
            return False
        length = wav.stat().st_size
        block = int.from_bytes(header[32:34], "little") or 1
        data = (length - 44) // block * block
        handle.seek(4); handle.write((36 + data).to_bytes(4, "little"))
        handle.seek(40); handle.write(data.to_bytes(4, "little"))
    return True


def pull() -> None:
    LOCAL_DIR.mkdir(parents=True, exist_ok=True)
    listing = subprocess.run(["adb", "shell", "ls", PHONE_DIR], capture_output=True, text=True)
    names = [name for name in listing.stdout.split() if name.endswith((".wav", ".tsv"))]
    for name in names:
        copied = subprocess.run(["adb", "pull", f"{PHONE_DIR}/{name}", str(LOCAL_DIR / name)], capture_output=True, text=True)
        if copied.returncode != 0:
            sys.exit(f"Pull failed for {name}; nothing was deleted from the phone for it. {copied.stderr.strip()}")
    # A session still writing keeps both its files on the phone; deleting them would lose the rest of it.
    open_sessions = {name[:-4] for name in names if name.endswith(".wav") and unfinished(LOCAL_DIR / name)}
    for name in names:
        if name.split(".")[0] not in open_sessions:
            subprocess.run(["adb", "shell", "rm", f"{PHONE_DIR}/{name}"], check=True)
    for session in sorted(open_sessions):
        print(f"{session}: still recording or ended abnormally; copied with sizes repaired, left on the phone.")
    print(f"{len(names)} files copied to {LOCAL_DIR}; {len(names) - 2 * len(open_sessions)} removed from the phone.")


def push(path: Path) -> None:
    """Convert any WAV to 16 kHz mono PCM16 and install it as the phone's test input."""
    audio, rate = sf.read(str(path), dtype="float32", always_2d=True)
    mono = audio[:, 0]
    if rate != RATE:
        times = np.arange(0, len(mono) / rate, 1 / RATE)
        mono = np.interp(times, np.arange(len(mono)) / rate, mono).astype(np.float32)
    staged = ROOT / ".local" / "test-input.wav"
    staged.parent.mkdir(parents=True, exist_ok=True)
    sf.write(str(staged), mono, RATE, subtype="PCM_16")
    target = "/sdcard/Android/data/com.translater.app/files/test-input"
    subprocess.run(["adb", "shell", "mkdir", "-p", target], check=True)
    subprocess.run(["adb", "push", str(staged), f"{target}/input.wav"], check=True, capture_output=True)
    print(f"Pushed {path.name} ({len(mono) / RATE:.1f} s) as the phone's test input.")


def recognizer(model: Path, endpoint: float, threads: int, ctc: Path | None = None) -> sherpa_onnx.OnlineRecognizer:
    if ctc is not None:
        # Candidate streaming Zipformer CTC models ship one model file plus tokens.
        onnx = next(iter(sorted(ctc.glob("*.onnx"))))
        return sherpa_onnx.OnlineRecognizer.from_zipformer2_ctc(
            tokens=str(ctc / "tokens.txt"), model=str(onnx),
            num_threads=threads, sample_rate=RATE, feature_dim=80, decoding_method="greedy_search",
            enable_endpoint_detection=True, rule1_min_trailing_silence=2.4,
            rule2_min_trailing_silence=endpoint, rule3_min_utterance_length=20.0,
        )
    # Mirrors RecognitionModel.load on the phone.
    return sherpa_onnx.OnlineRecognizer.from_transducer(
        tokens=str(model / "tokens.txt"),
        encoder=str(model / "encoder-epoch-99-avg-1.int8.onnx"),
        decoder=str(model / "decoder-epoch-99-avg-1.int8.onnx"),
        joiner=str(model / "joiner-epoch-99-avg-1.int8.onnx"),
        num_threads=threads, sample_rate=RATE, feature_dim=80, decoding_method="greedy_search",
        enable_endpoint_detection=True, rule1_min_trailing_silence=2.4,
        rule2_min_trailing_silence=endpoint, rule3_min_utterance_length=20.0,
    )


def write_events(path: Path | None, finals: list[tuple[float, str]], source: Path) -> None:
    """Finals as an events file beside a copy of the recording, so score-conversation.py can score them."""
    if path is None:
        return
    path.parent.mkdir(parents=True, exist_ok=True)
    lines = ["ms\ttype\tvalue"] + [f"{int(at * 1000)}\tfinal\t{text}" for at, text in finals]
    path.write_text("\n".join(lines) + "\n", encoding="utf-8")
    wav = path.with_name(path.name.replace(".events.tsv", ".wav"))
    if wav.resolve() != source.resolve():
        wav.write_bytes(source.read_bytes())


def sentence_engine(directory: Path, threads: int, qwen3: bool, hotwords: str) -> sherpa_onnx.OfflineRecognizer:
    """SenseVoice, or Qwen3-ASR (sherpa-onnx int8 package) for the dialect comparison; both decode whole VAD phrases."""
    if qwen3:
        return sherpa_onnx.OfflineRecognizer.from_qwen3_asr(
            conv_frontend=str(directory / "conv_frontend.onnx"), encoder=str(directory / "encoder.int8.onnx"),
            decoder=str(directory / "decoder.int8.onnx"), tokenizer=str(directory / "tokenizer"),
            num_threads=threads, hotwords=hotwords)
    onnx = next(iter(sorted(directory.glob("model*.onnx"))))
    return sherpa_onnx.OfflineRecognizer.from_sense_voice(
        model=str(onnx), tokens=str(directory / "tokens.txt"), num_threads=threads, use_itn=True, language="auto")


def replay_sense_voice(wav: Path, channel: str, threads: int, directory: Path, events_out: Path | None = None, qwen3: bool = False, hotwords: str = "") -> None:
    """Simulated streaming: Silero VAD cuts phrases, a sentence model decodes each one when it ends."""
    audio, rate = sf.read(str(wav), dtype="float32", always_2d=True)
    samples = audio[:, 1 if channel == "processed" and audio.shape[1] > 1 else 0]
    engine = sentence_engine(directory, threads, qwen3, hotwords)
    config = sherpa_onnx.VadModelConfig()
    config.silero_vad.model = str(ROOT / ".local" / "candidate-models" / "silero_vad.onnx")
    config.silero_vad.threshold = 0.5
    config.silero_vad.min_silence_duration = 0.4
    config.silero_vad.min_speech_duration = 0.25
    config.silero_vad.max_speech_duration = 12
    config.sample_rate = RATE
    vad = sherpa_onnx.VoiceActivityDetector(config, buffer_size_in_seconds=120)
    window = config.silero_vad.window_size
    print(f"\n{wav.name}: {len(samples) / RATE:.1f} s, channel {channel}, {'Qwen3-ASR' if qwen3 else 'SenseVoice'} + VAD")
    started, finals, decode_seconds = time.perf_counter(), 0, 0.0
    collected: list[tuple[float, str]] = []

    def drain(at: float) -> None:
        nonlocal finals, decode_seconds
        while not vad.empty():
            segment = vad.front
            began = time.perf_counter()
            stream = engine.create_stream()
            stream.accept_waveform(RATE, segment.samples)
            engine.decode_stream(stream)
            decode_seconds += time.perf_counter() - began
            end = (segment.start + len(segment.samples)) / RATE
            finals += 1
            print(f"  {end:7.2f} s  final  {stream.result.text}   (emitted at {at:.2f} s)")
            if stream.result.text.strip():
                collected.append((at, stream.result.text.strip()))
            vad.pop()

    for offset in range(0, len(samples) - window + 1, window):
        vad.accept_waveform(samples[offset:offset + window])
        drain((offset + window) / RATE)
    vad.flush()
    drain(len(samples) / RATE)
    elapsed = time.perf_counter() - started
    print(f"  replay: {finals} finals, decode {decode_seconds:.2f} s, RTF {elapsed / max(len(samples) / RATE, 1e-6):.3f}")
    write_events(events_out, collected, wav)


def phone_events(wav: Path) -> dict:
    events = wav.parent / (wav.stem + ".events.tsv")
    if not events.exists():
        return {}
    counts = {"partial": 0, "final": 0}
    with events.open(encoding="utf-8") as handle:
        for row in csv.DictReader(handle, delimiter="\t"):
            if row["type"] in counts:
                counts[row["type"]] += 1
    return counts


def replay(wav: Path, channel: str, endpoint: float, threads: int, model: Path, ctc: Path | None = None, new_stream: bool = False, events_out: Path | None = None) -> None:
    audio, rate = sf.read(str(wav), dtype="float32", always_2d=True)
    if rate != RATE:
        sys.exit(f"{wav.name}: expected {RATE} Hz, found {rate} Hz")
    samples = audio[:, 1 if channel == "processed" and audio.shape[1] > 1 else 0]
    engine = recognizer(model, endpoint, threads, ctc)
    stream = engine.create_stream()
    previous, partials, finals, first_partial = "", 0, 0, None
    collected: list[tuple[float, str]] = []
    level = 20 * np.log10(max(float(np.sqrt(np.mean(samples ** 2))), 1e-6))
    print(f"\n{wav.name}: {len(samples) / RATE:.1f} s, channel {channel}, mean level {level:.0f} dBFS, endpoint {endpoint} s")
    started = time.perf_counter()
    for offset in range(0, len(samples), CHUNK):
        stream.accept_waveform(RATE, samples[offset:offset + CHUNK])
        while engine.is_ready(stream):
            engine.decode_stream(stream)
        text = engine.get_result(stream)
        at = min(offset + CHUNK, len(samples)) / RATE
        if text and text != previous:
            partials += 1
            first_partial = first_partial if first_partial is not None else at
        if engine.is_endpoint(stream):
            if text:
                finals += 1
                print(f"  {at:7.2f} s  final  {text}")
                collected.append((at, text))
            if new_stream:
                # A reset stream stopped producing output for 47 s on a phone recording; a fresh one did not.
                stream = engine.create_stream()
            else:
                engine.reset(stream)
            previous = ""
        else:
            previous = text
    stream.accept_waveform(RATE, np.zeros(RATE // 2, dtype=np.float32))
    stream.input_finished()
    while engine.is_ready(stream):
        engine.decode_stream(stream)
    if engine.get_result(stream):
        finals += 1
        print(f"  {len(samples) / RATE:7.2f} s  final  {engine.get_result(stream)}")
    elapsed = time.perf_counter() - started
    first = "none" if first_partial is None else f"{first_partial:.2f} s"
    print(f"  replay: {partials} partials, {finals} finals, first partial at {first}, RTF {elapsed / max(len(samples) / RATE, 1e-6):.3f}")
    phone = phone_events(wav)
    if phone:
        print(f"  phone:  {phone['partial']} partials, {phone['final']} finals")
    write_events(events_out, collected, wav)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("files", nargs="*", type=Path)
    parser.add_argument("--pull", action="store_true")
    parser.add_argument("--channel", choices=["processed", "raw"], default="processed")
    parser.add_argument("--endpoint", type=float, default=0.8)
    parser.add_argument("--threads", type=int, default=2)
    parser.add_argument("--model", type=Path, default=ROOT / ".local" / "recognition-models" / MANIFEST["id"])
    parser.add_argument("--ctc", type=Path, help="streaming Zipformer CTC candidate directory instead of the pinned model")
    parser.add_argument("--events-out", help="write finals to this .events.tsv (with a copy of the WAV beside it) for score-conversation.py")
    parser.add_argument("--new-stream-on-endpoint", action="store_true", help="create a new stream at each endpoint instead of resetting it")
    parser.add_argument("--sense-voice", type=Path, help="SenseVoice model directory, decoded per VAD phrase (simulated streaming)")
    parser.add_argument("--push", type=Path, help="install a WAV as the phone's test input (Developer tools > Test recording)")
    parser.add_argument("--qwen3-asr", type=Path, help="Qwen3-ASR sherpa-onnx directory, decoded per VAD phrase like --sense-voice")
    parser.add_argument("--hotwords", default="", help="Qwen3-ASR hotwords, for example family names and kinship terms")
    args = parser.parse_args()
    if args.push:
        push(args.push)
        return
    if args.pull:
        pull()
    for wav in args.files:
        events_out = Path(args.events_out) if args.events_out else None
        if args.qwen3_asr:
            replay_sense_voice(wav, args.channel, args.threads, args.qwen3_asr, events_out, qwen3=True, hotwords=args.hotwords)
        elif args.sense_voice:
            replay_sense_voice(wav, args.channel, args.threads, args.sense_voice, events_out)
        else:
            replay(wav, args.channel, args.endpoint, args.threads, args.model, args.ctc, args.new_stream_on_endpoint, events_out)
    if not args.pull and not args.files:
        parser.print_help()


if __name__ == "__main__":
    main()
