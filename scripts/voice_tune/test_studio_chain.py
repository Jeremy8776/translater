"""Pure parts of studio_chain.py. Run: .local/venv-tts/Scripts/python -m unittest scripts/voice_tune/test_studio_chain.py"""
import sys
import unittest
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
import studio_chain as chain  # noqa: E402

RATE = 1000


class GateEnvelope(unittest.TestCase):
    def test_silent_outside_speech_and_open_inside(self):
        env = chain.gate_envelope(3000, RATE, [(1.0, 2.0)], pad=0.0, fade=0.02)
        self.assertEqual(env[:1000].max(), 0.0)
        self.assertEqual(env[2000:].max(), 0.0)
        self.assertTrue(np.all(env[1020:1980] == 1.0))

    def test_ramps_are_smooth(self):
        env = chain.gate_envelope(3000, RATE, [(1.0, 2.0)], pad=0.0, fade=0.05)
        self.assertLess(np.abs(np.diff(env)).max(), 0.05)

    def test_pad_widens_span(self):
        env = chain.gate_envelope(3000, RATE, [(1.0, 2.0)], pad=0.1, fade=0.01)
        self.assertGreater(env[950], 0.99)

    def test_tiny_span_does_not_break(self):
        env = chain.gate_envelope(100, RATE, [(0.05, 0.052)], pad=0.0, fade=0.02)
        self.assertLessEqual(env.max(), 1.0)


class LevelAndTrim(unittest.TestCase):
    def test_speech_rms_reaches_target(self):
        x = np.full(1000, 0.5, dtype=np.float32)
        x[::2] = -0.5
        y = chain.level(x, np.ones(1000, dtype=np.float32))
        self.assertAlmostEqual(20 * np.log10(np.sqrt(np.mean(y ** 2))), chain.TARGET_RMS_DB, places=3)

    def test_peak_is_limited(self):
        x = np.full(1000, 0.001, dtype=np.float32)
        x[500] = 1.0
        y = chain.level(x, np.ones(1000, dtype=np.float32))
        self.assertLessEqual(np.abs(y).max(), 10 ** (chain.PEAK_DB / 20) + 1e-6)

    def test_trim_keeps_edge(self):
        env = np.zeros(3000, dtype=np.float32)
        env[1000:2000] = 1
        self.assertEqual(len(chain.trim(np.arange(3000), env, RATE, edge=0.1)), 1199)


if __name__ == "__main__":
    unittest.main()
