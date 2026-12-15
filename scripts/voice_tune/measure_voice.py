"""Measure an exported voice the way the phone runs it: sherpa-onnx 2.0.2, many draws, no listening.

  .local/venv-tts/Scripts/python scripts/voice_tune/measure_voice.py \
      .local/candidate-models/tts/matcha-jeremy-zh-24k [--vocoder FILE] [--renders 5] [--lines FILE] [--save DIR]

For every line, --renders draws (the noise differs per call, so one draw proves little):
- syllable error: SenseVoice reads the render back, compared as toneless pinyin (filter_audio.py's rule);
- likeness: CAM++ cosine between the render and his own clip;
- joins: for lines sherpa speaks in pieces, the silent gaps (under -40 dB of the line's peak, 40 ms and over).
Lines default to the bench lines (text/test-tokens.jsonl). Prints one row per line and a total; --save keeps
the first render of each line as DIR/NN.wav for a listening page. Rendering a line stands alone, so the 先洗手
check is just --lines with that line, --renders 10 and --show.

--wavs DIR scores renders made elsewhere (diagnose_voice.py: DIR/NN-R.wav) instead of rendering; model is then
ignored and may be given as any path.
"""
import argparse
import json
import sys
from pathlib import Path

import numpy as np
import sherpa_onnx
import soundfile as sf

sys.path.insert(0, str(Path(__file__).resolve().parent))
from filter_audio import ASR, edit_distance, syllables  # noqa: E402

ROOT = Path(__file__).resolve().parents[2]
WORK = ROOT / ".local" / "voice-tune"
SPEAKER = ROOT / ".local" / "speaker-models" / "campplus-zh-en" / "3dspeaker_speech_campplus_sv_zh_en_16k-common_advanced.onnx"
CLIP = ROOT / ".local" / "voice-clips" / "jeremy-enhanced-48k.wav"


def build(folder: Path, vocoder: Path) -> sherpa_onnx.OfflineTts:
    rules = ",".join(str(folder / name) for name in ("date-zh.fst", "number-zh.fst", "phone-zh.fst"))
    config = sherpa_onnx.OfflineTtsModelConfig(matcha=sherpa_onnx.OfflineTtsMatchaModelConfig(
        acoustic_model=str(folder / "model-steps-3.onnx"), vocoder=str(vocoder), tokens=str(folder / "tokens.txt"),
        lexicon=str(folder / "lexicon.txt")), num_threads=4)
    return sherpa_onnx.OfflineTts(sherpa_onnx.OfflineTtsConfig(model=config, rule_fsts=rules))


def embed(extractor, audio: np.ndarray, rate: int) -> np.ndarray:
    stream = extractor.create_stream()
    stream.accept_waveform(rate, audio)
    stream.input_finished()
    vector = np.array(extractor.compute(stream))
    return vector / np.linalg.norm(vector)


def gaps(audio: np.ndarray, rate: int) -> list[int]:
    """Silent gaps inside the speech, in ms (10 ms frames under -40 dB of the peak, 4 or more in a row)."""
    hop = rate // 100
    frames = np.array([np.sqrt(np.mean(audio[i:i + hop] ** 2)) + 1e-9 for i in range(0, len(audio) - hop, hop)])
    db = 20 * np.log10(frames / frames.max())
    loud = np.flatnonzero(db > -40)
    if len(loud) < 2:
        return []
    quiet = db[loud[0]:loud[-1]] <= -40
    out, run = [], 0
    for flag in list(quiet) + [False]:
        if flag:
            run += 1
        elif run:
            if run >= 4:
                out.append(run * 10)
            run = 0
    return out


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("model", type=Path)
    parser.add_argument("--vocoder", type=Path, default=None)
    parser.add_argument("--renders", type=int, default=5)
    parser.add_argument("--lines", type=Path, default=None, help="Text lines, one per row (default: bench lines)")
    parser.add_argument("--save", type=Path, default=None)
    parser.add_argument("--speed", type=float, default=1.0)
    parser.add_argument("--show", action="store_true", help="Print what SenseVoice heard in every render")
    parser.add_argument("--wavs", type=Path, default=None, help="Score DIR/NN-R.wav instead of rendering")
    args = parser.parse_args()
    vocoder = args.vocoder or args.model / "vocos-24khz-jeremy.onnx"
    if args.lines:
        texts = [t.strip() for t in args.lines.read_text(encoding="utf-8").splitlines() if t.strip()]
    else:
        texts = [json.loads(t)["text"] for t in (WORK / "text" / "test-tokens.jsonl").read_text(encoding="utf-8").splitlines()]
    tts = None if args.wavs else build(args.model, vocoder)
    asr = sherpa_onnx.OfflineRecognizer.from_sense_voice(model=str(next(ASR.glob("*.onnx"))), tokens=str(ASR / "tokens.txt"),
                                                         language="zh", use_itn=False, num_threads=8)
    extractor = sherpa_onnx.SpeakerEmbeddingExtractor(sherpa_onnx.SpeakerEmbeddingExtractorConfig(model=str(SPEAKER), num_threads=4))
    clip, clip_rate = sf.read(str(CLIP), dtype="float32")
    own = embed(extractor, clip if clip.ndim == 1 else clip.mean(axis=1), clip_rate)
    if args.save:
        args.save.mkdir(parents=True, exist_ok=True)
    errors, wanted, likes = 0, 0, []
    for number, text in enumerate(texts):
        want = syllables(text)
        line_errors, line_likes, joins, heard_first = 0, [], [], ""
        for draw in range(args.renders):
            if args.wavs:
                audio, rate = sf.read(str(args.wavs / f"{number:02d}-{draw}.wav"), dtype="float32")
            else:
                made = tts.generate(text, sid=0, speed=args.speed)
                audio, rate = np.array(made.samples, dtype=np.float32), made.sample_rate
            if args.save and draw == 0:
                sf.write(str(args.save / f"{number:02d}.wav"), audio, rate)
            stream = asr.create_stream()
            stream.accept_waveform(rate, audio)
            asr.decode_stream(stream)
            heard = stream.result.text.strip()
            heard_first = heard_first or heard
            if args.show:
                print(f"    {draw}: {heard}", flush=True)
            line_errors += edit_distance(want, syllables(heard))
            line_likes.append(float(embed(extractor, audio, rate) @ own))
            joins.extend(gaps(audio, rate))
        errors += line_errors
        wanted += len(want) * args.renders
        likes.extend(line_likes)
        rate = line_errors / max(len(want) * args.renders, 1)
        joined = f"  gaps {min(joins)}-{max(joins)} ms" if joins else ""
        print(f"{number:02d}  error {rate:5.1%}  likeness {np.mean(line_likes):.2f}{joined}  {text}  heard {heard_first}", flush=True)
    print(f"total: syllable error {errors / max(wanted, 1):.1%} over {len(texts)} lines x {args.renders}, "
          f"likeness {np.mean(likes):.2f} ({min(likes):.2f} to {max(likes):.2f})", flush=True)


if __name__ == "__main__":
    main()
