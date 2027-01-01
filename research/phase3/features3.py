"""Causal feature construction. No observations are printed."""
from collect import *
from ia_fit import BITS
FOMC=["0129 0318 0429 0610 0729 0916 1105 1216","0127 0317 0428 0616 0728 0922 1103 1215",
      "0126 0316 0504 0615 0727 0921 1102 1214","0201 0322 0503 0614 0726 0920 1101 1213",
      "0131 0320 0501 0612 0731 0918 1107 1218","0129 0319 0507 0618 0730 0917 1029 1210",
      "0128 0318 0429 0617 0729 0916 1028 1209"]
events=np.array([int(pd.Timestamp(str(y)+d+" 14:00",tz="America/New_York").timestamp()/60)
                 for y,md in enumerate(FOMC,2020) for d in md.split()])
names=["returns","flow","funding","position","btc_lead","calendar","macro"]
columns=[6,3,4,3,3,8,4]
group_id=np.repeat(np.arange(7),columns)
def prior(frame,cut,days,keys):
    out=np.zeros((len(cut),len(keys)+1))
    if frame.empty:
        return out
    a=frame.sort_values("known")
    if "observed" in a:
        a=a[a.observed>=a.observed.cummax()]
        assert (a.known>=a.observed).all()
    known=a.known.to_numpy(int)
    j=np.searchsorted(known,cut,side="right")-1
    valid=(j>=0)&(cut-a.get("observed",a.known).to_numpy(int)[j]<=1440*days)
    assert (known[j[valid]]<=cut[valid]).all()
    out[valid,:-1]=a[keys].to_numpy(float)[j[valid]]
    out[valid,-1]=1
    return out

