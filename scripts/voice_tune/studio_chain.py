"""Studio chain for the training audio: what a mix engineer does to a voice-over, applied to every clip.

  .local/venv-tts/Scripts/python scripts/voice_tune/studio_chain.py --kept kept-v2.jsonl --out audio24-v3 \
      --kept-out kept-v3.jsonl [--limit 8] [--workers 4]

Why: the F2 training audio sounds fine to the ear, but its pauses carry breath and room noise about 34 dB
below the speech (Xiaolin's are 78 dB below). The fine-tuned model learns those pauses and the 16 kHz
vocoder renders them as a robotic, roomy hiss. A model trained on dry clips with silent pauses should
speak dry, with nothing to change on the phone.

Chain, in order:
1. DPDFNet (48 kHz, sherpa-onnx) removes noise and room tail.
2. ffmpeg: high-pass 70 Hz, -2 dB at 250 Hz (boxiness), +2.5 dB at 4 kHz (presence), de-esser, gentle
   2.5:1 compression.
3. Pause gate: Silero VAD marks speech; outside speech (plus 60 ms either side) the clip fades to true
   silence with 20 ms raised-cosine ramps. Leading and trailing silence trimmed to 120 ms.
4. Level: speech frames normalised to -20 dBFS RMS, peaks held under -1 dBFS.

Invariant: the text and token IDs of each kept line do not change, only its audio.
"""
import argparse
import json
import subprocess
import sys
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

import numpy as np
import soundfile as sf

ROOT = Path(__file__).resolve().parents[2]
WORK = ROOT / ".local" / "voice-tune"
MODELS = ROOT / ".local" / "candidate-models"
DPDF = MODELS / "speech-enhancement" / "dpdfnet2_48khz_hr.onnx"
VAD = MODELS / "silero_vad.onnx"
OUT_RATE = 24000
FFMPEG_CHAIN = ("highpass=f=70,equalizer=f=250:t=o:w=1:g=-2,equalizer=f=4000:t=o:w=1:g=2.5,"
                "deesser=i=0.4,acompressor=threshold=-20dB:ratio=2.5:attack=8:release=120:makeup=1.5")
PAD, FADE, EDGE = 0.06, 0.02, 0.12  # seconds
TARGET_RMS_DB, PEAK_DB = -20.0, -1.0

_STATE = {}


def find_ffmpeg() -> str:
    import shutil
    found = shutil.which("ffmpeg")
    if found:
        return found
    for candidate in Path.home().glob("Documents/ffmpeg-*/bin/ffmpeg.exe"):
        return str(candidate)
    raise SystemExit("ffmpeg not found")


def _tools():
    if not _STATE:
        import sherpa_onnx
        _STATE["dpdf"] = sherpa_onnx.OfflineSpeechDenoiser(sherpa_onnx.OfflineSpeechDenoiserConfig(
            model=sherpa_onnx.OfflineSpeechDenoiserModelConfig(
                dpdfnet=sherpa_onnx.OfflineSpeechDenoiserDpdfNetModelConfig(model=str(DPDF)), num_threads=2)))
        _STATE["vad_config"] = sherpa_onnx.VadModelConfig(
            silero_vad=sherpa_onnx.SileroVadModelConfig(model=str(VAD), threshold=0.5, min_silence_duration=0.08,
                                                        min_speech_duration=0.05),
            sample_rate=16000, num_threads=1)
        _STATE["ffmpeg"] = find_ffmpeg()
    return _STATE


def ffmpeg(x: np.ndarray, rate: int, out_rate: int, chain: str = "anull") -> np.ndarray:
    """Float32 mono through an ffmpeg filter chain and resampler, in memory."""
    raw = subprocess.run([_tools()["ffmpeg"], "-v", "error", "-f", "f32le", "-ar", str(rate), "-ac", "1", "-i", "-",
                          "-af", f"{chain},aresample={out_rate}:filter_size=64:cutoff=0.95", "-f", "f32le", "-"],
                         input=np.ascontiguousarray(x, dtype=np.float32).tobytes(), capture_output=True, check=True).stdout
    return np.frombuffer(raw, dtype=np.float32).copy()


def resample(x: np.ndarray, src: int, dst: int) -> np.ndarray:
    return x if src == dst else ffmpeg(x, src, dst)


