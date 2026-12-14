"""Pure parts of features24.py. Run: .local/venv-gpu/Scripts/python -m unittest scripts/voice_tune/test_features24.py"""
import math
import sys
import unittest
from pathlib import Path

import numpy as np
import torch

sys.path.insert(0, str(Path(__file__).resolve().parent))
import features24 as f24  # noqa: E402


def fake_state() -> dict:
    g = torch.Generator().manual_seed(0)
    r = lambda *shape: torch.randn(*shape, generator=g)  # noqa: E731
    return {
        "encoder.proj_m.weight": r(80, 192, 1), "encoder.proj_m.bias": r(80),
        "decoder.estimator.final_proj.weight": r(80, 256, 1), "decoder.estimator.final_proj.bias": r(80),
        "decoder.estimator.down_blocks.0.0.block1.block.0.weight": r(256, 160, 3),
        "decoder.estimator.down_blocks.0.0.res_conv.weight": r(256, 160, 1),
        "decoder.estimator.time_mlp.linear_1.weight": r(1024, 160),
        "encoder.proj_w.proj.bias": torch.tensor([0.5]), "untouched": r(3),
    }


class BandMap(unittest.TestCase):
    def test_rows_are_weights_that_sum_to_one(self):
        a = f24.band_map()
        self.assertEqual(a.shape, (100, 80))
        self.assertTrue(np.all(a >= 0))
        np.testing.assert_allclose(a.sum(1), 1.0, atol=1e-6)

    def test_bands_above_8khz_copy_the_top_old_band(self):
        a = f24.band_map()
        above = f24._centres(100, 12000) > f24._centres(80, 8000)[-1]
        self.assertTrue(above.any())
        np.testing.assert_allclose(a[above, -1], 1.0)

    def test_new_band_points_at_the_old_band_of_the_same_frequency(self):
        a = f24.band_map()
        old, new = f24._centres(80, 8000), f24._centres(100, 12000)
        for j in (5, 20, 50):  # band 0 (about 20 Hz) sits below the old band 0 and is clamped
            estimate = a[j] @ old
            self.assertLess(abs(estimate - new[j]) / new[j], 0.05)


class Widen(unittest.TestCase):
    def test_shapes_and_untouched_keys(self):
        out = f24.widen_state(fake_state())
        self.assertEqual(tuple(out["encoder.proj_m.weight"].shape), (100, 192, 1))
        self.assertEqual(tuple(out["decoder.estimator.final_proj.bias"].shape), (100,))
        self.assertEqual(tuple(out["decoder.estimator.down_blocks.0.0.block1.block.0.weight"].shape), (256, 200, 3))
        self.assertEqual(tuple(out["decoder.estimator.time_mlp.linear_1.weight"].shape), (1024, 200))
        self.assertTrue(torch.equal(out["untouched"], fake_state()["untouched"]))

    def test_durations_start_one_and_a_half_times_longer(self):
        out = f24.widen_state(fake_state())
        self.assertAlmostEqual(math.exp(out["encoder.proj_w.proj.bias"].item() - 0.5), 1.5, places=5)

    def test_input_layer_sees_the_same_signal_through_the_new_bands(self):
        """A smooth old mel, interpolated to the new bands, gives about the same first-layer output."""
        state = fake_state()
        out = f24.widen_state(state)
        old = torch.linspace(-4, 0, 80).repeat(2)  # cat(x, mu), smooth across bands
        a = torch.from_numpy(f24.band_map())
        new = torch.cat([a @ old[:80], a @ old[80:]])
        key = "decoder.estimator.down_blocks.0.0.res_conv.weight"
        before = state[key][:, :, 0] @ old
        after = out[key][:, :, 0] @ new
        self.assertLess(((after - before).norm() / before.norm()).item(), 0.15)


if __name__ == "__main__":
    unittest.main()
