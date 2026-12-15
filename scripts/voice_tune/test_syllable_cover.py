"""Checks for syllable_cover.py: .local/venv-tts/Scripts/python scripts/voice_tune/test_syllable_cover.py"""
import sys
from collections import Counter
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import syllable_cover  # noqa: E402

WORDS = syllable_cover.load_lexicon(["先 xian1", "洗 xi3", "手 shou3", "洗手 xi3 shou3", "好 hao3", "了 le5"])


def test_segment_prefers_longest_word_and_skips_punctuation():
    assert syllable_cover.segment("先洗手，好了。", WORDS, 2) == ["xian1", "xi3", "shou3", "hao3", "le5"]


def test_weights_only_tokens_under_floor_and_unseen_boosted():
    seen = Counter({"hao3": 50, "xi3": 3})
    everyday = Counter({"hao3": 100, "xi3": 20, "xian1": 20})
    worth = syllable_cover.weights(seen, everyday)
    assert "hao3" not in worth
    assert worth["xian1"] == worth["xi3"] * syllable_cover.UNSEEN_BOOST


def test_gain_stops_at_need():
    need, worth = {"xi3": 1}, {"xi3": 1.0}
    assert syllable_cover.gain(["xi3", "xi3"], need, worth, {("xi3", "xi3")}) == 1.0


def test_pick_covers_rare_token_first_and_uses_up_need():
    seen = Counter({"hao3": 50, "le5": 50})
    everyday = Counter({"hao3": 100, "le5": 100, "xian1": 30})
    pairs = {("hao3", "le5")}
    candidates = [("好了", ["hao3", "le5"]), ("先", ["xian1"]), ("先好", ["xian1", "hao3"])]
    picked = syllable_cover.pick(candidates, seen, pairs, everyday, 3)
    assert picked[0] in ("先", "先好")
    assert "好了" not in picked  # nothing left to gain from it


if __name__ == "__main__":
    test_segment_prefers_longest_word_and_skips_punctuation()
    test_weights_only_tokens_under_floor_and_unseen_boosted()
    test_gain_stops_at_need()
    test_pick_covers_rare_token_first_and_uses_up_need()
    print("ok")
