"""Regression tests on timing, prior-only forecasts and execution."""

import unittest

import numpy as np
import pandas as pd

from replay import b, decide, regime, settle
from score import interval, price


class Boundaries(unittest.TestCase):
    def test_gap(self):
        for h in b.H:
            b.release(100, 160 + h, h)
            with self.assertRaises(ValueError):
                b.release(100, 159 + h, h)

    def test_settlement(self):
        frame = pd.DataFrame(
            dict(
                y=[0, 0, 1],
                ret=[0, 4, 18],
                barrier=[18, 18, 18],
                funding=[2, -1, np.nan],
                tie=[True, False, False],
                timeout=[False, True, False],
            )
        )
        for side, pay in [(1, [-32, -7, 0]), (-1, [-28, -17, 0])]:
            net, priced, _ = price(frame.assign(action=side), "action")
            np.testing.assert_array_equal(net, pay)
            np.testing.assert_array_equal(priced, [True, True, False])
        book = np.zeros((1, 4, 6))
        settle(book, np.zeros((1, 3), int), frame, np.arange(3)[None, :])
        np.testing.assert_allclose(book[0, 0], [3, 1, 4 / 18, 1, 1, 2])

    def test_no_current_outcome_input(self):
        # Same observable state and different future settlements must agree at issue.
        p = np.array([[[0.1, 0.1, 0.8], [0.1, 0.8, 0.1], [0.2, 0.4, 0.4]]])
        x = np.ones((3, 6))
        x[1, 1:3] = -1
        barrier = np.full(3, 50.0)
        group = regime(np.array([[100.0, 99.0, 99.0]]), x, barrier)
        np.testing.assert_array_equal(group, [[3, 0, 1]])
        book = np.zeros((1, 4, 6))
        results = []
        for sign in [1, -1]:
            state = book.copy()
            snapshot = decide(p, group, barrier, state)
            obs = pd.DataFrame(
                dict(
                    y=[sign] * 3,
                    ret=sign * barrier,
                    barrier=barrier,
                    funding=[sign] * 3,
                    tie=False,
                    timeout=False,
                )
            )
            settle(state, group, obs, np.arange(3)[None, :])
            results.append(snapshot)
        for a, c in zip(*results):
            np.testing.assert_array_equal(a, c)
        np.testing.assert_array_equal(results[0][0], [[1, -1, 0]])
        self.assertTrue(np.isnan(interval(np.array([1.0, np.nan]))).all())


if __name__ == "__main__":
    unittest.main()
