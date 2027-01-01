"""Phase 1. Run on a hosted Colab CPU only. All intervals are UTC and half open."""
from pathlib import Path
from datetime import datetime, timezone
from hashlib import sha256
import csv, io, os, platform, time, zipfile, threading
from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager

import numpy as np
import pandas as pd
import requests

ROOT = Path("/content/InsightAxis-Phase1")
DATA, OUT = ROOT/"monthly", ROOT/"report"
MARKETS = ("BTCUSDT", "ETHUSDT", "XAUUSDT", "XAGUSDT")
START = pd.Timestamp("2019-09-01", tz="UTC")
STOP = pd.Timestamp("2026-12-31", tz="UTC")  # last allowed daily file is Dec 30
DECM = pd.Timestamp("2026-12-01", tz="UTC")
MIN, HOUR = 60000, 3600000
DAY = 24*HOUR
LEAD, GAP, HORIZON = 60, 60, 60  # minutes
WINDOW = 720
HOST = "https://data.binance.vision/data/futures/um/"
KCOL = "ms open high low close volume close_ms quote trades buy buy_quote ignore".split()
LAGS = np.array([60, 120, 240, 480, 720])
SEED, REPS = 170183, 100
LOCAL = threading.local()


def cpu_only():
    if (not __debug__ or not os.environ.get("COLAB_RELEASE_TAG")
            or not Path("/content").is_dir() or Path("/dev/nvidia0").exists()
            or os.environ.get("COLAB_TPU_ADDR") or os.environ.get("TPU_NAME")
            or ROOT.resolve() != ROOT):
        raise RuntimeError("Select a hosted Google Colab Python CPU runtime with assertions enabled.")
    if datetime.now(timezone.utc) < STOP:
        raise RuntimeError("The prescribed historical window has not closed yet")


def record(path, **fields):
    new = not path.exists()
    with path.open("a", newline="") as fp:
        w = csv.DictWriter(fp, fieldnames=fields.keys())
        if new:
            w.writeheader()
        w.writerow(fields)


def now():
    return datetime.now(timezone.utc).isoformat()


@contextmanager
def trial(hypothesis, settings, count=1):
    cpu_only()
    path = OUT/"experiments.csv"
    n = 6  # last Phase 0 trial
    if path.exists():
        n = int(pd.read_csv(path).trial_count.max())
    start = now()
    outcome = {}
    try:
        yield outcome
    except BaseException as err:
        outcome["failure"] = f"{type(err).__name__} {err}"[:400]
        raise
    finally:
        record(path, date_utc=start, trial_count=n+count, hypothesis=hypothesis,
               settings=settings, results=str(outcome), runtime=f"Colab CPU {platform.python_version()}")


def ms(t):
    return int(t.timestamp()) * 1000


def bounds(start, end):
    if not (START <= start < end <= STOP):
        raise ValueError("Out-of-scope date")


def source(symbol, start, end, funding=False):
    bounds(start, end)
    assert symbol in MARKETS
    if start < DECM:
        assert start.day == 1 and start == start.normalize() and end == start+pd.offsets.MonthBegin()
        period, freq = start.strftime("%Y-%m"), "monthly"
    else:
        assert not funding and start == start.normalize() and end == start+pd.Timedelta(days=1)
        period, freq = start.strftime("%Y-%m-%d"), "daily"
    part = f"fundingRate/{symbol}/{symbol}-fundingRate" if funding else f"klines/{symbol}/1m/{symbol}-1m"
    return HOST + f"{freq}/{part}-{period}.zip"


def get(url, params=None):
    if not hasattr(LOCAL, "session"):
        LOCAL.session = requests.Session()
    for i in range(3):
        try:
            res = LOCAL.session.get(url, params=params, timeout=(6, 25), allow_redirects=False)
            if res.status_code in (403, 404, 451):
                return None, res.status_code
            res.raise_for_status()
            assert res.status_code == 200
            return res.content, 200
        except requests.RequestException:
            if i == 2:
                raise
            time.sleep(2**i)


def archive(symbol, start, end, funding):
    url = source(symbol, start, end, funding)
    raw, status = get(url)
    if raw is None:
        return None, (url, status, "", 0)
    digest = sha256(raw).hexdigest()
    receipt, _ = get(url + ".CHECKSUM")
    if not receipt or receipt.decode().split()[0].lower() != digest:
        raise ValueError("Archive checksum unavailable or wrong: " + url)
    with zipfile.ZipFile(io.BytesIO(raw)) as z:
        assert len(z.infolist()) == 1 and z.infolist()[0].file_size < 32_000_000
        body = z.read(z.infolist()[0])
    skip = int(not body[:1].isdigit())
    d = pd.read_csv(io.BytesIO(body), header=None, skiprows=skip)
    if funding:
        d = d.iloc[:, [0, 2]].copy()
        d.columns = ["ms", "rate"]
    else:
        d.columns = KCOL
    return d, (url, status, digest, len(d))


