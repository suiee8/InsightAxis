"""Measure signed, warm historical reads with a synthetic market and an in-memory cache."""

from time import perf_counter

from .conftest import MIN, T_NOW


def test_cached_candles_p95(client, fake):
    params = {"symbol": "BTC/USDT", "timeframe": "1m", "limit": 100, "end": T_NOW - 120 * MIN}
    for _ in range(5):
        assert client.get("/api/v1/candles", params=params).status_code == 200
    fills = len(fake.range_calls)
    assert fills > 0
    samples = []
    for _ in range(50):
        start = perf_counter()
        response = client.get("/api/v1/candles", params=params)
        samples.append((perf_counter() - start) * 1000)
        assert response.status_code == 200
    assert len(fake.range_calls) == fills
    p95 = sorted(samples)[47]
    print(f"Cached candle p95 {p95:.2f} ms")
    assert p95 < 300
