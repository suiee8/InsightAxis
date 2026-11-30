import json
import sqlite3
import unittest

from phase12_seed import END, FINGERPRINT, HOLDOUT_START, START
from phase12_reference import closed_tail
from phase12_stats import aggregate, replay_metrics, replay_path, stored_replays


class StatisticsGate(unittest.TestCase):
    def test_selects_only_full_window_receipt_backed_replays(self):
        with sqlite3.connect(":memory:") as db:
            db.row_factory = sqlite3.Row
            db.execute("""CREATE TABLE replay_runs(
                         id, venue, symbol, timeframe, fingerprint, fee_bps, slippage_bps, last_ts, created_at, summary)""")
            summary = {"archive_verified": True, "pre_holdout": True, "full_window": True,
                       "provenance": {"resolution_first_ts": START, "resolution_last_ts": END - 86_400_000}}
            for name, last, extra, fp in [
                ("valid", END, {}, FINGERPRINT),
                ("holdout", HOLDOUT_START + 1, {}, FINGERPRINT),
                ("bounded", END, {"full_window": False}, FINGERPRINT),
                ("ungated", END, {"archive_verified": False}, FINGERPRINT),
                ("other-engine", END, {}, "changed"),
                ("bad-input-window", END, {"provenance": {"resolution_first_ts": START, "resolution_last_ts": END}}, FINGERPRINT),
            ]:
                db.execute("INSERT INTO replay_runs VALUES (?,?,?,?,?,?,?,?,?,?)",
                           (name, "binance", "ETH/USDT", "1d", fp, 10, 2, last, last, json.dumps(summary | extra)))
            self.assertEqual([row["id"] for row in stored_replays(db)], ["valid"])

    def test_sparse_groups_publish_counts_only(self):
        rows = [{"exit_ts": 2, "created_at": 1, "net_r": -0.3, "cost_r": 0.1}] * 29
        self.assertEqual(aggregate(rows), {"n": 29, "first": 1, "last": 2})
        self.assertIn("win_ci", aggregate(rows + [rows[0]]))

    def test_cost_path_reconciles_and_keeps_entry_regime(self):
        trades = [{"exit_ts": i + 2, "created_at": i + 1, "net_r": -0.25, "cost_r": 0.125, "regime": "bear"}
                  for i in range(30)]
        metrics = replay_metrics(trades, 0, 100)
        self.assertEqual(metrics["gross_mean_r"], -0.125)
        self.assertEqual(metrics["cost_mean_r"], 0.125)
        self.assertEqual(metrics["net_mean_ci"], [-0.25, -0.25])
        self.assertEqual(replay_metrics(trades[:29], 0, 100), {"n": 29})
        self.assertEqual(replay_path(trades, 0)[-1],
                         {"ts": 31, "gross": -3.75, "net": -7.5, "drawdown": -7.5, "regime": "bear"})

    def test_reference_gate_uses_only_contiguous_closed_candles_above_cutoff(self):
        data = {"ts": [0, 10, 20, 30, 40, 50], "o": [4] * 6, "h": [6] * 6,
                "l": [3, 3, 3, 7, 3, 3], "c": [5] * 6, "v": [1] * 6,
                "is_closed": [True, True, True, True, True, False]}
        self.assertEqual(closed_tail(data, 10, 20, 60).ts.tolist(), [40])


if __name__ == "__main__":
    unittest.main()