def funding_api(symbol, start, end):
    bounds(start, end)
    assert symbol in MARKETS
    url = "https://fapi.binance.com/fapi/v1/fundingRate"
    params = dict(symbol=symbol, startTime=ms(start), endTime=ms(end)-1, limit=1000)
    raw, status = get(url, params)
    if raw is None:
        return None, (url, status, "", 0)
    import json
    data = json.loads(raw)
    assert isinstance(data, list) and len(data) < 1000
    if not data:
        return None, (url, "empty", "", 0)
    assert all(x["symbol"] == symbol for x in data)
    return pd.DataFrame([(x["fundingTime"], float(x["fundingRate"])) for x in data],
                        columns=["ms", "rate"]), (url, status, sha256(raw).hexdigest(), len(data))


def prices(d, start, end):
    t = d.ms.to_numpy(np.int64)
    if not (len(t) and (np.diff(t)>0).all() and ms(start)<=t[0]<=t[-1]<ms(end)
            and (t%MIN == 0).all() and (d.close_ms == t+MIN-1).all()
            and (d.low > 0).all() and (d.high >= d.low).all()
            and (d.open > 0).all() and (d.close > 0).all()):
        raise ValueError("Invalid candle time or price " + str(start))
    a = d.drop(columns=["ms", "close_ms", "ignore"]).to_numpy(float)
    ok = np.isfinite(a).all(1) & (d.volume>0) & (d.quote>0) & (d.trades>0)
    v = pd.DataFrame(dict(open=d.open, close=d.close, active=ok))
    v.index = t//MIN
    return v


def past(a, target):
    """Eligibility and sign pattern. Array columns are open, close and activity."""
    stop = np.asarray(target)-LEAD
    if np.any(stop<WINDOW) or np.any(stop>len(a)):
        raise ValueError("Invalid call window")
    closed = a[:stop.max()]
    bad = np.r_[0, np.cumsum(closed[:,2] != 1)]
    ok = bad[stop] == bad[stop-WINDOW]
    signs = closed[stop-1, 1, None] > closed[stop[:,None]-LAGS, 0]
    return ok, signs.astype(np.int32) @ (1 << np.arange(len(LAGS)))


