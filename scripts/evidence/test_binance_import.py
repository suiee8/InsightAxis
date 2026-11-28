import hashlib
import json
from datetime import date
from pathlib import Path
from zipfile import ZipFile

import binance_import as importer
import duckdb
import pytest
from audit_import import audit


def test_paths_and_supported_scope():
    begin, end = date(2025, 1, 1), date(2025, 2, 1)
    plan = list(
        importer.partitions(
            begin, end, ("BTCUSDT", "SOLUSDT"), ("spot", "um"), importer.DATASETS, None
        )
    )
    assert sum(p.symbol == "SOLUSDT" for p in plan) == 2
    assert not any(p.dataset == "liquidationSnapshot" for p in plan)
    assert plan[1].url.endswith(
        "/spot/monthly/klines/BTCUSDT/4h/BTCUSDT-4h-2025-01.zip"
    )
    assert any(
        p.url.endswith(
            "/um/monthly/fundingRate/BTCUSDT/BTCUSDT-fundingRate-2025-01.zip"
        )
        for p in plan
    )
    assert any(
        p.url.endswith("/um/daily/metrics/BTCUSDT/BTCUSDT-metrics-2025-01-01.zip")
        for p in plan
    )


def test_microseconds_quality_flags_and_no_fill(tmp_path):
    start = date(2025, 1, 1)
    part = importer.Partition(
        "BTCUSDT", "spot", "klines", "1h", start, date(2025, 2, 1)
    )
    t = importer.epoch_ms(start) * 1000

    def line(ts, close):
        return f"{ts},100,101,99,{close},10,{ts + 3_599_999_999},1000,2,6,600,0\n"

    archive = tmp_path / "bars.zip"
    output = tmp_path / "bars"
    output.mkdir()
    with ZipFile(archive, "w") as zipped:
        zipped.writestr(
            "bars.csv",
            line(t, 100)
            + line(t + 7_200_000_000, 100)
            + line(t + 7_200_000_000, 100)
            + line(t + 3_600_000_000, "NaN"),
        )
    report = importer.convert(archive, output, part)
    assert report["rows"] == 3
    assert report["flags"]["missing_intervals"] == 1
    assert report["flags"]["duplicate_timestamps"] == 1
    assert report["flags"]["malformed_rows"] == 1
    assert report["first"] == t // 1000
    assert report["last"] == t // 1000 + 7_200_000


@pytest.mark.parametrize(
    (
        "partition_start",
        "archive_open",
        "archive_close",
        "rest_open_ms",
        "rest_close_ms",
    ),
    [
        (
            date(2024, 12, 1),
            "1735686000000",
            "1735689599999",
            1735686000000,
            1735689599999,
        ),
        (
            date(2025, 1, 1),
            "1735689600000000",
            "1735693199999999",
            1735689600000,
            1735693199999,
        ),
    ],
)
def test_spot_timestamp_unit_cutover_matches_rest_fixtures(
    partition_start, archive_open, archive_close, rest_open_ms, rest_close_ms
):
    open_us = importer.timestamp_us(archive_open, True, partition_start)
    close_us = importer.timestamp_us(archive_close, True, partition_start)
    assert open_us // 1000 == rest_open_ms
    assert close_us // 1000 == rest_close_ms


def test_funding_scientific_notation_preserves_the_raw_value(tmp_path):
    start = date(2022, 10, 1)
    partition = importer.Partition(
        "BTCUSDT", "um", "fundingRate", "none", start, date(2022, 11, 1)
    )
    archive = tmp_path / "funding.zip"
    output = tmp_path / "funding"
    output.mkdir()
    with ZipFile(archive, "w") as zipped:
        zipped.writestr(
            "funding.csv",
            "calc_time,funding_interval_hours,last_funding_rate\n"
            "1666828800009,8,1.3E-7\n"
            "1666857600000,8,-1.3e-20\n"
            "1666886400000,8,1e+400\n",
        )
    report = importer.convert(archive, output, partition)
    assert report["rows"] == 2
    assert report["flags"]["malformed_rows"] == 1
    assert report["flags"]["precision_over_18_places"] == 1
    with duckdb.connect() as db:
        rates = db.execute(
            "SELECT rate FROM read_parquet(?) ORDER BY ts", [str(output / "*.parquet")]
        ).fetchall()
    assert [row[0] for row in rates] == pytest.approx([1.3e-7, -1.3e-20], abs=0)


