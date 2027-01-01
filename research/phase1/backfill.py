# Exact early daily files found by the availability check. Rebuild January's
# lookback so that eligibility includes the prior day's closed minutes.
def add_first_day():
    import ia_history as h
    import io, zipfile, json
    from hashlib import sha256
    import pandas as pd
    assert h.OUT == OUT
    with h.trial("Include the additional 2019 day before rerunning the fixed comparison",
                 "Two checksummed 2019-12-31 USD-M daily files, same model and selection rules") as log:
        c = pd.read_csv(OUT/"coverage.csv")
        extra = []
        start = pd.Timestamp("2019-12-31",tz="UTC")
        jan = pd.Timestamp("2020-01-01",tz="UTC")
        feb = pd.Timestamp("2020-02-01",tz="UTC")
        h.bounds(start,jan)
        for sym in ("BTCUSDT","ETHUSDT"):
            url = h.HOST+f"daily/klines/{sym}/1m/{sym}-1m-2019-12-31.zip"
            raw,status = h.get(url)
            check_file,_ = h.get(url+".CHECKSUM")
            digest = sha256(raw).hexdigest()
            assert digest==check_file.decode().split()[0]
            with zipfile.ZipFile(io.BytesIO(raw)) as z:
                assert len(z.infolist())==1 and z.infolist()[0].file_size<32000000
                b = z.read(z.infolist()[0])
            d = pd.read_csv(io.BytesIO(b),header=None,skiprows=int(not b[:1].isdigit()))
            d.columns=h.KCOL
            h.record(OUT/"sources.csv",month="2019-12-01",market=sym,url=url,
                     status=status,sha256=digest,rows=len(d))
            daily = h.prices(d,start,jan)
            before = daily.iloc[:0].copy()
            with h.ThreadPoolExecutor(1) as pool:
                jm,jf = h.fetch(sym,jan,feb,pool)
            for a,u,px,fund in [(start,jan,daily,None),(jan,feb,jm,jf)]:
                z,events = h.reduce_month(px,before,fund,a,u)
                mo = a.strftime("%Y-%m")
                path = DATA/f"{sym}-{mo}.parquet"
                before = px.iloc[-780:]
                z.to_parquet(path,index=False,compression="zstd")
                before.to_parquet(path.with_suffix(".tail.parquet"),compression="zstd")
                info = dict(market=sym,month=mo,
                    first=str(pd.to_datetime(px.index.min(),unit="m",utc=True)),
                    last=str(pd.to_datetime(px.index.max(),unit="m",utc=True)),
                    candles=len(px),eligible=len(z),hourly=int((z.t%60==0).sum()),
                    missing=int(z.ret.isna().sum()),settlements=events,
                    missing_cost=int(z.funding.isna().sum()),digest=sha256(path.read_bytes()).hexdigest())
                path.with_suffix(".json").write_text(json.dumps(info))
                extra.append(info)
                log[sym+mo]=len(z)
        c = pd.concat([c,pd.DataFrame(extra)],ignore_index=True)
        c = c.drop_duplicates(["market","month"],keep="last").sort_values(["month","market"])
        assert len(c)==194
        c.to_csv(OUT/"coverage.csv",index=False)
        print("Updated archive",log)
        for sym in h.MARKETS:
            month = c[c.market==sym].month.iloc[0]
            first = pd.read_parquet(DATA/f"{sym}-{month}.parquet",columns=["t"]).t.min()
            print(sym,"first eligible",pd.to_datetime(first,unit="m",utc=True))
add_first_day()
scores = evaluate()
