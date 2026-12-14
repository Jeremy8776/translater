"""Pure parts of speaker-wer-bench.py. Run: python -m unittest scripts/test_speaker_wer_bench.py"""
import importlib.util
import unittest
from pathlib import Path

_SPEC = importlib.util.spec_from_file_location("speaker_wer_bench", Path(__file__).with_name("speaker-wer-bench.py"))
bench = importlib.util.module_from_spec(_SPEC)
_SPEC.loader.exec_module(bench)
RATE = bench.RATE


class MergeOverlap(unittest.TestCase):
    def test_removes_repeated_words(self):
        self.assertEqual(bench.merge_overlap("one large tea please", "Tea, please, and a scone"), "and a scone")

    def test_keeps_text_with_no_repeat(self):
        self.assertEqual(bench.merge_overlap("one large tea", "and a scone"), "and a scone")

    def test_prefers_longest_match(self):
        self.assertEqual(bench.merge_overlap("the cat the cat", "the cat sat"), "sat")

    def test_ignores_lone_punctuation(self):
        self.assertEqual(bench.merge_overlap("the queue for fresh.", ", the queue for fresh bread was"), "bread was")

    def test_empty_previous(self):
        self.assertEqual(bench.merge_overlap("", "hello there"), "hello there")


class Windows(unittest.TestCase):
    def test_short_utterance_is_one_window(self):
        self.assertEqual(bench.windows([(0, 5 * RATE)], 8, 1), [(0, 5 * RATE, False)])

    def test_long_utterance_cut_with_overlap(self):
        spans = bench.windows([(0, 20 * RATE)], 8, 1)
        self.assertEqual(spans, [(0, 8 * RATE, False), (7 * RATE, 16 * RATE, True), (15 * RATE, 20 * RATE, True)])

    def test_no_overlap(self):
        spans = bench.windows([(RATE, 10 * RATE)], 8, 0)
        self.assertEqual(spans, [(RATE, 9 * RATE, False), (9 * RATE, 10 * RATE, True)])


class WordError(unittest.TestCase):
    def test_counts_words_without_case_or_punctuation(self):
        self.assertEqual(bench.word_error("Two flat whites, please.", "two flat whites please"), (0, 4))

    def test_chinese_for_english_counts_against(self):
        edits, total = bench.word_error("hello there", "系女")
        self.assertEqual((edits, total), (2, 2))


if __name__ == "__main__":
    unittest.main()
