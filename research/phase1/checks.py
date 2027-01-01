"""In-memory invariance tests. No external files, market observations or estimates."""
import numpy as np
import pandas as pd
from history import (DECM, START, STOP, LEAD, HORIZON, source, past, ms, trial, MIN,
                     reduce_month, funding_cost, GAP)
from walk import (policy, stats, choose, uniqueness, orders, logistic, training_mask,
                  X, PENALTY, NAMES, decisions, bootstrap)


def rejects(f):
    try:
        f()
    except (ValueError, AssertionError):
        return
    raise AssertionError("Unsafe request accepted")


def check():
    with trial("Leakage, solver, window, availability and resampling invariants",
               "Deterministic unit fixtures only, no market study") as log:
        day = pd.Timedelta(days=1)
        assert source("BTCUSDT",STOP-day,STOP).endswith("2026-12-30.zip")
        rejects(lambda: source("BTCUSDT",STOP,STOP+day))
        rejects(lambda: source("BTCUSDT",DECM,DECM+pd.offsets.MonthBegin()))
        rejects(lambda: source("ETHUSDT",START-day,START))
        log["archive_boundary"] = "pass"
        a = np.ones((1200,3))
        a[:,0] = np.arange(len(a))+1
        a[:,1] = a[:,0]+.5
        t = np.array([900,1020])
        valid, code = past(a,t)
        assert valid.all() and (code==31).all()
        for i,u in enumerate(t):
            b = a.copy()
            b[u-LEAD:] = np.nan
            for v in [b,b[:u-LEAD]]:
                ok,x = past(v,np.array([u]))
                assert ok[0] and x[0]==code[i]
            b[u-LEAD-1,1]=0.
            assert past(b,np.array([u]))[1][0]==0
            b[u-LEAD-720,2]=0
            assert not past(b,np.array([u]))[0][0]
        rejects(lambda: past(a,np.array([779])))
        log["past_only"] = "pass"
        m = ms(DECM)//MIN
        d = pd.DataFrame(np.ones((1440,3)),columns=["open","close","active"],
                         index=np.arange(m,m+1440))
        prev = d.iloc[-780:].copy()
        prev.index -= 1440
        f = pd.DataFrame(dict(ms=(m+np.arange(0,1440,480))*MIN,rate=[.002,-.001,.001]))
        row,_ = reduce_month(d,prev,f,DECM,DECM+day)
        assert row.iloc[0].funding==.002 and row.iloc[1].funding==0
        d.iloc[:120,:]=np.nan
        after,_ = reduce_month(d,prev,None,DECM,DECM+day)
        assert after.iloc[0].t==m and np.isnan(after.iloc[0].ret)
        assert after.iloc[0].code==row.iloc[0].code and after.funding.isna().all()
        log["settlement_independent"] = "pass"
        np.testing.assert_allclose(uniqueness(np.array([0,30,60,120])),[.75,.5,.75,1.])
        np.testing.assert_array_equal(training_mask(np.array([0,30,60,90,120,150]),120),
                                      [1,0,0,0,0,0])
        log["purge_uniqueness"] = "pass"
        x = np.arange(160)%32
        y = (np.arange(160)[None,:]%3==0)
        n,up = stats(x,y,np.ones(len(x)))
        p = logistic(n,up)[0]
        b = np.linalg.lstsq(X,np.log(p/(1-p)),rcond=None)[0]
        assert abs(X[x].T@(p[x]-y[0])+PENALTY@b).max()<1e-6
        s = (n,up)
        loss = np.zeros((2,1))
        rejects(lambda: policy(s,s,s,loss,61,120))
        fit = policy(s,s,s,loss,60,120)
        before = decisions(fit,x[:2])
        loss[0] = 999
        up[:] = 0
        np.testing.assert_array_equal(before,decisions(fit,x[:2]))
        assert choose(loss)[0]==1 and fit[2][0]==0
        log["solver_and_selection"] = "pass"
        t = np.arange(m,m+1440*30,30)
        r = orders(t,m,3)
        for a in r:
            assert np.array_equal(np.sort(a),np.arange(len(t)))
            for week in np.unique((t-m)//10080):
                k = a[(t[a]-m)//10080==week]
                assert (np.diff(k)==1).all()
        assert (r[1:]!=r[0]).any()
        assert np.array_equal(r,orders(t,m,3))
        z = pd.DataFrame(np.ones((100,2+2*len(NAMES))))
        z.iloc[:,2+len(NAMES):] = np.arange(len(z))[:,None]
        ci = bootstrap({"A":z,"B":z*2},reps=50)
        np.testing.assert_array_equal(ci["A"]["net_lo"],ci["B"]["net_lo"])
        assert (ci["A"]["selected_minus_row_hi"]==0).all()
        log["calendar_pairing"] = "pass"
        print("Passed",len(log),"invariant groups",list(log))