def design(s,z,g,metrics,macro):
    t=z.t.to_numpy()
    cut=t-60
    idx=cut-g.index[0]
    assert min(idx)>=720 and max(idx)<=len(g)
    def agg(key,w):
        return g[key].rolling(w,min_periods=w).sum().to_numpy()[idx-1]
    def zero(v):
        return np.where(np.isfinite(v),v,0)
    bias=np.ones(len(t))
    flow=2*agg("buy",60)/agg("volume",60)-1
    intensity=np.log((1+agg("trades",60))/(1+agg("trades",720)/12))
    # Lag premium a further hour. Only actual nonzero funding settlements
    # are used, never a retrospectively imputed zero or interval estimate.
    premium=g.premium.rolling(60).mean().shift(60).to_numpy()[idx-1]*2000
    v=g.funding
    rate=v.where(v.ne(0)).shift(60).ffill(limit=720).to_numpy()[idx-1]*5000
    pos=prior(metrics,cut,3,["oi","ratio"])
    pos[:,0]*=10
    btc=np.zeros((len(t),3))
    if s=="ETHUSDT":
        for j,w in enumerate([60,240]):
            btc[:,j]=100*(g.bclose.to_numpy()[idx-1]/g.bopen.to_numpy()[idx-w]-1)
        btc[:,2]=np.isfinite(btc[:,:2]).all(1)
        btc[btc[:,2]==0]=0
    hour=t%1440/60
    angle=2*np.pi*hour/24
    dow=(t//1440+3)%7
    day=2*np.pi*dow/7
    meet=np.searchsorted(events,t+z.h.to_numpy())>np.searchsorted(events,t)
    cal=np.column_stack([np.sin(angle),np.cos(angle),np.sin(day),np.cos(day),dow>=5,
                         (hour>=7)&(hour<16),(hour>=13)&(hour<22),meet])
    mac=np.zeros((len(t),4))
    if s.startswith("XA"):
        for j,a in enumerate(macro):
            mac[:,2*j:2*j+2]=prior(a,cut,[14,50][j],["change"])
    x=np.column_stack([bias,2*BITS[z.code.to_numpy()]-1,
        3*zero(flow),zero(intensity),np.isfinite(flow)&np.isfinite(intensity),
        zero(rate),np.isfinite(rate),zero(premium),np.isfinite(premium),pos,btc,cal,mac])
    assert x.shape==(len(z),len(group_id)) and np.isfinite(x).all()
    return np.clip(x,-3,3).astype("float32")

def leakage():
    a=pd.DataFrame(dict(observed=[1,2,3],known=[4,8,7],oi=[1,2,3]))
    assert prior(a,np.array([3,4,7,8,5000]),3,["oi"])[:,0].tolist()==[0,1,3,3,0]
    assert len(events)==56 and (np.diff(events)>0).all()
    fake=pd.DataFrame(dict(known=[30,40],change=[3,4]))
    assert prior(fake,np.array([29,30,39]),14,["change"])[:,0].tolist()==[0,3,3]

def build():
    init3()
    with log3("Can all feature blocks be computed with information at call time?",
              "UTC closed bars, further 60m funding and premium delay, dated OI releases, prior-year FOMC calendars") as info:
        leakage()
        macro=[]
        for j,kind in enumerate(["usd","yield10"]):
            m=pd.read_parquet(AUX/(kind+".parquet")).sort_values("known")
            m["change"]=100*m.value.pct_change() if not j else 5*m.value.diff()
            m=m[m.known.diff()<=[14,50][j]*1440].dropna()
            macro.append(m)
        cover=pd.read_csv(R2/"coverage.csv")
        checks=[]
        for s in MARKETS:
            tail=pd.DataFrame()
            metrics=pd.DataFrame()
            for mo in cover[cover.market==s].month:
                if mo=="2019-12":
                    continue
                file=f"{s}-{mo}.parquet"
                g=pd.read_parquet(AUX/file).join(pd.read_parquet(RAW/file,columns=["funding"]))
                if s=="ETHUSDT":
                    g=g.join(pd.read_parquet(RAW/("BTCUSDT-"+mo+".parquet"),columns=["open","close"]).add_prefix("b"))
                g=pd.concat([tail,g])
                g=g.reindex(np.arange(g.index.min(),g.index.max()+1))
                tail=g.tail(1500)
                m=pd.read_parquet(AUX/f"{s}-{mo}.metrics.parquet")
                if len(m):
                    metrics=pd.concat([metrics,m],ignore_index=True)
                if not (ROWS/file).exists():
                    continue
                z=pd.read_parquet(ROWS/file,columns=["t","code","h"])
                if min(z.t)-60-g.index[0]<720:
                    # First BTC and ETH month has one warmup day without extra feeds.
                    g=g.reindex(np.arange(min(z.t)-60-720,g.index.max()+1))
                x=design(s,z,g,metrics,macro)
                j=len(z)//2
                call=int(z.t.iloc[j])-60
                mod=g.copy()
                mod.loc[call:]=123456
                past_only=lambda a:a[a.known<=call] if len(a) else a
                check=design(s,z.iloc[[j]],mod,past_only(metrics),list(map(past_only,macro)))
                np.testing.assert_allclose(x[j],check[0],atol=1e-6)
                f=pd.DataFrame(x,columns=[f"x{j}" for j in range(x.shape[1])])
                f["t"]=z.t
                f["h"]=z.h
                f.to_parquet(FEAT/file,index=False,compression="zstd")
                checks.append(dict(market=s,month=mo,n=len(x),flow=x[:,8].sum(),fund=x[:,10].sum(),
                     premium=x[:,12].sum(),position=x[:,15].sum(),btc=x[:,18].sum(),event=x[:,26].sum(),
                     dollar=x[:,28].sum(),yield10=x[:,30].sum(),future_invariance=True))
                if len(metrics):
                    metrics=metrics[metrics.observed>int(g.index.max())-5*1440]
        q=pd.DataFrame(checks)
        q.to_csv(REP/"availability.csv",index=False)
        info.update(month_tests=len(q),rows=int(q.n.sum()))
        print(info,q.groupby("market").sum(numeric_only=True).to_string(),flush=True)
