"""Speaker mode, a phrase at a time: how soon each phrase is heard, what it costs, and what it breaks.

Speaker mode should play the wearer's English in Chinese while he is still talking. The cheap way is to
translate each phrase on its own as soon as it ends (at a comma or a short pause) and say it at once. This
translates the phrases from `PhrasePrompts.java` (the app's prompt, the two phrases before as context) and
compares them with the whole line translated once (the `baseline` rows of an agreement run on the same
lines, which used the same model, decoding and prompt).

Timing is a model, not a phone measurement. Every figure below is a constant here:
- SPEECH_WORDS_PER_S: the wearer's pace. shortcut: a typical rate, not measured on his recordings.
- COMMIT_COMMA_S: rolling recognition re-decodes every 0.5 s and releases a clause once two decodes
  agree past its comma (RollingRecognizer, RollingCommit), so about 0.75 s after the comma.
- COMMIT_END_S: at the end of a line, 0.3 s of silence (CONVERSATION_SILENCE) plus a 0.1 s decode.
- NPU time per call: NPU_FIXED_MS plus NPU_TOKEN_MS per output token (phone bench, 13/12/2026).
- SYNTH_S: time to the first audio of a system voice (VoicePing's 440 ms; not measured on the S24).
- Chinese audio length: SPOKEN_FIXED_S plus SPOKEN_CHAR_S per character, fitted to 76 Chinese playback
  start and end marks in the S24 recordings (14/12/2026).
Translation and playback each run one at a time, so a slow phrase delays the next.

Usage (from the app folder, the venv with llama-cpp-python, PYTHONIOENCODING=utf-8):
  java -cp CLASSES com.translater.translate.PhrasePrompts LINES.txt .local/bench/translator-device/NAME.prompts.tsv
  .local/venv-mt/Scripts/python.exe scripts/phrase-bench-desktop.py MODEL.gguf NAME AGREEMENT_ROWS.tsv
  .local/venv-mt/Scripts/python.exe scripts/phrase-bench-desktop.py MODEL.gguf NAME AGREEMENT_ROWS.tsv --rows ROWS.tsv
"""
import argparse
import re
import statistics
from datetime import datetime
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
FOLDER = ROOT / ".local" / "bench" / "translator-device"
TEMPLATE = "<｜hy_begin▁of▁sentence｜><｜hy_User｜>{prompt}<｜hy_Assistant｜>"
SPEECH_WORDS_PER_S = 2.5
COMMIT_COMMA_S = 0.75
COMMIT_END_S = 0.4
NPU_FIXED_MS = 94
NPU_TOKEN_MS = 53.7
SYNTH_S = 0.44
SPOKEN_FIXED_S = 0.49
SPOKEN_CHAR_S = 0.296
LINE_GAP_S = 0.6


def chars(text: str) -> int:
    return len(re.findall(r"[一-鿿0-9A-Za-z]", text))


def run(model: str, name: str) -> Path:
    from llama_cpp import Llama

    llm = Llama(model_path=model, n_ctx=2048, n_threads=4, seed=1, verbose=False, last_n_tokens_size=64)
    out = []
    for row in (FOLDER / f"{name}.prompts.tsv").read_text(encoding="utf-8").splitlines():
        line, index, count, upto, words, phrase, prompt = row.split("\t", 6)
        tokens = llm.tokenize(TEMPLATE.format(prompt=prompt.replace("\\n", "\n")).encode("utf-8"), add_bos=True, special=True)
        llm.reset()
        result = llm.create_completion(tokens, temperature=0.0, top_k=1, top_p=1.0, repeat_penalty=1.05, max_tokens=256)
        text = result["choices"][0]["text"].replace("\t", " ").replace("\n", " ").strip()
        out.append("\t".join([line, index, count, upto, words, str(result["usage"]["completion_tokens"]), phrase, text]))
        print(f"{line} {index}/{count} {text}", flush=True)
    path = FOLDER / f"{datetime.now().strftime('%Y-%m-%d-%H%M')}-{name}-desktop.tsv"
    path.write_text("line\tphrase\tphrases\tupto\twords\toutput_tokens\tsource\ttranslation\n" + "\n".join(out) + "\n", encoding="utf-8")
    return path


def npu(tokens: int) -> float:
    return (NPU_FIXED_MS + NPU_TOKEN_MS * tokens) / 1000


def simulate(pieces: list[tuple[float, float, int]], start: float, npu_free: float, audio_free: float):
    """pieces: (ready to translate, speech end, output tokens, Chinese characters). Returns delays and free times."""
    delays = []
    for ready, spoken_end, tokens, length in pieces:
        done = max(ready, npu_free) + npu(tokens)
        npu_free = done
        play = max(done + SYNTH_S, audio_free)
        audio_free = play + SPOKEN_FIXED_S + SPOKEN_CHAR_S * length
        delays.append(play - spoken_end)
    return delays, npu_free, audio_free


