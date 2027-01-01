import hashlib
from datetime import date
from io import BytesIO

import pytest
import trade_history as history
from trade_minutes import SCHEMA, stream_minutes

DAY = date(2026, 11, 1)
BASE = (DAY - date(1970, 1, 1)).days * 86400000
HEADER = ",".join(SCHEMA) + "\n"
FIRST = f"1,2,4,10,10,{BASE},false\n"
SECOND = f"2,4,2,11,11,{BASE + 1},true\n"


def test_chunked_vwap_no_gap_filling():
    data = HEADER + FIRST + SECOND + f"3,5,2,12,14,{BASE + 120000},true\n"
    frame, first, last = stream_minutes(BytesIO(data.encode()), DAY, 6)
    assert frame["open_ms"].to_list() == [BASE, BASE + 120000]
    assert (first, last) == (1, 3)
    assert frame["vwap"][0] == pytest.approx(16 / 6)
    assert frame["buy_volume"].to_list() == [4, 0]
    assert frame["aggregates"].to_list() == [2, 1]
    assert frame["open"][0] == 2 and frame["close"][0] == 4


@pytest.mark.parametrize(
    "bad",
    [
        SECOND.replace("2,4,", "3,4,"),
        SECOND.replace(",4,", ",NaN,"),
        SECOND.replace("11,11", "10,11"),
        SECOND.replace(str(BASE + 1), str(BASE - 1)),
        SECOND.replace("4,2,", "4,0,"),
    ],
)
def test_reject_bad_records_within_or_across_blocks(bad):
    for block in (4, 1024):
        with pytest.raises(ValueError):
            stream_minutes(BytesIO((HEADER + FIRST + bad).encode()), DAY, block)


def test_verified_cache_and_boundaries(tmp_path, monkeypatch):
    monkeypatch.setattr(history, "ROOT", tmp_path)
    digest = hashlib.sha256(b"test").hexdigest()
    name = f"BTCUSDT-aggTrades-{DAY}.zip"
    monkeypatch.setattr(
        history,
        "fetch",
        lambda url, limit: (
            f"{digest}  {name}".encode() if url.endswith("CHECKSUM") else b"test"
        ),
    )
    for s, d in [("BTCUSDT", date(2026, 10, 31)), ("ABC", DAY), ("BTCUSDT", date.max)]:
        with pytest.raises(ValueError):
            history.archive(s, d)
    path, actual = history.archive("BTCUSDT", DAY)
    assert actual == digest
    path.write_bytes(b"bad")
    with pytest.raises(ValueError, match="digest"):
        history.archive("BTCUSDT", DAY)