def test_funding_timestamp_jitter_respects_the_schedule_tolerance(tmp_path):
    start = date(2025, 3, 1)
    partition = importer.Partition(
        "BTCUSDT", "um", "fundingRate", "none", start, date(2025, 4, 1)
    )
    first = importer.epoch_ms(start)
    interval = 8 * importer.STEPS["1h"]
    timestamps = (first, first + interval + 30_000, first + 3 * interval + 60_000)
    archive = tmp_path / "funding-jitter.zip"
    output = tmp_path / "funding-jitter"
    output.mkdir()
    with ZipFile(archive, "w") as zipped:
        zipped.writestr(
            "funding.csv",
            "calc_time,funding_interval_hours,last_funding_rate\n"
            + "".join(f"{timestamp},8,0.0001\n" for timestamp in timestamps),
        )

    report = importer.convert(archive, output, partition)

    assert report["flags"]["missing_intervals"] == 1
    assert report["flags"].get("timestamp_reversals", 0) == 0


def test_metrics_gap_counts_use_sorted_timestamps_without_reordering_source_rows(tmp_path):
    start = date(2025, 3, 1)
    partition = importer.Partition(
        "BTCUSDT", "um", "metrics", "none", start, date(2025, 3, 2)
    )
    archive = tmp_path / "metrics.zip"
    output = tmp_path / "metrics"
    output.mkdir()
    with ZipFile(archive, "w") as zipped:
        zipped.writestr(
            "metrics.csv",
            "create_time,symbol,open_interest,open_interest_value,"
            "top_trader_count_ratio,top_trader_sum_ratio,trader_count_ratio,"
            "taker_volume_ratio\n"
            "2025-03-01 00:10:00,BTCUSDT,1,1,1,1,1,1\n"
            "2025-03-01 00:00:00,BTCUSDT,1,1,1,1,1,1\n"
            "2025-03-01 00:05:00,BTCUSDT,1,1,1,1,1,1\n"
            "2025-03-01 00:15:00,BTCUSDT,1,1,1,1,1,1\n"
            "2025-03-01 00:05:00,BTCUSDT,1,1,1,1,1,1\n",
        )

    report = importer.convert(archive, output, partition)

    assert report["flags"]["timestamp_reversals"] == 2
    assert report["flags"]["duplicate_timestamps"] == 1
    assert report["flags"]["missing_intervals"] == 0
    assert report["first"] == importer.epoch_ms(start)
    assert report["last"] == importer.epoch_ms(start) + 15 * 60_000
    assert report["flags"]["missing_partition_edges"] == 284


