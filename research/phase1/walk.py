"""Batched exact binomial logistic fits for fixed binary return inputs."""
from collections import deque
import numpy as np
import pandas as pd
from scipy.special import expit
from history import (ROOT, OUT, DATA, MARKETS, MIN, LEAD, HORIZON, GAP, LAGS,
                     START, STOP, REPS, SEED, ms, trial, record, now, cpu_only)

FEE, SLIP = 10., 2.  # basis points, round trip
NAMES = ("selected","past_majority","always_up","previous","momentum_4h","logit_hourly","always_non_up")
K = 1 << len(LAGS)
BITS = (np.arange(K)[:,None] >> np.arange(len(LAGS))) & 1
X = np.column_stack([np.ones(K), 2*BITS-1])
PENALTY = np.diag([1.] + [10.] * len(LAGS))
SETTINGS = ("1h lead/target, UTC month +2h refresh, 60m embargo, threshold 0.5, "
            "30m overlap-weighted logistic expanding vs trailing six months by prior Brier, "
            "hourly returns-only logistic control, sign lags 1/2/4/8/12h, L2 1/10, "
            "assume 10bp fee + 2bp slippage RT, signed entry funding, seed 170183")


def uniqueness(t):
    """Average reciprocal number of labels covering each of two half hours."""
    if len(t) == 0:
        return np.empty(0)
    assert (t%30==0).all() and (np.diff(t)>0).all()
    other = (np.diff(t)==30).astype(int)
    return .5/(1+np.r_[0,other]) + .5/(1+np.r_[other,0])


def training_mask(t, first_call):
    closed = t+HORIZON
    return closed<=first_call-GAP


def logistic(n, up):
    # Binning identical predictor vectors is lossless. One Newton solve per
    # permutation, using its own labels, intercept and coefficients.
    assert up.shape[1]==len(X) and np.all(up>=0) and np.all(up<=n+1e-8)
    b = np.zeros((len(up),X.shape[1]))
    for _ in range(30):
        p = expit(b@X.T)
        g = (n*p-up)@X+b@PENALTY
        if np.max(abs(g)) < 1e-7:
            return p
        h = X.T@((n*p*(1.-p))[:,:,None]*X)+PENALTY
        delta = np.linalg.solve(h,g[...,None])[...,0]
        # Limit each Newton update on thin or nearly separated samples.
        b -= delta / np.maximum(1,abs(delta@X.T).max(1,keepdims=True)/2)
    raise ArithmeticError("Logistic fit did not converge")


def stats(x, y, w):
    n = np.bincount(x,weights=w,minlength=K)
    # y.shape = (trials, observations)
    u = np.array([np.bincount(x,weights=w*a,minlength=K) for a in y])
    return n,u


def orders(t, month, reps=REPS):
    """Shuffle whole calendar-week fragments within each historical month.

    Shared random order across markets, including any shorter final block.
    Missing calls stay missing. No other month's outcomes enter a fit.
    """
    weeks = (t-month)//(7*1440)
    groups = [np.flatnonzero(weeks==k) for k in range(5)]
    out = [np.arange(len(t))]
    for run in range(1,reps+1):
        rng = np.random.default_rng([SEED,int(month),run])
        out.append(np.concatenate([groups[j] for j in rng.permutation(5)]))
    return np.array(out)


def choose(loss):
    # Expanding wins ties. Switching uses only earlier settled hourly calls.
    return (loss[1] < loss[0]).astype(int)


def policy(total, short, hourly, loss, newest, first_call):
    if newest>first_call-GAP:
        raise ValueError("A label crosses the embargo")
    full = logistic(*total)
    recent = logistic(*short)
    base = logistic(*hourly)
    pick = choose(loss)
    majority = (2*hourly[1].sum(1)>=hourly[0].sum()).astype(float)
    return (np.stack([full,recent]),base,pick,majority)


def decisions(policy_state, code):
    both,base,pick,majority = policy_state
    p = both[pick,np.arange(len(pick))][:,code]
    broadcast = lambda v: np.broadcast_to(v,p.shape)
    return np.stack([p, broadcast(majority[:,None]), np.ones_like(p),
                     broadcast(BITS[code,0]), broadcast(BITS[code,2]),
                     base[:,code], np.zeros_like(p)],axis=2)


