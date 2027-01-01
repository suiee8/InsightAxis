"""Use only dated releases, with a further full day for publication latency."""
from collect import *
from bs4 import BeautifulSoup
import re

def fetch(job):
    kind,d,url=job
    row=dict(series=kind,date=str(d.date()),url=url,status="",sha256="",known=0,value=np.nan)
    try:
        r=requests.get(url,timeout=14,allow_redirects=False)
        row.update(status=str(r.status_code))
        if r.status_code!=200:
            return row
        row.update(sha256=sha256(r.content).hexdigest())
        local=d.tz_convert("America/New_York") if d.tzinfo else d.tz_localize("America/New_York")
        # Start only after the release date has ended and a further 24h have elapsed.
        known=int((local+pd.DateOffset(days=2)).timestamp()/60)
        if kind=="usd":
            doc=BeautifulSoup(r.content,"html.parser")
            txt=" ".join(doc.stripped_strings).upper()
            assert re.search(d.strftime("%B").upper()+r"\s+0?"+str(d.day)+r",?\s+"+str(d.year),txt),"release date"
            rows=[tr for tr in doc.find_all("tr") if "BROAD" in tr.get_text().upper()]
            assert rows,"index"
            vals=[float(x) for x in rows[0].stripped_strings if re.fullmatch(r"\d{2,3}\.\d+",x.strip())]
            assert len(vals) and 70<vals[-1]<200,"index values"
            v=vals[-1]
        else:
            from pypdf import PdfReader
            modified=r.headers.get("Last-Modified")
            assert modified,"missing vintage"
            stamp=int(parsedate_to_datetime(modified).timestamp()//60)+1
            assert stamp>=int(local.timestamp()/60) and stamp<known+4320,"stale revision"
            known=max(known,stamp)
            txt=" ".join(PdfReader(io.BytesIO(r.content)).pages[0].extract_text().split())
            assert re.search(r"(?:10-Year|9-Year 1[01]-Month) Note",txt),"different instrument"
            assert d.strftime("%B ")+str(d.day)+", "+str(d.year) in txt or d.strftime("%B %d, %Y") in txt,"release date"
            v=float(re.search(r"High Yield\s*(?:1\s*)?(\d\.\d{3})%",txt)[1])
        assert known<ms(STOP)//MIN,"late"
        row.update(value=v,known=known,status="eligible")
    except Exception as e:
        row.update(status=type(e).__name__+" "+str(e)[:65])
    return row

def build():
    init3()
    with log3("Check vintage eligibility of broad USD and Treasury auction yields",
              "Fed weekly H.10, Treasury 10y notes only, US Eastern date + two midnights, reject revised auctions") as info:
        jobs=[]
        for d in pd.date_range("2025-12-01","2026-12-28"):
            if d.weekday()<2:
                jobs.append(("usd",d,f"https://www.federalreserve.gov/releases/h10/{d:%Y%m%d}/"))
        for md in "0112 0211 0311 0408 0512 0610 0708 0812 0909 1007 1110 1209".split():
            d=pd.Timestamp("2026"+md)
            for i in range(1,7):
                jobs.append(("yield10",d,f"https://www.treasurydirect.gov/instit/annceresult/press/preanre/2026/R_2026{md}_{i}.pdf"))
        with ThreadPoolExecutor(4) as pool:
            z=pd.DataFrame(list(pool.map(fetch,jobs)))
        z.drop(columns="value").to_csv(REP/"macro_sources.csv",index=False)
        for kind,k in z.groupby("series"):
            x=k[k.status=="eligible"].sort_values("known").drop_duplicates("date")
            x[["known","value"]].to_parquet(AUX/(kind+".parquet"),index=False)
            info[kind]=len(x)
            print(kind,k.status.value_counts().head(8).to_dict(),flush=True)