def test_import_resume_checksum_flow_and_audit(tmp_path, monkeypatch, capsys):
    start = date(2025, 1, 1)
    t = importer.epoch_ms(start) * 1000
    archive = tmp_path / "kline.zip"
    with ZipFile(archive, "w") as zipped:
        contents = ""
        for i in range(4):
            ts = t + i * 3_600_000_000
            contents += f"{ts},100,101,99,100,10,{ts + 3_599_999_999},1000,2,6,600,0\n"
        zipped.writestr("klines.csv", contents)
    agg = tmp_path / "agg.zip"
    with ZipFile(agg, "w") as zipped:
        # Gap in hourly coverage (third hour), and fourth hour deliberately mismatched.
        zipped.writestr(
            "agg.csv",
            f"1,100,6,10,10,{t + 1},false,true\n"
            f"2,100,4,11,11,{t + 2},true,true\n"
            f"3,100,6,12,12,{t + 3_600_000_001},false,true\n"
            f"4,100,4,13,13,{t + 3_600_000_002},true,true\n"
            f"5,100,10,14,14,{t + 10_800_000_001},false,true\n",
        )
    root = tmp_path / "data"
    attempts = []

    def fetch(url, destination):
        attempts.append(url)
        source = agg if "aggTrades" in url else archive
        if "aggTrades" in url and "2025-01-01" not in url:
            return False
        payload = source.read_bytes()
        if url.endswith(".CHECKSUM"):
            checksum = hashlib.sha256(payload).hexdigest()
            destination.write_text(checksum + "  bundled.zip", encoding="utf-8")
        else:
            destination.write_bytes(payload)
        return True

    monkeypatch.setattr(importer, "fetch", fetch)
    args = [
        "binance_import.py",
        "--root",
        str(root),
        "--start",
        "2025-01-01",
        "--end",
        "2025-02-01",
        "--symbol",
        "BTCUSDT",
        "--market",
        "spot",
        "--dataset",
        "aggTrades",
    ]
    monkeypatch.setattr("sys.argv", args)
    assert importer.main() == 0
    assert json.loads(capsys.readouterr().out.splitlines()[-1]) == {
        "imported": 1,
        "missing": 30,
    }
    with duckdb.connect(str(root / "history.duckdb")) as db:
        p = importer.Partition(
            "BTCUSDT", "spot", "klines", "1h", start, date(2025, 2, 1)
        )
        assert importer.import_partition(db, root, p) == "imported"
        attempts.clear()
        assert importer.import_partition(db, root, p) == "resumed"
        assert not attempts
        importer.bind_views(db, root)
        assert db.execute(
            "SELECT matched, delta, cvd FROM volume_flow ORDER BY ts"
        ).fetchall() == [
            (True, 2, 2),
            (True, 2, 4),
            (False, None, None),
            (False, None, None),
        ]
        record = audit(db, start, date(2025, 2, 1), None)
        assert record["volume_reconciliation"][0]["matched"] == 2
        assert record["volume_reconciliation"][0]["mismatched"] == 1
        assert record["volume_reconciliation"][0]["incomplete"] == 1
        checked = audit(
            db, start, date(2025, 2, 1), None, parquet_root=root / "parquet"
        )
        assert checked["partition_summary"]["parquet_verified"] == 2
        assert checked["partition_summary"]["checksums_verified"] == 2

        candle_shard = root / "parquet" / p.key / "part-00000.parquet"
        trade_shard = next((root / "parquet" / "aggTrades").rglob("part-00000.parquet"))
        trade_shard.unlink()
        candle_shard.write_bytes(b"wrong bytes under the expected filename")
        checked = audit(
            db, start, date(2025, 2, 1), None, parquet_root=root / "parquet"
        )
        summary = checked["partition_summary"]
        assert summary["imported"] == summary["checksums_verified"] == 2
        assert summary["parquet_corrupt"] == summary["parquet_unavailable"] == 1
        assert checked["volume_reconciliation_status"] == "blocked_parquet_integrity"
        issues = [
            issue for group in checked["coverage"] for issue in group["parquet_issues"]
        ]
        assert {i["status"] for i in issues} == {"corrupt", "unavailable"}
        assert [i["digest_mismatch"] for i in issues if i["status"] == "corrupt"] == [
            ["part-00000.parquet"]
        ]
        assert [i["missing"] for i in issues if i["status"] == "unavailable"] == [
            ["part-00000.parquet"]
        ]
        assert candle_shard.read_bytes() == b"wrong bytes under the expected filename"
        assert not trade_shard.exists()

        def invalid_checksum(url, destination):
            if url.endswith(".CHECKSUM"):
                destination.write_text("0" * 64, encoding="utf-8")
                return True
            return fetch(url, destination)

        monkeypatch.setattr(importer, "fetch", invalid_checksum)
        other = importer.Partition(
            "ETHUSDT", "spot", "klines", "1h", start, date(2025, 2, 1)
        )
        with pytest.raises(ValueError, match="SHA-256 mismatch"):
            importer.import_partition(db, root, other)
        assert not (root / "parquet" / Path(other.key)).exists()


def test_local_archive_resumes_and_requires_official_checksum(
    tmp_path, monkeypatch, capsys
):
    root = tmp_path / "store"
    mirror = tmp_path / "mirror"
    start, end = date(2025, 1, 1), date(2025, 2, 1)
    partition = importer.Partition("BTCUSDT", "spot", "klines", "1h", start, end)
    archive = mirror / partition.url.removeprefix(importer.SOURCE)
    archive.parent.mkdir(parents=True)
    t = importer.epoch_ms(start) * 1000
    with ZipFile(archive, "w") as bundle:
        bundle.writestr(
            "klines.csv", f"{t},100,101,99,100,10,{t + 3_599_999_999},1000,2,6,600,0\n"
        )
    checksum = archive.with_suffix(".zip.CHECKSUM")
    args = [
        "binance_import.py",
        "--root",
        str(root),
        "--archive-dir",
        str(mirror),
        "--start",
        str(start),
        "--end",
        str(end),
        "--symbol",
        "BTCUSDT",
        "--market",
        "spot",
        "--dataset",
        "klines",
    ]
    monkeypatch.setattr("sys.argv", args)

    def unexpected_request(*_):
        pytest.fail("The offline import attempted a network request")

    monkeypatch.setattr(importer, "fetch", unexpected_request)
    assert importer.main() == 1
    assert str(checksum) in capsys.readouterr().out
    with duckdb.connect(str(root / "history.duckdb"), read_only=True) as db:
        assert db.execute("SELECT count(*) FROM archives").fetchone() == (0,)

    checksum.write_text("0" * 64, encoding="utf-8")
    assert importer.main() == 1
    assert "SHA-256 mismatch" in capsys.readouterr().out

    expected = hashlib.sha256(archive.read_bytes()).hexdigest()
    checksum.write_text(f"{expected}  {archive.name}\n", encoding="utf-8")
    # The first partition imports. The following unstaged partition pauses the job.
    assert importer.main() == 1
    assert f"{partition.key}: imported" in capsys.readouterr().out
    with duckdb.connect(str(root / "history.duckdb"), read_only=True) as db:
        stored = db.execute(
            "SELECT report FROM archives WHERE key = ?", [partition.key]
        ).fetchone()
        report = json.loads(stored[0])
        assert report["verified"] and report["transport"] == "offline"
        assert report["source_sha256"] == expected
        assert db.execute("SELECT count(*) FROM klines").fetchone() == (1,)
    archive.unlink()
    assert importer.main() == 1
    assert f"{partition.key}: resumed" in capsys.readouterr().out


