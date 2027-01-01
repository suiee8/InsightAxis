"""Check pre-2020 contract coverage in the hosted runtime only."""
def probe_start():
    from ia_history import HOST, MIN, START, get, ms, pd, trial, ThreadPoolExecutor
    import json
    stop = pd.Timestamp("2020-01-01",tz="UTC")
    with trial("Can the 2019 archive gap be filled?",
               "Pre-2020 daily ZIP checksums and time-bounded official USD-M 1m API") as log:
        for symbol, day in [("BTCUSDT","2019-09-01"),("ETHUSDT","2019-11-01")]:
            start = pd.Timestamp(day,tz="UTC")
            assert START<=start<stop
            def lookup(date):
                assert start<=date<stop
                path = f"daily/klines/{symbol}/1m/{symbol}-1m-{date:%Y-%m-%d}.zip.CHECKSUM"
                return get(HOST+path)[1]
            days = list(pd.date_range(start,stop,inclusive="left"))
            with ThreadPoolExecutor(4) as pool:
                statuses = list(pool.map(lookup,days))
            raw, http = get("https://fapi.binance.com/fapi/v1/klines",
                dict(symbol=symbol,interval="1m",startTime=ms(start),endTime=ms(stop)-1,limit=1))
            first = None
            if raw is not None:
                rows = json.loads(raw)
                if rows:
                    assert ms(start)<=rows[0][0]<ms(stop)
                    first = str(pd.to_datetime(rows[0][0],unit="ms",utc=True))
            log[symbol] = dict(daily_http={k:statuses.count(k) for k in set(statuses)},
                               api_http=http, first=first)
            print(symbol,"early coverage",log[symbol])

probe_start()
