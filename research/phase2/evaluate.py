"""Phase 2. Block nulls and time-ordered selection. Only the original five sign features."""
from ia_sources import (trial,record,now,MARKETS,OUT,ms,MIN,STOP,SEED,REPS,ROOT)
from ia_targets import ROWS,HORIZONS,LEAD,pnl
from ia_fit import logistic,stats,orders,choose,BITS,K
from threadpoolctl import threadpool_limits
import numpy as np
import pandas as pd
from collections import deque
import warnings

NAMES=["selected","past_majority","always_up","previous","momentum_4h","logit_aligned","always_down","abstain"]
R=REPS+1
L=len(NAMES)
CL=np.array([0,-1,1])
SET=("60m lead, expanding vs last six UTC months by prior multiclass Brier, 30m training, "
     "test at UTC multiples of horizon, full-horizon purge and gap, 1/2/4/8/12h signs, "
     "OVR logistic L2 1/10, 10+2bp assumed RT plus signed funding, barriers max(18bp,0.5 SD30), "
     "both stop levels same minute lose, timeout at close, seed 170183")


def unique(t,h):
    if not len(t):
        return np.empty(0)
    assert (np.diff(t)>0).all() and (t%30==0).all()
    j=(t-t[0])//30
    m=h//30
    n=j[-1]+m+1
    count=(np.bincount(j,minlength=n)-np.bincount(j+m,minlength=n)).cumsum()
    cum=np.r_[0,np.cumsum(1/np.maximum(count,1))]
    return (cum[j+m]-cum[j])/m


def grouped(x,y,w):
    # Each class receives a separate binary logistic fit.
    n,up=stats(x,(y[:,None,:]==CL[None,:,None]).reshape(R*3,len(x)),w)
    return np.r_[n[None,:],up]


def fit(g):
    p=logistic(g[0],g[1:]).reshape(R,3,K).transpose(0,2,1)
    return p/p.sum(2,keepdims=True)


def freeze(full,tail,base,loss,last,call,h):
    if last+h>call:
        raise ValueError("Training or selection inside embargo")
    majority=CL[base[1:].sum(1).reshape(R,3).argmax(1)]
    return np.stack([fit(full),fit(tail)]),fit(base),choose(loss),majority


def predict(policy,x):
    paths,control,pick,maj=policy
    ps=paths[:,:,x,:]
    signal=CL[ps[pick,np.arange(R)].argmax(2)]
    constant=lambda a:np.broadcast_to(a,signal.shape)
    calls=np.stack([signal,constant(maj[:,None]),constant(1),constant(2*BITS[x,0]-1),
                    constant(2*BITS[x,2]-1),CL[control[:,x].argmax(2)],constant(-1),constant(0)],2)
    return calls,ps


def run_market(s,h,months):
    loss=np.zeros((2,R))
    full=np.zeros((1+3*R,K))
    base=full.copy()
    tail=deque(maxlen=6)
    active=last=None
    blocks=[]
    receipt=[]
    sums=np.zeros((R,L))
    selections=np.zeros(R,int)
    for mo in months:
        start=pd.Timestamp(mo+"-01",tz="UTC")
        M=ms(start)//MIN
        E=ms(min(start+pd.offsets.MonthBegin(),STOP))//MIN
        path=ROWS/f"{s}-{mo}.parquet"
        if not path.exists():
            continue
        frame=pd.read_parquet(path,filters=[("h","=",int(h))])
        if frame.empty:
            if last is not None:
                tail.append(np.zeros_like(full))
            continue
        t=frame.t.to_numpy()
        code=frame.code.to_numpy()
        assert (t>=M).all() and (t+h<=E).all() and (np.diff(t)>0).all()
        perm=orders(t,M)
        y=frame.y.to_numpy()[perm]
        aligned=t%h==0
        refresh=M+LEAD+h
        pending=None
        if base[0].sum():
            pending=freeze(full,sum(tail),base,loss,last,refresh-LEAD,h)
            selections+=pending[2]
            receipt.append(dict(market=s,h=h,month=mo,latest_train_deadline=last,
                     earliest_new_call=refresh-LEAD,embargo=refresh-LEAD-last,
                     train_equivalent=full[0].sum(),aligned_train=base[0].sum(),
                     prior_full=loss[0,0],prior_recent=loss[1,0],short=int(pending[2][0])))
        for state,mask in [(active,aligned&(t<refresh)),(pending,aligned&(t>=refresh))]:
            if state is None or not mask.any():
                continue
            calls,ps=predict(state,code[mask])
            truth=y[:,mask]
            loss+=((ps-(truth[:,:,None]==CL))**2).sum((2,3))
            a=perm[:,mask]
            ret,tie,barrier,funding=[frame[key].to_numpy()[a][:,:,None]
                                     for key in ["ret","tie","barrier","funding"]]
            net=pnl(calls,ret,tie,barrier,funding)
            sums+=np.where(np.isfinite(funding),net,0.).sum(1)
            d=frame.loc[mask,["t","y","ret","barrier","elapsed","tie","timeout","funding"]].copy()
            d[NAMES]=calls[0]
            blocks.append(d)
        active=pending
        # Release outcomes and selection losses only after the whole month's
        # fixed deadlines. No labels straddling the training boundary enter.
        upd=grouped(code,y,unique(t,h))
        full+=upd
        tail.append(upd)
        if aligned.any():
            base+=grouped(code[aligned],y[:,aligned],np.ones(aligned.sum()))
        last=int(t[-1]+h)
    assert blocks
    d=pd.concat(blocks,ignore_index=True)
    assert (np.diff(d.t)>=h).all() and (d.t%h==0).all()
    return d,receipt,sums,selections


