"""Checks for split_pieces.spans: where each sherpa piece is cut from a training line."""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from split_pieces import TAIL, spans  # noqa: E402

RATE, HOP = 24000, 256


def test_short_pause_kept_whole_and_long_pause_capped():
    # tokens: a b , | c d .   frames: 10 10 20 | 10 10 5   (the comma's pause is 20 frames, about 213 ms)
    frames, total = [10, 10, 20, 10, 10, 5], 65 * HOP
    (b0, e0), (b1, e1) = spans(frames, [3, 3], RATE, total)
    assert (b0, e0) == (0, 40 * HOP)
    assert (b1, e1) == (40 * HOP, total)
    # a 100-frame pause (about 1.07 s) keeps only TAIL of it
    (_, e0), (b1, _) = spans([10, 10, 100, 10, 10, 5], [3, 3], RATE, 145 * HOP)
    assert e0 == 20 * HOP + int(TAIL * RATE)
    assert b1 == 120 * HOP


def test_three_pieces_cover_the_tokens_in_order():
    frames = [5] * 9
    got = spans(frames, [3, 2, 4], RATE, 45 * HOP)
    assert [b for b, _ in got] == [0, 15 * HOP, 25 * HOP]
    assert got[-1][1] == 45 * HOP


if __name__ == "__main__":
    test_short_pause_kept_whole_and_long_pause_capped()
    test_three_pieces_cover_the_tokens_in_order()
    print("ok")