def funding_cost(fund, t, first, end):
    # Use observed settlements only. Attribute boundary funding to the entering
    # position, in units of constant notional. A missing sequence is unpriced.
    if fund is None or fund.empty:
        return np.full(len(t), np.nan), 0
    f = fund.ms.to_numpy(np.int64)
    assert (np.diff(f)>0).all() and np.isfinite(fund.rate).all()
    tick = ((f+HOUR//2)//HOUR)*HOUR
    assert np.max(abs(tick-f)) < MIN and len(np.unique(tick)) == len(tick)
    idx = np.searchsorted(tick, t*MIN)
    val = np.where(tick[idx.clip(max=len(tick)-1)] == t*MIN,
                   fund.rate.to_numpy()[idx.clip(max=len(tick)-1)], 0.)
    # BTC/ETH typically 8h, metal contracts can have shorter intervals.
    # Use the reported interval if present, else the most frequent spacing.
    gaps = np.diff(tick)//HOUR
    step = int(pd.Series(gaps).mode().min()) if len(gaps) else 8
    step = max(1, min(8,step))
    for u,v in zip(np.r_[first-step*HOUR,tick], np.r_[tick,end]):
        if v-u > step*HOUR:
            val[(t*MIN>=u+step*HOUR) & (t*MIN<v)] = np.nan
    return val, len(f)


def reduce_month(d, prev, fund, start, end):
    left, right = ms(start)//MIN, ms(end)//MIN
    a = pd.concat([prev,d]).reindex(np.arange(left-WINDOW-LEAD, right))
    a = a.astype(float).to_numpy()
    t = np.arange(left,right-HORIZON+1,30,dtype=np.int64)
    k = t-left+WINDOW+LEAD
    ok, code = past(a,k)
    # Settle only after fixing the selection and feature matrix.
    r = a[k+HORIZON-1,1]/a[k,0]-1.
    funding, events = funding_cost(fund,t,int(d.index.min())*MIN,ms(end))
    z = pd.DataFrame(dict(t=t, code=code, ret=r, funding=funding))[ok].copy()
    return z, events


def fetch(symbol, start, end, workers):
    def receipt(rec):
        url, status, digest, rows = rec
        record(OUT/"sources.csv", month=str(start.date()), market=symbol, url=url,
               status=status, sha256=digest, rows=rows)
    if start < DECM:
        d, rec = archive(symbol,start,end,False)
        receipt(rec)
        if d is None:
            if rec[1] == 404:
                return None, None
            raise RuntimeError(f"{symbol} {start.date()} candle HTTP {rec[1]}")
        px = prices(d, start, end)
    else:
        days = list(pd.date_range(start,end,inclusive="left"))
        def daily(day):
            until = day+pd.Timedelta(days=1)
            d, rec = archive(symbol,day,until,False)
            return (None if d is None else prices(d,day,until)), rec
        frames = []
        for dd, rec in workers.map(daily,days):
            receipt(rec)
            if dd is not None:
                frames.append(dd)
        if not frames:
            raise RuntimeError("No December daily files")
        px = pd.concat(frames)
    fund = None
    try:
        if start < DECM:
            fund, rec = archive(symbol,start,end,True)
            receipt(rec)
        if fund is None:
            fund, rec = funding_api(symbol,start,end)
            receipt(rec)
        if fund is not None:
            assert ((fund.ms>=ms(start)) & (fund.ms<ms(end))).all()
    except Exception as exc:
        receipt(("funding", "FAILED "+str(exc)[:150], "", 0))
        fund = None
    return px, fund


def prepare():
    cpu_only()
    for path in (DATA,OUT):
        path.mkdir(parents=True, exist_ok=True)
    with trial("Verify public candles, settlements and monthly partitions",
               "USD-M 1m BTC ETH XAU XAG through Dec 30 2026, closed 12h, 30m stride") as result:
        months = pd.date_range(START,STOP,freq="MS")
        previous = {s:pd.DataFrame(columns=["open","close","active"],dtype=float) for s in MARKETS}
        cover = []
        with ThreadPoolExecutor(4) as pool:
            for i,start in enumerate(months):
                end = min(start+pd.offsets.MonthBegin(),STOP)
                prefix = start.strftime("%Y-%m")
                for symbol in MARKETS:
                    if symbol.startswith("XA") and start.year < 2026:
                        continue
                    name = DATA/f"{symbol}-{prefix}.parquet"
                    meta = name.with_suffix(".json")
                    if meta.exists() and name.exists():
                        import json
                        info = json.loads(meta.read_text())
                        assert sha256(name.read_bytes()).hexdigest() == info["digest"]
                        previous[symbol] = pd.read_parquet(name.with_suffix(".tail.parquet"))
                    else:
                        d,fund = fetch(symbol,start,end,pool)
                        if d is None:
                            if any(r["market"]==symbol for r in cover):
                                raise RuntimeError(f"Missing listed month {symbol} {prefix}")
                            continue
                        z, events = reduce_month(d,previous[symbol],fund,start,end)
                        previous[symbol] = d.iloc[-(WINDOW+LEAD):]
                        z.to_parquet(name,index=False,compression="zstd")
                        previous[symbol].to_parquet(name.with_suffix(".tail.parquet"),compression="zstd")
                        info = dict(market=symbol,month=prefix,
                                    first=str(pd.to_datetime(d.index.min(),unit="m",utc=True)),
                                    last=str(pd.to_datetime(d.index.max(),unit="m",utc=True)),
                                    candles=len(d), eligible=len(z), hourly=int((z.t%60==0).sum()),
                                    missing=int(z.ret.isna().sum()), settlements=events,
                                    missing_cost=int(z.funding.isna().sum()),
                                    digest=sha256(name.read_bytes()).hexdigest())
                        import json
                        meta.write_text(json.dumps(info))
                    cover.append(info)
                if i%6==0 or start>=DECM:
                    print(prefix, len(cover), "market months validated", flush=True)
        c = pd.DataFrame(cover)
        c.to_csv(OUT/"coverage.csv",index=False)
        assert set(c.market) == set(MARKETS)
        result.update(months=len(c),rows=int(c.eligible.sum()),missing=int(c.missing.sum()),
                      no_funding=int(c.missing_cost.sum()))
        print(c.groupby("market").agg(dict(first="min",last="max",candles="sum",eligible="sum",
                                           missing="sum",missing_cost="sum")).to_string())