def div(x,n):
    return np.divide(x,n,out=np.full(np.broadcast_shapes(np.shape(x),np.shape(n)),np.nan),where=np.asarray(n)>0)


def summary(d):
    side=d[NAMES].to_numpy()
    y,ret,tie,b,f,timeout=[d[k].to_numpy()[:,None] for k in ["y","ret","tie","barrier","funding","timeout"]]
    known=np.isfinite(f)
    live=side!=0
    priced=known&live
    raw=np.where(live,np.where(tie,-b,ret*side),0.)
    net=pnl(side,ret,tie,b,f)
    valid_net=np.where(known,net,0.)
    hits=(side==y)
    wins=(raw>0)&priced
    other=priced&~wins
    A=div((valid_net*wins).sum(0),wins.sum(0))
    B=div((valid_net*other).sum(0),other.sum(0))
    count=priced.sum(0)
    total=valid_net.sum(0)
    table=pd.DataFrame(dict(model=NAMES,n=len(d),known=int(known.sum()),trades=live.sum(0),
            priced_trades=count,coverage=live.mean(0),accuracy=hits.mean(0),
            direction_hit=div((hits&live).sum(0),live.sum(0)),
            gross_win_rate=div(wins.sum(0),count),break_even=np.where(A>B,-B/(A-B),np.nan),
            gross_bp=div(raw.sum(0),live.sum(0)),funding_bp=div(np.where(priced,side*f,0.).sum(0),count),
            net_trade_bp=div(total,count),net_opportunity_bp=div(total,known.sum()),
            double_losses=(tie&live).sum(0),timeout_trades=(timeout&live).sum(0),
            timeout_gross_bp=div(np.where(timeout&live,raw,0.).sum(0),(timeout&live).sum(0)),
            total_bp=total))
    daily=pd.DataFrame(np.column_stack([np.ones(len(d)),known,hits,priced,valid_net]))
    daily.index=d.t.to_numpy()//1440
    return table,daily.groupby(level=0).sum(),np.where(priced,net,np.nan)