def speech_spans(x16: np.ndarray) -> list[tuple[float, float]]:
    import sherpa_onnx
    vad = sherpa_onnx.VoiceActivityDetector(_tools()["vad_config"], buffer_size_in_seconds=60)
    window = 512
    for i in range(0, len(x16), window):
        chunk = x16[i:i + window]
        if len(chunk) < window:
            chunk = np.pad(chunk, (0, window - len(chunk)))
        vad.accept_waveform(chunk)
    vad.flush()
    spans = []
    while not vad.empty():
        seg = vad.front
        spans.append((seg.start / 16000, (seg.start + len(seg.samples)) / 16000))
        vad.pop()
    return spans


def gate_envelope(n: int, rate: int, spans: list[tuple[float, float]], pad=PAD, fade=FADE) -> np.ndarray:
    """1 inside speech (spans widened by pad), 0 outside, raised-cosine ramps of `fade` seconds."""
    env = np.zeros(n, dtype=np.float32)
    ramp = max(1, int(fade * rate))
    rise = 0.5 - 0.5 * np.cos(np.linspace(0, np.pi, ramp, dtype=np.float32))
    for start, end in spans:
        a, b = max(0, int((start - pad) * rate)), min(n, int((end + pad) * rate))
        if b <= a:
            continue
        piece = np.ones(b - a, dtype=np.float32)
        k = min(ramp, (b - a) // 2)
        piece[:k] = rise[:k] if k == ramp else rise[np.linspace(0, ramp - 1, k).astype(int)]
        piece[len(piece) - k:] = piece[:k][::-1]
        env[a:b] = np.maximum(env[a:b], piece)
    return env


def trim(x: np.ndarray, env: np.ndarray, rate: int, edge=EDGE) -> np.ndarray:
    live = np.flatnonzero(env > 0)
    if not len(live):
        return x
    a, b = max(0, live[0] - int(edge * rate)), min(len(x), live[-1] + int(edge * rate))
    return x[a:b]


def level(x: np.ndarray, env: np.ndarray) -> np.ndarray:
    speech = x[env > 0.99]
    rms = np.sqrt(np.mean(speech ** 2)) if len(speech) else np.sqrt(np.mean(x ** 2))
    x = x * (10 ** (TARGET_RMS_DB / 20) / max(rms, 1e-9))
    peak = np.max(np.abs(x))
    limit = 10 ** (PEAK_DB / 20)
    return x * (limit / peak) if peak > limit else x


def process(src: Path, dst: Path) -> None:
    tools = _tools()
    x, rate = sf.read(str(src), dtype="float32", always_2d=True)
    x = x.mean(1)
    clean = tools["dpdf"](resample(x, rate, 48000), 48000)
    x48 = np.array(clean.samples, dtype=np.float32)
    y = ffmpeg(x48, clean.sample_rate, OUT_RATE, FFMPEG_CHAIN)
    env = gate_envelope(len(y), OUT_RATE, speech_spans(resample(y, OUT_RATE, 16000)))
    y = level(y * env, env)
    y, env = trim(y, env, OUT_RATE), trim(env, env, OUT_RATE)
    dst.parent.mkdir(parents=True, exist_ok=True)
    sf.write(str(dst), y, OUT_RATE, subtype="PCM_16")


def _job(args):
    row, out_dir = args
    src = ROOT / row["wav"]
    dst = out_dir / Path(row["wav"].replace("\\", "/")).name
    if not dst.exists():
        process(src, dst)
    return dict(row, wav=str(dst.relative_to(ROOT)))


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--kept", default="kept-v2.jsonl")
    parser.add_argument("--out", default="audio24-v3")
    parser.add_argument("--kept-out", default="kept-v3.jsonl")
    parser.add_argument("--limit", type=int, default=0)
    parser.add_argument("--workers", type=int, default=4)
    args = parser.parse_args()
    rows = [json.loads(line) for line in (WORK / args.kept).read_text(encoding="utf-8").splitlines()]
    if args.limit:
        rows = rows[: args.limit]
    out_dir = WORK / args.out
    done = []
    with ProcessPoolExecutor(args.workers) as pool:
        for i, row in enumerate(pool.map(_job, [(r, out_dir) for r in rows], chunksize=8), 1):
            done.append(row)
            if i % 200 == 0:
                print(f"{i}/{len(rows)}", flush=True)
    (WORK / args.kept_out).write_text("\n".join(json.dumps(r, ensure_ascii=False) for r in done) + "\n", encoding="utf-8")
    print(f"done: {len(done)} clips in {out_dir}", flush=True)


if __name__ == "__main__":
    sys.exit(main())
