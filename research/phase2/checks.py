from ia_targets import *
from ia_eval import unique,freeze,choose,grouped,fit,orders,R,bootstrap,NAMES


def rejection(f):
    try:
        f()
    except (AssertionError,ValueError):
        return
    raise AssertionError("Unsafe request accepted")


def checks():
    from ia_sources import source
    with trial("Verify leakage and payoff invariants","Deterministic unit fixtures only") as log:
        day=pd.Timedelta(days=1)
        assert source("BTCUSDT",STOP-day,STOP).endswith("2026-12-30.zip")
        rejection(lambda:source("BTCUSDT",STOP,STOP+day))
        rejection(lambda:source("BTCUSDT",DECM,DECM+pd.offsets.MonthBegin()))
        log["cutoff"]="pass"
        prices=np.ones((46000,6))
        prices[:,0]=prices[:,1]=100.
        for h in HORIZONS:
            k=np.array([44000])
            cut=k[0]-LEAD
            a=prices.copy()
            ok,code,b=inputs(a,k,h)
            assert ok[0] and b[0]==18 and code[0]==0
            a[cut:,:]=np.nan
            for altered in [a,a[:cut]]:
                for p,q in zip(inputs(altered,k,h),(ok,code,b)):
                    np.testing.assert_array_equal(p,q)
            a[cut-1,1]=150
            assert inputs(a,k,h)[2][0]>18 and inputs(a,k,h)[1][0]==31
            a[cut-720,2]=0
            assert not inputs(a,k,h)[0][0]
        log["availability_sigma"]="pass"
        a=np.tile([100.,100.,1.,100.,100.,0.],(300,1))
        a[3,3]=101.
        a[4,4]=99.
        a[60,4]=99.
        a[61,3]=101.
        a[121,3:5]=[101.,99.]
        a[239,1]=100.1
        a[2,5]=.0001
        a[4,5]=.0003
        t=np.arange(0,240,60)
        b=np.full(4,18.)
        y,tie,timeout,dt,ret,f=settle(a,t,60,b)
        np.testing.assert_array_equal(y,[1,-1,0,0])
        np.testing.assert_array_equal(dt,[4,1,2,60])
        np.testing.assert_array_equal(tie,[0,0,1,0])
        np.testing.assert_array_equal(timeout,[0,0,0,1])
        np.testing.assert_allclose(f,[1.,0.,0.,0.])
        np.testing.assert_allclose(pnl(1,ret,tie,b,f),[5,-30,-30,-2])
        np.testing.assert_allclose(pnl(-1,ret,tie,b,f),[-29,6,-30,-22])
        assert (pnl(0,ret,tie,b,f)==0).all()
        assert np.isnan(pnl(1,ret,tie,b,np.nan)).all()
        log["first_touch_double_timeout_funding"]="pass"
        np.testing.assert_allclose(unique(np.array([0,30,60,120]),60),[.75,.5,.75,1])
        for h in HORIZONS:
            rejection(lambda:freeze(None,None,None,None,1,h,h))
        assert choose(np.zeros((2,1)))[0]==0
        log["embargo_overlap"]="pass"
        code=np.arange(96)%32
        y=np.tile(np.arange(96)%3-1,(R,1))
        p=fit(grouped(code,y,np.ones(len(code))))
        np.testing.assert_allclose(p.sum(2),1)
        np.testing.assert_allclose(p,1/3,atol=1e-7)
        t=np.arange(0,43200,30)
        order=orders(t,0)
        for j in order:
            np.testing.assert_array_equal(np.sort(j),np.arange(len(t)))
        d=pd.DataFrame(np.ones((30,2+3*len(NAMES))))
        d.iloc[:,-len(NAMES):]=np.arange(len(d))[:,None]
        ci=bootstrap({"A":d,"B":d*2},reps=20)
        np.testing.assert_allclose(ci["A"]["opp_lo"],ci["B"]["opp_lo"])
        log["fits_and_pairing"]="pass"
        print("Invariant tests",log)


def verify():
    read=lambda name: pd.read_csv(OUT/(name+".csv"))
    tab,folds,monthly,shuffled,ledger=map(read,["scores","folds","months","placebo","experiments"])
    assert len(tab)==120 and len(shuffled)==1515
    assert (folds.earliest_new_call-folds.latest_train_deadline>=folds.h).all()
    assert (folds.short==(folds.prior_recent<folds.prior_full)).all()
    assert (ledger.trial_count.diff().dropna()==1).all()
    for row in tab.itertuples():
        m=monthly[(monthly.market==row.market)&(monthly.h==row.h)&(monthly.model==row.model)]
        for col in ["n","known","priced_trades","trades","double_losses","timeout_trades"]:
            assert m[col].sum()==getattr(row,col)
        assert row.up+row.down+row.ties+row.timeouts==row.n
        assert row.known<=row.n and row.priced_trades<=row.trades
        np.testing.assert_allclose((m.accuracy*m.n).sum()/row.n,row.accuracy)
        np.testing.assert_allclose(m.total_bp.sum(),row.total_bp,atol=1e-7)
        if row.model=="selected":
            z=shuffled[(shuffled.market==row.market)&(shuffled.h==row.h)]
            assert list(z.run)==list(range(101))
            v=z.vs_best.to_numpy()
            np.testing.assert_allclose(z.selected.iloc[0],row.net_opportunity_bp)
            np.testing.assert_allclose(row.selected_adjusted_p,min(1.,15*(v>=v[0]-1e-12).mean()))
    print("AUDIT OK",len(tab),"comparisons",len(folds),"folds",len(shuffled),"real/null rows",len(ledger),"log rows")
    print(tab[tab.model=="selected"][["market","h","n","known","accuracy","coverage","net_trade_bp","net_opportunity_bp",
                "trade_lo","trade_hi","vs_best_lo","vs_best_hi","selected_adjusted_p","selected_positive","selected_months"]].round(5).to_string(index=False))