def test_archive_listing_does_not_create_a_database(tmp_path, monkeypatch, capsys):
    root = tmp_path / "store"
    monkeypatch.setattr(
        "sys.argv",
        [
            "binance_import.py",
            "--list-archives",
            "--root",
            str(root),
            "--start",
            "2025-01-01",
            "--end",
            "2025-02-01",
            "--symbol",
            "BTCUSDT",
            "--market",
            "um",
            "--dataset",
            "fundingRate",
        ],
    )
    assert importer.main() == 0
    archive = f"{importer.SOURCE}futures/um/monthly/fundingRate/BTCUSDT/BTCUSDT-fundingRate-2025-01.zip"
    assert capsys.readouterr().out.splitlines() == [archive, archive + ".CHECKSUM"]
    assert not root.exists()


def test_refuses_to_mix_new_parser_receipts_with_a_legacy_root(
    tmp_path, monkeypatch, capsys
):
    root = tmp_path / "legacy"
    root.mkdir()
    with duckdb.connect(str(root / "history.duckdb")) as db:
        db.execute("CREATE TABLE archives(format INTEGER)")
        db.execute("INSERT INTO archives VALUES (1)")
    args = [
        "import",
        "--root",
        str(root),
        "--start",
        "2025-01-01",
        "--end",
        "2025-02-01",
    ]
    monkeypatch.setattr("sys.argv", args)
    with pytest.raises(SystemExit) as error:
        importer.main()
    assert error.value.code == 2
    assert "choose a new --root for format 2" in capsys.readouterr().err


def test_receipt_only_audit_reads_legacy_format_and_localizes_flags(tmp_path):
    database = tmp_path / "history.duckdb"
    start, end = date(2021, 12, 1), date(2022, 1, 1)
    key = "klines/spot/BTCUSDT/1h/2021-12-01"
    report = {
        "rows": 744,
        "verified": False,
        "flags": {"expected_rows": 744, "misaligned_bar": 1},
    }
    with duckdb.connect(str(database)) as db:
        db.execute(
            "CREATE TABLE archives(key VARCHAR, format INTEGER, status VARCHAR, report JSON)"
        )
        db.execute(
            "INSERT INTO archives VALUES (?, 1, 'imported', ?)",
            [key, json.dumps(report)],
        )
        db.execute(
            "CREATE VIEW volume_flow AS SELECT error('unexpected market data read')"
        )
    with duckdb.connect(str(database), read_only=True) as db:
        checked = audit(db, start, end, None, reconcile_volume=False)
    assert checked["receipt_format"] == 1
    assert checked["partition_summary"]["imported"] == 1
    assert checked["partition_summary"]["checksums_unavailable"] == 1
    assert checked["volume_reconciliation_status"] == "skipped"
    group = next(g for g in checked["coverage"] if g.get("imported"))
    assert group["flagged_partitions"] == [
        {"date": "2021-12-01", "flags": {"misaligned_bar": 1}}
    ]
    with duckdb.connect(str(database)) as db:
        db.execute("INSERT INTO archives VALUES ('other', 2, 'missing', '{}')")
        with pytest.raises(ValueError, match="mixed archive receipt formats"):
            audit(db, start, end, None, reconcile_volume=False)