def summarise(rows_path: Path, agreement: Path) -> None:
    header, *body = rows_path.read_text(encoding="utf-8").splitlines()
    rows = [dict(zip(header.split("\t"), line.split("\t"))) for line in body if line]
    head, *rest = agreement.read_text(encoding="utf-8").splitlines()
    base = {r["line"]: r for r in (dict(zip(head.split("\t"), line.split("\t"))) for line in rest if line) if r["kind"] == "baseline"}
    lines = sorted({r["line"] for r in rows}, key=int)
    phrase_delays, line_delays, phrase_npu, line_npu, speech = [], [], 0.0, 0.0, 0.0
    tail_phrase, tail_line, split = [], [], 0
    stream = {"phrase": (0.0, 0.0, 0.0, []), "line": (0.0, 0.0, 0.0, [])}
    for number in lines:
        parts = [r for r in rows if r["line"] == number]
        words = int(parts[0]["words"])
        length_s = words / SPEECH_WORDS_PER_S
        speech += length_s
        split += len(parts) > 1
        pieces = []
        for r in parts:
            end = int(r["upto"]) / SPEECH_WORDS_PER_S
            last = r is parts[-1]
            pieces.append((end + (COMMIT_END_S if last else COMMIT_COMMA_S), end, int(r["output_tokens"]), chars(r["translation"])))
            phrase_npu += npu(int(r["output_tokens"]))
        whole = base[number]
        line_npu += npu(int(whole["output_tokens"]))
        whole_piece = [(length_s + COMMIT_END_S, length_s, int(whole["output_tokens"]), chars(whole["translation"]))]
        delays, _, audio_end = simulate(pieces, 0, 0, 0)
        phrase_delays += delays
        tail_phrase.append(audio_end - length_s)
        delays, _, audio_end = simulate(whole_piece, 0, 0, 0)
        line_delays += delays
        tail_line.append(audio_end - length_s)
        # The 30 scripted lines also run as one monologue, a line every LINE_GAP_S, to show any build-up.
        if int(number) <= 30:
            for kind, items in (("phrase", pieces), ("line", whole_piece)):
                clock, npu_free, audio_free, lags = stream[kind]
                shifted = [(ready + clock, end + clock, tokens, length) for ready, end, tokens, length in items]
                delays, npu_free, audio_free = simulate(shifted, clock, npu_free, audio_free)
                stream[kind] = (clock + length_s + LINE_GAP_S, npu_free, audio_free, lags + delays)
    q = lambda values, p: sorted(values)[min(len(values) - 1, int(p * len(values)))]
    print(rows_path.name)
    print(f"lines {len(lines)}, split into phrases {split}, phrases {len(rows)}")
    print(f"NPU time per line: phrases {phrase_npu / len(lines) * 1000:.0f} ms, whole line {line_npu / len(lines) * 1000:.0f} ms ({phrase_npu / line_npu:.2f} times); busy {phrase_npu / speech:.0%} against {line_npu / speech:.0%} of speech time")
    print(f"a piece starts playing after its words end, one line at a time: phrases median {statistics.median(phrase_delays):.1f} s (90th {q(phrase_delays, 0.9):.1f}), whole line median {statistics.median(line_delays):.1f} s (90th {q(line_delays, 0.9):.1f})")
    print(f"audio still playing after the line ends: phrases median {statistics.median(tail_phrase):.1f} s, whole line {statistics.median(tail_line):.1f} s")
    for kind in ("phrase", "line"):
        lags = stream[kind][3]
        print(f"30 scripted lines as one monologue, {kind}: start delay median {statistics.median(lags):.1f} s, 90th {q(lags, 0.9):.1f} s, last {lags[-1]:.1f} s")
    print("lines that changed:")
    for number in lines:
        parts = [r for r in rows if r["line"] == number]
        if len(parts) < 2:
            continue
        joined = "".join(r["translation"] for r in parts)
        if re.sub(r"\W", "", joined) != re.sub(r"\W", "", base[number]["translation"]):
            print(f"  {number}\t{' | '.join(r['source'] for r in parts)}\n  \tphrases: {' | '.join(r['translation'] for r in parts)}\n  \tline:    {base[number]['translation']}")


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("model")
    parser.add_argument("name")
    parser.add_argument("agreement")
    parser.add_argument("--rows")
    args = parser.parse_args()
    summarise(Path(args.rows) if args.rows else run(args.model, args.name), Path(args.agreement))


if __name__ == "__main__":
    main()
