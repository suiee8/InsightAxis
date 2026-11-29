import json
import sqlite3
import unittest

from phase12_seed import END, FINGERPRINT, HOLDOUT_START, START
from phase12_stats import aggregate, stored_replays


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


if __name__ == "__main__":
    unittest.main()
