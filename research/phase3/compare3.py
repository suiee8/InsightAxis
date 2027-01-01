"""Nested logistic ablations and complete weekly-block null refits."""
from features3 import *
import ia_eval as ev
from threadpoolctl import threadpool_limits
from scipy.stats import norm
import warnings
names=[k if k!="funding" else "funding_premium" for k in names]
N=REPS+1
G=len(names)
all_names=names+ev.NAMES
D=len(group_id)
allowed=(group_id[None,:]<=np.arange(G)[:,None])[:,None,None,:]
family=15*G
settings="Softmax SGD expanding, chronological batches 192, rate 0.20, L2 .001, uniqueness, 60m lead, full gap, argmax, 12bp + signed funding, nested returns/flow/funding/position/BTC/calendar/macro"

def fit(beta,x,y,w):
    for i in range(0,len(x),192):
        a=x[i:i+192]
        q=w[i:i+192].astype("float32")
        p=(a@beta.reshape(-1,D).T).reshape(len(a),G,N,3)
        p-=p.max(axis=3,keepdims=True)
        np.exp(p,out=p)
        p/=p.sum(axis=3,keepdims=True)
        p-=(y[:,i:i+192].T[:,None,:,None]==ev.CL)
        p*=q[:,None,None,None]/q.sum()
        grad=(p.reshape(len(a),-1).T@a).reshape(beta.shape)
        beta-=.2*(grad+.001*beta)
        beta*=allowed
    assert np.isfinite(beta).all() and not np.any(beta*(~allowed))

def predict(beta,x):
    return ev.CL[(x@beta.reshape(-1,D).T).reshape(len(x),G,N,3).argmax(3)].transpose(2,0,1)

def market(s,h,months):
    base,folds,v,_=ev.run_market(s,h,months)
    beta=np.zeros((G,N,3,D),np.float32)
    prev=last=None
    chunks=[]
    sums=np.zeros((N,G))
    for mo in months:
        file=f"{s}-{mo}.parquet"
        if not (ROWS/file).exists():
            continue
        z=pd.read_parquet(ROWS/file,filters=[("h","=",int(h))])
        if z.empty:
            continue
        f=pd.read_parquet(FEAT/file,filters=[("h","=",int(h))])
        t=z.t.to_numpy()
        np.testing.assert_array_equal(f.t,t)
        x=f[[f"x{k}" for k in range(D)]].to_numpy(np.float32)
        M=ms(pd.Timestamp(mo+"-01",tz="UTC"))//MIN
        perm=ev.orders(t,M)
        refresh=M+60+h
        current=None
        if last is not None:
            assert last+h<=refresh-60
            current=beta.copy()
        for state,a in [(prev,t<refresh),(current,t>=refresh)]:
            mask=a&(t%h==0)
            if state is None or not mask.any():
                continue
            pred=predict(state,x[mask])
            ix=perm[:,mask]
            r,tie,b,fu=[z[key].to_numpy()[ix][:,:,None] for key in ["ret","tie","barrier","funding"]]
            sums+=np.where(np.isfinite(fu),ev.pnl(pred,r,tie,b,fu),0).sum(1)
            rec=pd.DataFrame(pred[0],columns=names)
            rec["t"]=t[mask]
            chunks.append(rec)
        prev=current
        fit(beta,x,z.y.to_numpy()[perm],ev.unique(t,h))
        last=int(t[-1]+h)
    full=pd.concat(chunks).sort_values("t").reset_index(drop=True)
    np.testing.assert_array_equal(full.t,base.t)
    if s!="ETHUSDT":
        np.testing.assert_array_equal(full.btc_lead,full.position)
    if not s.startswith("XA"):
        np.testing.assert_array_equal(full.macro,full.calendar)
    for k in names:
        base[k]=full[k]
    return base,np.column_stack([sums,v]),folds

def measures(d):
    original=ev.NAMES
    try:
        ev.NAMES=all_names
        return ev.summary(d)
    finally:
        ev.NAMES=original

