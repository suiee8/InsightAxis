"""Run the full InsightAxis Binance import from the repository root."""

import argparse
import json
import os
import shutil
import sys
from collections import Counter
from concurrent.futures import FIRST_COMPLETED, ProcessPoolExecutor, wait
from datetime import date
from multiprocessing import get_context
from pathlib import Path

# Each worker already runs in its own process. Limit its internal Polars pool.
os.environ.setdefault("POLARS_MAX_THREADS", "1")
sys.path.insert(0, str(Path.cwd() / "scripts" / "evidence"))

import duckdb
from binance_import import CORE, DATASETS, FORMAT, OTHER, bind_views, import_partition, partitions

GIB = 1024 ** 3
RESERVE = 15 * GIB
CREATE_ARCHIVES = """CREATE TABLE IF NOT EXISTS archives (
    key VARCHAR PRIMARY KEY, format INTEGER, symbol VARCHAR, market VARCHAR, dataset VARCHAR,
    timeframe VARCHAR, date_start DATE, date_end DATE, url VARCHAR, status VARCHAR, report JSON
)"""


def import_one(root, partition):
    # Only the coordinator writes the persistent database. Partition keys are disjoint.
    with duckdb.connect(config={"threads": "1"}) as scratch_db:
        scratch_db.execute(CREATE_ARCHIVES)
        import_partition(scratch_db, root, partition)
        return scratch_db.execute("SELECT * FROM archives").fetchone()


def pending_partitions(db, root, plan, counts):
    saved = dict(
        db.execute("SELECT key, report FROM archives WHERE status = 'imported'").fetchall()
    )
    for partition in plan:
        if partition.key in saved:
            receipt = json.loads(saved[partition.key])
            files = (root / "parquet" / partition.key).glob("*.parquet")
            if sorted(file.name for file in files) == sorted(receipt["parquet_sha256"]):
                counts["resumed"] += 1
                continue
            # A receipt with missing outputs must not survive a retry.
            db.execute("DELETE FROM archives WHERE key = ?", [partition.key])
        yield partition


def run(db, root, plan, workers):
    counts = Counter()
    pending = iter(pending_partitions(db, root, plan, counts))
    active = {}
    stopped = False
    exhausted = False
    with ProcessPoolExecutor(max_workers=workers, mp_context=get_context("spawn")) as pool:
        while True:
            while not stopped and not exhausted and len(active) < workers:
                partition = next(pending, None)
                if partition is None:
                    exhausted = True
                    break
                if shutil.disk_usage(root).free < RESERVE:
                    print("Less than 15 GiB available. Finishing in-flight partitions and stopping.", file=sys.stderr)
                    stopped = True
                    break
                active[pool.submit(import_one, root, partition)] = partition.key
            if not active:
                break
            finished, _ = wait(active, return_when=FIRST_COMPLETED)
            for future in finished:
                key = active.pop(future)
                try:
                    receipt = future.result()
                except Exception as exc:
                    counts["failed"] += 1
                    print(f"{key}: {exc}", file=sys.stderr)
                    stopped = True
                    continue
                db.execute("INSERT OR REPLACE INTO archives VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)", receipt)
                status = receipt[9]
                counts[status] += 1
                print(f"[{sum(counts.values())}/{len(plan)}] {key}: {status}")
    print(json.dumps(dict(counts), sort_keys=True))
    return int(stopped)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", required=True, type=Path)
    parser.add_argument("--workers", type=int, default=min(4, max(1, (os.cpu_count() or 2) // 2)))
    args = parser.parse_args()
    if args.workers < 1:
        parser.error("--workers must be positive")

    root = args.root.resolve()
    root.mkdir(parents=True, exist_ok=True)
    plan = [
        partition
        for dataset in ("klines", "fundingRate", "metrics", "aggTrades")
        if dataset in DATASETS
        for partition in partitions(date(2021, 10, 1), date(2026, 1, 1), CORE + OTHER,
                                    ("spot", "um"), (dataset,), None)
    ]
    with duckdb.connect(str(root / "history.duckdb"), config={"memory_limit": "512MB", "threads": "2"}) as db:
        db.execute(CREATE_ARCHIVES)
        if db.execute("SELECT 1 FROM archives WHERE format <> ? LIMIT 1", [FORMAT]).fetchone():
            parser.error("choose a new --root for this receipt format")
        staging = root / ".staging"
        staging.mkdir(exist_ok=True)
        for orphan in staging.glob("archive-*"):
            if orphan.is_dir() and not orphan.is_symlink():
                shutil.rmtree(orphan)
        print(f"Importing {len(plan)} partitions with {args.workers} workers into {root}")
        try:
            return run(db, root, plan, args.workers)
        finally:
            bind_views(db, root)


if __name__ == "__main__":
    raise SystemExit(main())
