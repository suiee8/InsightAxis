"""Offline unit checks for the Stage A interface, with no performance evaluation."""

from stage import *
import unittest, tempfile


class Boundaries(unittest.TestCase):
    def test_units(self):
        test_thresholds()

    def test_release(self):
        x = pd.DataFrame(
            dict(
                known=[11, 20, 25],
                end=[10, 19, 9],
                log_change=[1.0, 2.0, 3.0],
                usable=True,
            )
        )
        np.testing.assert_allclose(
            asof(available(x), np.array([10, 11, 20, 25, 4339, 4340])),
            [np.nan, 1.0, 2.0, 2.0, 2.0, np.nan],
            equal_nan=True,
        )

    def test_registry(self):
        prev = pd.read_csv("../phase5h/registry.csv")
        with tempfile.TemporaryDirectory() as t:
            p = Path(t) / "unit.csv"
            ledger = reserve(prev, pd.DataFrame([{"rule": "unit only"}]), p)
            with self.assertRaises(FileExistsError):
                reserve(prev, pd.DataFrame([{"rule": "unit only"}]), p)
            with self.assertRaises(AssertionError):
                finish(ledger, 844, 1.0, np.zeros(19999))
            self.assertEqual(len(ledger), 844)
            self.assertEqual(ledger.iloc[-1].shuffles, 20000)
            self.assertEqual(ledger.iloc[-1].status, "registered")


if __name__ == "__main__":
    unittest.main()
