"""What Listen hears while the phone says a reply aloud: phrases from real S24 recordings, for reply-echo-bench.mjs.

Usage (from the app folder, the venv with sherpa_onnx and soundfile):
  .local/venv-tts/Scripts/python.exe scripts/reply-echo-bench.py OUT.json SESSION.wav [SESSION.wav ...]
  node scripts/reply-echo-bench.mjs OUT.json

Needs 4-channel recordings of a session that played Chinese on the phone speaker (Face to face or Speaker). Each
channel (raw: the microphone; processed: after the echo canceller and gain) goes through Listen's own cutting: a
0.5 s pause, a 4 s window cut at a quiet moment, FireRedASR2 once per piece. English playback would be in the
headphones in Listen, so those stretches are silenced. shortcut: Silero hears the audio itself, not the phone's
GTCRN copy; add it if detection, rather than echo, ever decides a result here.
"""
import importlib.util
import json
import sys
from pathlib import Path

import numpy as np
import soundfile as sf

ROOT = Path(__file__).resolve().parents[1]
RATE = 16000


def _bench():
    spec = importlib.util.spec_from_file_location("speaker_wer_bench", ROOT / "scripts" / "speaker-wer-bench.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def playbacks(events: Path) -> list[dict]:
    """Every playback that finished: language, text and ms from the start of the recording."""
    begun, done = {}, []
    for line in events.read_text(encoding="utf-8", errors="replace").splitlines()[1:]:
        fields = line.split("\t", 2)
        if len(fields) < 3 or fields[1] != "playback":
            continue
        parts = fields[2].split("|")
        if parts[0] == "start" and len(parts) > 3:
            begun[parts[1]] = (int(fields[0]), parts[2], parts[3])
        elif parts[0] == "end" and len(parts) == 2 and parts[1] in begun:
            start, language, text = begun.pop(parts[1])
            done.append({"from": start, "to": int(fields[0]), "language": language, "text": text})
    return done


def pieces(samples: np.ndarray, spans: list[tuple[int, int]]) -> list[tuple[int, int]]:
    """Cut speech longer than 4 s at the quietest 0.1 s of the last 1.2 s, as DecodeWindow does."""
    out = []
    for start, end in spans:
        while end - start > 4 * RATE:
            limit = start + 4 * RATE
            hops = range(limit - int(1.2 * RATE), limit - RATE // 10, RATE // 40)
            cut = min(hops, key=lambda at: float(np.sum(samples[at:at + RATE // 10] ** 2))) + RATE // 20
            out.append((start, cut))
            start = cut
        out.append((start, end))
    return out


def main() -> None:
    bench = _bench()
    recogniser = bench.engine("firered")
    sessions = []
    for name in sys.argv[2:]:
        wav = Path(name)
        audio, _ = sf.read(str(wav), dtype="float32", always_2d=True)
        played = playbacks(wav.with_name(wav.name.replace(".wav", ".events.tsv")))
        session = {"name": wav.stem, "replies": [item for item in played if item["language"].startswith("zh")]}
        for channel, index in (("raw", 0), ("processed", 1)):
            samples = audio[:, index].copy()
            for item in played:
                if not item["language"].startswith("zh"):
                    samples[item["from"] * 16:(item["to"] + 300) * 16] = 0
            phrases = []
            for start, end in pieces(samples, bench.speech_spans(samples, 0.5)):
                stream = recogniser.create_stream()
                stream.accept_waveform(RATE, samples[start:end])
                recogniser.decode_stream(stream)
                text = stream.result.text.replace("<sil>", "").strip()
                if text:
                    phrases.append({"from": start // 16, "to": end // 16, "text": text})
            session[channel] = phrases
        sessions.append(session)
    Path(sys.argv[1]).write_text(json.dumps(sessions, ensure_ascii=False), encoding="utf-8")


if __name__ == "__main__":
    main()
