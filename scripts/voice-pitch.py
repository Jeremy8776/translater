"""Median voice pitch of each rendered voice sample, so male and female voices are measured, not guessed.

Usage (from the app folder):
  python scripts/voice-pitch.py .local/voice-probe

Android reports no gender for a voice and rates every one of them "very high", so the developer probe renders one
sentence per installed voice (OfflineSpeechModule) and this measures them. Pitch is the median of per-frame
autocorrelation estimates over voiced frames only, which is what PitchGender does natively on the phone.
"""
import sys
from pathlib import Path

import numpy as np
import soundfile as sf

MIN_HZ, MAX_HZ = 70, 400


def median_pitch(samples: np.ndarray, rate: int) -> tuple[float, int]:
    frame = int(rate * 0.04)
    step = frame // 2
    level = float(np.sqrt(np.mean(samples ** 2))) or 1e-9
    pitches = []
    for start in range(0, max(len(samples) - frame, 0), step):
        window = samples[start:start + frame]
        if np.sqrt(np.mean(window ** 2)) < level * 0.5:
            continue  # unvoiced or quiet, as PitchGender skips
        window = window - window.mean()
        correlation = np.correlate(window, window, mode="full")[frame - 1:]
        lo, hi = rate // MAX_HZ, min(rate // MIN_HZ, len(correlation) - 1)
        if hi <= lo:
            continue
        lag = int(np.argmax(correlation[lo:hi])) + lo
        if correlation[lag] > 0.3 * correlation[0]:
            pitches.append(rate / lag)
    return (float(np.median(pitches)) if pitches else 0.0), len(pitches)


def main() -> None:
    folder = Path(sys.argv[1] if len(sys.argv) > 1 else ".local/voice-probe")
    for wav in sorted(folder.glob("*.wav")):
        audio, rate = sf.read(str(wav), dtype="float32", always_2d=True)
        hz, frames = median_pitch(audio[:, 0], rate)
        print(f"{wav.stem:28s} {hz:6.0f} Hz over {frames:3d} voiced frames")


if __name__ == "__main__":
    main()