def bounds(daily):
    days=np.arange(min(x.index.min() for x in daily.values()),max(x.index.max() for x in daily.values())+1)
    n=len(days)
    starts=np.random.default_rng(SEED).integers(n,size=(3000,(n+6)//7))
    w=np.array([np.bincount(((i[:,None]+np.arange(7))%n).ravel()[:n],minlength=n) for i in starts],float)
    for s,d in daily.items():
        m=w@d.reindex(days,fill_value=0).to_numpy()
        hits,trades,net=np.split(m[:,2:],3,axis=1)
        means=ev.div(net,m[:,1,None])
        a=means[:,:G]
        prev=np.column_stack([means[:,G],a[:,:-1]])
        out={}
        for key,z in dict(accuracy=ev.div(hits[:,:G],m[:,0,None]),trade=ev.div(net[:,:G],trades[:,:G]),
                          opp=a,delta=a-prev,best=a-means[:,G:].max(axis=1,keepdims=True)).items():
            out[key+"_lo"],out[key+"_hi"]=np.nanpercentile(z,[2.5,97.5],axis=0)
        yield s,out

def horizon(h):
    frames,sums,daily,tables={},{},{},{}
    months,ledgers,folds=[],[],[]
    cov=pd.read_csv(R2/"coverage.csv")
    p2=pd.read_csv(R2/"placebo.csv")
    for s in MARKETS:
        frames[s],sums[s],f=market(s,h,cov[cov.market==s].month)
        folds+=f
        print("Fit",h,s,len(frames[s]),flush=True)
    frames["ALL"]=pd.concat(frames.values(),ignore_index=True)
    sums["ALL"]=sum(sums.values())
    for s,d in frames.items():
        table,daily[s],net=measures(d)
        counts=int(d.funding.notna().sum())
        values=sums[s]/counts
        np.testing.assert_allclose(values[0],table.net_opportunity_bp,atol=1e-7)
        ref=p2[(p2.market==s)&(p2.h==h)].sort_values("run")
        np.testing.assert_allclose(values[:,G:],ref[ev.NAMES],atol=1e-7)
        gap=values[:,:G]-values[:,G:].max(axis=1,keepdims=True)
        diff=values[:,:G]-values[:,[G]+list(range(G-1))]
        tab=table.iloc[:G].copy()
        tab["best_baseline"]=ev.NAMES[int(values[0,G:].argmax())]
        tab["best_bp"]=gap[0]
        tab["delta_bp"]=diff[0]
        tab["prior"]=["selected"]+names[:-1]
        tab["null_p"]=(1+(gap[1:]>=gap[0]-1e-10).sum(0))/N
        tab["adjusted_p"]=np.minimum(1,tab.null_p*family)
        tab["independent_for_1bp"]=np.ceil(((norm.ppf(1-.025/family)+norm.ppf(.80))*np.nanstd(net[:,:G],axis=0,ddof=1))**2)
        tab["history"]="insufficient history" if s.startswith("XA") else "exploratory"
        ledgers.append(pd.DataFrame(gap,columns=names).assign(run=np.arange(N),market=s,h=h))
        m=[]
        for mo,group in d.groupby(pd.to_datetime(d.t,unit="m",utc=True).dt.strftime("%Y-%m")):
            score=measures(group)[0].iloc[:G].copy()
            m.append(score.assign(month=mo,market=s,h=h))
        m=pd.concat(m,ignore_index=True)
        months.append(m)
        for i,k in enumerate(names):
            a=m[(m.model==k)&(m.known>0)]
            rest=a.drop(a.net_opportunity_bp.idxmax())
            tab.loc[i,["months","positive","ex_best_bp"]]=[len(a),int((a.total_bp>0).sum()),float(ev.div(rest.total_bp.sum(),rest.priced_trades.sum()))]
        tables[s]=tab.assign(market=s,h=h)
    for s,ci in bounds(daily):
        for k,v in ci.items():
            tables[s][k]=v
    tab=pd.concat(tables.values(),ignore_index=True)
    tab["economic_pass"]=(tab.trade_lo>0)&(tab.best_lo>0)&(tab.positive>=.70*tab.months)&(tab.ex_best_bp>0)
    tab["pass_all"]=tab.economic_pass&(tab.adjusted_p<.05)&(tab.priced_trades>=tab.independent_for_1bp)
    assert not tab.pass_all.any(),"Independent power review required"
    return tab,pd.concat(months,ignore_index=True),pd.concat(ledgers,ignore_index=True),pd.DataFrame(folds)

def run():
    init3()
    results=[]
    with threadpool_limits(limits=1),warnings.catch_warnings():
        warnings.simplefilter("ignore",RuntimeWarning)
        for h in HORIZONS:
            conf=f"H={h}, "+settings
            with log3("Paired incremental value of the six groups and matched returns control",conf) as r:
                z=horizon(h)
                results.append(z)
                for key,table in zip(["scores","months","placebo","folds"],z):
                    table.to_csv(REP/f"{key}-{h}.csv",index=False)
                b=z[0]
                r.update(rows=len(b),passed=int(b.pass_all.sum()),pooled_bp=b[b.market=="ALL"].net_opportunity_bp.round(5).tolist())
                print("Evaluated",h,r,flush=True)
            ledger=REP/"experiments.csv"
            count=int(pd.read_csv(ledger).trial_count.max())
            for i in range(N):
                rows=z[2][z[2].run==i]
                for j,k in enumerate(names):
                    detail={row.market:round(getattr(row,k),6) for row in rows.itertuples()}
                    record(ledger,date_utc=now(),trial_count=count+i*G+j+1,hypothesis="Net per opportunity vs strongest control",
                           settings=conf+f", through {k}, block null {i}" if i else conf+f", through {k}, observed",
                           results=str(detail),runtime="Colab CPU")
    for key,parts in zip(["scores","months","placebo","folds"],zip(*results)):
        pd.concat(parts,ignore_index=True).to_csv(REP/f"{key}.csv",index=False)
    scores=pd.read_csv(REP/"scores.csv")
    folds=pd.read_csv(REP/"folds.csv")
    assert len(scores)==105 and len(folds)==562 and (folds.embargo>=folds.h).all()
    print("Checked",len(scores),"comparisons",len(folds),"folds",N-1,"full nulls each",int(scores.pass_all.sum()),"passed")