def roll(symbol, coverage):
    R = REPS+1
    total = [np.zeros(K),np.zeros((R,K))]
    hourly = [np.zeros(K),np.zeros((R,K))]
    tail = deque(maxlen=6)
    loss = np.zeros((2,R))
    active = pending = None
    newest = None
    issued = unpriced = missing = 0
    folds,parts = [],[]
    gross_sum = np.zeros((R,len(NAMES)))
    net_sum = np.zeros_like(gross_sum)
    hit_sum = np.zeros_like(gross_sum)
    selections = np.zeros(R,dtype=int)
    for month in coverage.month:
        start = pd.Timestamp(month+"-01",tz="UTC")
        M = ms(start)//MIN
        end = min(start+pd.offsets.MonthBegin(),STOP)
        name = DATA/f"{symbol}-{month}.parquet"
        frame = pd.read_parquet(name)
        assert frame.t.is_unique and frame.t.is_monotonic_increasing
        assert ((frame.t>=M)&(frame.t+60<=ms(end)//MIN)).all()
        rows = frame[frame.ret.notna()]
        t = rows.t.to_numpy()
        code = rows.code.to_numpy()
        r = rows.ret.to_numpy()*10000
        f = rows.funding.to_numpy()*10000
        order = orders(t,M)
        returns = r[order]
        y = returns>0
        hour = t%60==0
        # Midnight fit. Use last month's frozen policy for the two targets
        # whose forecast times have not yet cleared the one-hour embargo.
        refresh = M+LEAD+GAP
        if newest is not None and hourly[0].sum()>0:
            short = [sum(z[j] for z in tail) for j in (0,1)]
            pending = policy(total,short,hourly,loss,newest,refresh-LEAD)
            selections += pending[2]
            folds.append(dict(market=symbol,month=month,last_train_end=newest,
                first_new_call=refresh-LEAD,first_new_open=refresh,embargo=refresh-LEAD-newest,
                train_hours=int(hourly[0].sum()),effective_train=float(total[0].sum()),
                choice=("expanding","6m")[pending[2][0]],prior_brier_sum_full=loss[0,0],
                prior_brier_sum_short=loss[1,0]))
        for use,mask in ((active,hour & (t<refresh)),(pending,hour & (t>=refresh))):
            if use is None:
                continue
            valid_time = (frame.t<refresh) if use is active else (frame.t>=refresh)
            n_issued = int(((frame.t%60==0)&valid_time).sum())
            issued += n_issued
            missing += n_issued-int(mask.sum())
            if not mask.any():
                continue
            pred = decisions(use,code[mask])
            truth = y[:,mask,None]
            calls = pred>=.5
            side = 2.*calls-1.
            raw = side*returns[:,mask,None]
            net = raw-FEE-SLIP-side*f[None,mask,None]
            costed = np.isfinite(f[mask])
            unpriced += int((~costed).sum())
            gross_sum += raw.sum(1)
            net_sum += np.nansum(net,axis=1)
            hit_sum += (calls==truth).sum(1)
            loss += ((use[0][:,:,code[mask]]-truth[:,:,0])**2).sum(2)
            real = dict(market=symbol,t=t[mask],ret=r[mask],funding=f[mask],
                        up=y[0,mask].astype(int))
            for j,key in enumerate(NAMES):
                real[key] = pred[0,:,j]
            parts.append(pd.DataFrame(real))
        active = pending
        if not len(t):
            continue
        assert training_mask(t,ms(end)//MIN+GAP).all()
        # The last staggered open at 23:30 is omitted at every month end.
        # The 23:00 label closes exactly at the cutoff. Inter-month overlaps
        # are therefore impossible. Hourly labels have weight one.
        w = uniqueness(t)
        change = stats(code,y,w)
        tail.append(change)
        hstat = stats(code[hour],y[:,hour],np.ones(hour.sum()))
        for j in (0,1):
            total[j] += change[j]
            hourly[j] += hstat[j]
        newest = int(t.max()+HORIZON)
    assert parts and folds
    out = pd.concat(parts,ignore_index=True)
    assert len(out)==issued-missing and out.t.is_unique
    counts = np.array([len(out), len(out)-unpriced])
    return out,folds,dict(issued=issued,missing=missing,unpriced=unpriced),(
        counts,hit_sum,gross_sum,net_sum,selections)


def daily_table(d):
    p = d[list(NAMES)].to_numpy()
    side = (p>=.5)*2.-1.
    y = d.up.to_numpy()[:,None]
    raw = d.ret.to_numpy()[:,None]*side
    funding = d.funding.to_numpy()[:,None]*side
    net = raw-FEE-SLIP-funding
    hit = (p>=.5)==y
    known = np.isfinite(net[:,0])
    # Full-cost break-even hit rate conditional on observed payoffs for
    # hits and misses, with flat closes included as non-up.
    a = np.nanmean(np.where(hit,net,np.nan),axis=0)
    b = np.nanmean(np.where(~hit,net,np.nan),axis=0)
    be = np.divide(-b,a-b,out=np.full_like(a,np.nan),where=a>b)
    up = y[:,0].astype(bool)
    metrics = dict(n=len(p),priced=int(known.sum()),accuracy=hit.mean(0),
                   balanced=(hit[up].mean(0)+hit[~up].mean(0))/2,
                   brier=((p-y)**2).mean(0),gross_bp=raw.mean(0),
                   funding_bp=np.nanmean(funding,axis=0),net_bp=np.nanmean(net,axis=0),
                   break_even=be,fee_slip_only_bp=raw.mean(0)-FEE-SLIP)
    z = pd.DataFrame(dict(model=NAMES,**metrics))
    daily = pd.DataFrame(np.column_stack([np.ones(len(p)),known,hit,np.nan_to_num(net)]))
    daily.index = d.t.to_numpy()//1440
    return z,daily.groupby(level=0).sum()


def bootstrap(groups, reps=3000):
    """Paired circular moving blocks of seven UTC days, including empty days."""
    first = min(z.index.min() for z in groups.values())
    last = max(z.index.max() for z in groups.values())
    days = np.arange(first,last+1)
    rng = np.random.default_rng(SEED)
    n = len(days)
    starts = rng.integers(0,n,(reps,(n+6)//7))
    # Shared multiplicities, preserving the same markets and calls in each draw.
    freq = np.array([np.bincount(((s[:,None]+np.arange(7))%n).ravel()[:n],
                                 minlength=n) for s in starts],dtype=float)
    result = {}
    for market,z in groups.items():
        vals = freq@z.reindex(days,fill_value=0).to_numpy()
        with np.errstate(divide="ignore",invalid="ignore"):
            acc = vals[:,2:2+len(NAMES)]/vals[:,0,None]
            net = vals[:,2+len(NAMES):]/vals[:,1,None]
        a = np.nanpercentile(acc,[2.5,97.5],axis=0)
        b = np.nanpercentile(net,[2.5,97.5],axis=0)
        diff = np.nanpercentile(net[:,0,None]-net,[2.5,97.5],axis=0)
        best = np.nanpercentile(net[:,0]-np.max(net[:,1:],1),[2.5,97.5])
        result[market] = dict(acc_lo=a[0],acc_hi=a[1],net_lo=b[0],net_hi=b[1],
            selected_minus_row_lo=diff[0],selected_minus_row_hi=diff[1],
            selected_minus_best_lo=best[0],selected_minus_best_hi=best[1])
    return result


def summarize(frames, totals, coverage, diagnostics):
    frames["ALL"] = pd.concat(frames.values(),ignore_index=True)
    totals["ALL"] = tuple(sum(q) for q in zip(*totals.values()))
    groups, stats_by_market, monthly, placebos, power = {},{},[],[],[]
    for symbol,d in frames.items():
        z,groups[symbol] = daily_table(d)
        sub = coverage if symbol=="ALL" else coverage[coverage.market==symbol]
        first,last = pd.Timestamp(sub.iloc[0]["first"]),pd.Timestamp(sub.iloc[-1]["last"])
        status = "insufficient history" if last<first+pd.DateOffset(years=2) else "exploratory"
        z = z.assign(market=symbol,horizon_min=60,lead_min=60,history=status)
        stats_by_market[symbol] = z
        counts,hit,raw,net,choices = totals[symbol]
        assert counts[0]==len(d) and counts[1]==d.funding.notna().sum()
        np.testing.assert_allclose(hit[0]/counts[0],z.accuracy)
        np.testing.assert_allclose(raw[0]/counts[0],z.gross_bp,atol=1e-9)
        if counts[1]:
            np.testing.assert_allclose(net[0]/counts[1],z.net_bp,atol=1e-9)
        else:
            net[:] = np.nan
        adj = net/max(1,counts[1])
        value = adj[:,0]-np.max(adj[:,1:],axis=1)
        for i in range(REPS+1):
            row = dict(market=symbol,run=i,accuracy=hit[i,0]/counts[0],short_fits=int(choices[i]),
                       net_bp=adj[i,0],diff_best_bp=value[i])
            row.update({key+"_bp":adj[i,j] for j,key in enumerate(NAMES[1:],1)})
            placebos.append(row)
        dmonth = pd.to_datetime(d.t,unit="m",utc=True).dt.strftime("%Y-%m")
        for mo,x in d.groupby(dmonth):
            mm,_ = daily_table(x)
            monthly.append(mm.assign(market=symbol,month=mo))
        side = (d.selected.to_numpy()>=.5)*2.-1.
        pnl = (d.ret.to_numpy()-d.funding.to_numpy())*side-FEE-SLIP
        # Planning scenario: one bp of net edge, 80% power, two-sided
        # family alpha .05/5 (4 markets and pooled). No positive edge assumed.
        from scipy.stats import norm
        sd = np.nanstd(pnl,ddof=1)
        power.append(dict(market=symbol,sd_bp=sd,effect_bp=1.,
            independent_calls=np.ceil(((norm.ppf(.995)+norm.ppf(.80))*sd)**2)))
    CIs = bootstrap(groups)
    m = pd.concat(monthly,ignore_index=True)
    m.to_csv(OUT/"months.csv",index=False)
    p = pd.DataFrame(placebos)
    p.to_csv(OUT/"placebo.csv",index=False)
    pd.DataFrame(power).to_csv(OUT/"power.csv",index=False)
    summary = []
    for sym,z in stats_by_market.items():
        sel = m[(m.market==sym)&(m.model=="selected")].dropna(subset=["net_bp"])
        seq = sel.net_bp.to_numpy()
        n = sel.priced.to_numpy()
        keep = np.argsort(seq)[:-1]
        rest = np.average(seq[keep],weights=n[keep]) if len(keep) else np.nan
        compare = p[p.market==sym].diff_best_bp.to_numpy()
        tail = (1+np.sum(compare[1:]>=compare[0]))/(1+REPS) if np.isfinite(compare).all() else np.nan
        summary.append(z.assign(**CIs[sym],priced_months=len(n),
            selected_positive_months=int((seq>0).sum()),selected_ex_best_bp=rest,
            selected_placebo_p=tail,selected_adjusted_p=np.minimum(1.,5*tail)))
    scores = pd.concat(summary,ignore_index=True)
    scores.to_csv(OUT/"scores.csv",index=False)
    return scores,p


def evaluate():
    cpu_only()
    import warnings
    from threadpoolctl import threadpool_limits
    coverage = pd.read_csv(OUT/"coverage.csv")
    frames,totals,diagnostics,folds = {},{},[],[]
    with trial("Does staggered logistic beat all controls after costs?",SETTINGS+f", {REPS} nulls",
               count=1) as log, threadpool_limits(limits=1), warnings.catch_warnings():
        warnings.filterwarnings("ignore",category=RuntimeWarning,message="Mean of empty slice|All-NaN slice encountered|Degrees of freedom.*")
        for s in MARKETS:
            d,f,diag,sums = roll(s,coverage[coverage.market==s])
            frames[s],totals[s] = d,sums
            folds.extend(f)
            diagnostics.append(dict(market=s,**diag))
            log[s] = diag
            print(s,"completed",len(f),"refreshes",len(d),"scored",flush=True)
        pd.DataFrame(folds).to_csv(OUT/"folds.csv",index=False)
        pd.DataFrame(diagnostics).to_csv(OUT/"diagnostics.csv",index=False)
        scores,p = summarize(frames,totals,coverage,diagnostics)
        log.update({m:round(v,5) for m,v in zip(NAMES,scores[scores.market=="ALL"].net_bp)})
    ledger = OUT/"experiments.csv"
    count = int(pd.read_csv(ledger).trial_count.max())
    for i in range(1,REPS+1):
        rows = p[p.run==i]
        score = {r.market: [round(r.accuracy,6),round(r.net_bp,5),round(r.diff_best_bp,5)]
                 for r in rows.itertuples()}
        record(ledger,date_utc=now(),trial_count=count+i,hypothesis="Calendar block null vs best baseline",
               settings=SETTINGS+f", within-month seven-day block permutation {i}, full reselection",
               results=str(score),runtime="Colab CPU")
    print("Complete placebo searches",REPS," | paired seven-day bootstrap replicates",3000)
    print(scores[["market","model","n","priced","accuracy","net_bp","break_even"]].round(5).to_string(index=False))
    print(scores[scores.model=="selected"][["market","net_lo","net_hi","selected_minus_best_lo",
        "selected_minus_best_hi","selected_adjusted_p","selected_positive_months","priced_months"]].round(5).to_string(index=False))
    return scores