def bootstrap(daily,reps=3000):
    days=np.arange(min(d.index.min() for d in daily.values()),1+max(d.index.max() for d in daily.values()))
    n=len(days)
    rng=np.random.default_rng(SEED)
    start=rng.integers(n,size=(reps,(n+6)//7))
    weights=np.array([np.bincount(((s[:,None]+np.arange(7))%n).ravel()[:n],minlength=n)
                      for s in start],float)
    out={}
    for s,d in daily.items():
        m=weights@d.reindex(days,fill_value=0).to_numpy()
        hit,trade,net=np.split(m[:,2:],3,axis=1)
        value=div(net,m[:,1,None])
        best=value[:,0]-np.max(value[:,1:],axis=1)
        ci={}
        for key,a in [("acc",div(hit,m[:,0,None])),("trade",div(net,trade)),("opp",value),
                      ("vs_row",value[:,0,None]-value),("vs_best",best)]:
            ci[key+"_lo"],ci[key+"_hi"]=np.nanpercentile(a,[2.5,97.5],axis=0)
        out[s]=ci
    return out


def horizon(h):
    from scipy.stats import norm
    cov=pd.read_csv(OUT/"coverage.csv")
    frames,daily,sums,choices={},{},{},{}
    folds,monthly,tables,nulls=[],[],[],[]
    for s in MARKETS:
        d,f,v,c=run_market(s,h,cov[cov.market==s].month)
        frames[s]=d
        sums[s]=v
        choices[s]=c
        folds+=f
        print(h,s,len(f),"updates",len(d),"calls",flush=True)
    frames["ALL"]=pd.concat(frames.values(),ignore_index=True)
    sums["ALL"]=sum(sums.values())
    choices["ALL"]=sum(choices.values())
    for s,d in frames.items():
        table,daily[s],net=summary(d)
        table=table.assign(market=s,h=h,history="insufficient history" if s.startswith("XA") else "exploratory",
            up=int((d.y==1).sum()),down=int((d.y==-1).sum()),timeouts=int(d.timeout.sum()),
            ties=int(d.tie.sum()),barrier_bp=d.barrier.mean())
        np.testing.assert_allclose(table.total_bp,sums[s][0],atol=1e-7)
        values=sums[s]/d.funding.notna().sum()
        diff=values[:,0]-np.max(values[:,1:],axis=1)
        p=(1+(diff[1:]>=diff[0]-1e-12).sum())/R
        table["selected_placebo_p"]=p
        table["selected_adjusted_p"]=min(1,p*15)
        table["independent_for_1bp"]=np.ceil(((norm.ppf(1-.05/30)+norm.ppf(.8))*np.nanstd(net,axis=0,ddof=1))**2)
        nulls.append(pd.DataFrame(values,columns=NAMES).assign(market=s,h=h,run=np.arange(R),
                     short_updates=choices[s],vs_best=diff))
        for mo,group in d.groupby(pd.to_datetime(d.t,unit="m",utc=True).dt.strftime("%Y-%m")):
            mm,_,_=summary(group)
            monthly.append(mm.assign(h=h,month=mo,market=s))
        tables.append(table)
    ci=bootstrap(daily)
    m=pd.concat(monthly,ignore_index=True)
    for s,tab in zip(frames,tables):
        for k,v in ci[s].items():
            tab[k]=v
        z=m[(m.market==s)&(m.model=="selected")&(m.known>0)]
        tab["selected_months"]=len(z)
        tab["selected_positive"]=int((z.total_bp>0).sum())
        rest=z.drop(z.net_opportunity_bp.idxmax())
        tab["selected_ex_best_bp"]=div(rest.total_bp.sum(),rest.priced_trades.sum())
    return pd.concat(tables,ignore_index=True),m,pd.DataFrame(folds),pd.concat(nulls,ignore_index=True)


def evaluate():
    all_runs=[]
    with threadpool_limits(limits=1),warnings.catch_warnings():
        warnings.filterwarnings("ignore",category=RuntimeWarning,message="All-NaN slice encountered|Degrees of freedom.*")
        for h in HORIZONS:
            settings=f"H={h} minutes, "+SET
            with trial("Do timed barriers beat all controls after costs?",settings) as result:
                run=horizon(h)
                all_runs.append(run)
                z=run[0]
                for row in z[z.model=="selected"].itertuples():
                    result[row.market]=[round(v,6) for v in [row.accuracy,row.coverage,row.net_trade_bp,row.net_opportunity_bp]]
                for key,table in zip(["scores","months","folds","placebo"],run):
                    table.to_csv(OUT/f"{key}-{h}.csv",index=False)
                print(h,"complete",result,flush=True)
            ledger=OUT/"experiments.csv"
            count=int(pd.read_csv(ledger).trial_count.max())
            for i in range(1,R):
                batch=run[3]
                res={r.market:round(r.vs_best,7) for r in batch[batch.run==i].itertuples()}
                record(ledger,date_utc=now(),trial_count=count+i,hypothesis="Shuffled outcomes vs best control, bp per opportunity",
                       settings=settings+f", full refit and selection, weekly block null {i}",
                       results=str(res),runtime="Colab CPU")
    for key,parts in zip(["scores","months","folds","placebo"],zip(*all_runs)):
        pd.concat(parts,ignore_index=True).to_csv(OUT/f"{key}.csv",index=False)
