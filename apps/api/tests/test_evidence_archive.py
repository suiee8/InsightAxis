"""Receipt and cutoff checks with temporary stores, never the research archive."""

import hashlib
import json
from datetime import date

import duckdb
import pytest

from insightaxis_api.evidence_archive import ArchiveUnavailable, EvidenceArchive, epoch_ms
from insightaxis_api.timeframes import Timeframe

END = date(2025, 3, 1)
START = date(2025, 2, 1)
KEY = "klines/spot/BTCUSDT/4h/2025-02-01"


def test_phase11_holdout_cutoff_refuses_before_opening_database(tmp_path, monkeypatch):
    (tmp_path / "history.duckdb").touch()

    def forbidden(*args, **kwargs):
        pytest.fail("Archive opened before holdout validation")

    monkeypatch.setattr("insightaxis_api.evidence_archive.duckdb.connect", forbidden)
    held = EvidenceArchive(tmp_path, date(2025, 4, 1))
    with pytest.raises(ArchiveUnavailable, match="before the holdout"):
        held.read("binance", "BTC/USDT", Timeframe.H4, 1)
    with pytest.raises(ArchiveUnavailable, match="before the holdout"):
        held.inventory()


def test_unverified_archive_windows_are_refused_with_receipt_and_checksum_reasons(tmp_path):
    path = tmp_path / "history.duckdb"
    month = tmp_path / "parquet" / KEY
    month.mkdir(parents=True)
    sample = month / "part-00000.parquet"
    archive = EvidenceArchive(tmp_path, END)
    with duckdb.connect(str(path)) as db:
        db.execute(
            "CREATE TABLE archives(key VARCHAR, date_start DATE, date_end DATE, "
            "format INT, status VARCHAR, report JSON)"
        )
        db.execute(
            "COPY (SELECT ?::BIGINT ts, 100.0 o, 101.0 h, 99.0 l, 100.0 c, 5.0 v, 2.0 bv) "
            "TO ? (FORMAT PARQUET)",
            [epoch_ms(END) - Timeframe.H4.ms, str(sample)],
        )
    with pytest.raises(ArchiveUnavailable, match="missing or incompatible format-2 receipt"):
        archive.read("binance", "BTC/USDT", Timeframe.H4, 1)
    report = {
        "source_sha256": "a" * 64,
        "verified": False,
        "flags": {},
        "parquet_sha256": {sample.name: hashlib.sha256(sample.read_bytes()).hexdigest()},
    }
    with duckdb.connect(str(path)) as db:
        db.execute(
            "INSERT INTO archives VALUES (?,?,?,2,'imported',?)", [KEY, START, END, json.dumps(report)]
        )
    with pytest.raises(ArchiveUnavailable, match="source ZIP checksum was not verified"):
        archive.read("binance", "BTC/USDT", Timeframe.H4, 1)
    with duckdb.connect(str(path)) as db:
        db.execute("UPDATE archives SET report=?", [json.dumps(report | {"verified": True})])
    bars, digest = archive.read("binance", "BTC/USDT", Timeframe.H4, 1)
    assert len(bars) == 1 and len(digest) == 64
    sample.write_bytes(b"tampered")
    with pytest.raises(ArchiveUnavailable, match="Parquet sha256 does not match"):
        archive.read("binance", "BTC/USDT", Timeframe.H4, 1)
