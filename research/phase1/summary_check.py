# Summary audit. No minute or per-call data is accessed.
from IPython.display import display, HTML
from base64 import b64encode
import pandas as pd, numpy as np
read_summary = lambda key: pd.read_csv(OUT/(key+'.csv'))
monthly, scores, ledger, nulls, folds = map(read_summary,['months','scores','experiments','placebo','folds'])
assert (folds.last_train_end+60<=folds.first_new_call).all()
assert (folds.first_new_open-folds.first_new_call==60).all()
assert np.all(ledger.trial_count.diff().dropna()==1)
for row in scores.itertuples():
    part=monthly[(monthly.market==row.market)&(monthly.model==row.model)]
    assert part.n.sum()==row.n and part.priced.sum()==row.priced
    np.testing.assert_allclose([(part.n*part.accuracy).sum()/row.n,(part.priced*part.net_bp).sum()/row.priced],[row.accuracy,row.net_bp])
    if row.model=='selected':
        ns=nulls[nulls.market==row.market].sort_values('run')
        assert list(ns.run)==list(range(101))
        np.testing.assert_allclose(ns.net_bp.iloc[0],row.net_bp)
        p=(ns.diff_best_bp>=ns.diff_best_bp.iloc[0]).mean()
        np.testing.assert_allclose(min(1,p*5),row.selected_adjusted_p)
        assert ((part.net_bp>0).sum()==row.selected_positive_months)
print('Checked',len(scores),'comparisons,',len(folds),'refreshes,',len(ledger),'ledger rows including',ledger.results.str.contains('failure').sum(),'failed attempts')
print(scores[scores.model=='selected'][['market','gross_bp','acc_lo','acc_hi','selected_ex_best_bp','selected_placebo_p']].round(6).to_string(index=False))
print(read_summary('power').to_string(index=False))
print(read_summary('diagnostics').to_string(index=False))
print(read_summary('sources').status.value_counts().to_dict())
assert report.name=='InsightAxis-Phase1-Report.zip'
encoded_report=b64encode(report.read_bytes()).decode('ascii')
display(HTML(f'<a download="{report.name}" href="data:application/zip;base64,{encoded_report}">Download verified Phase 1 summary tables</a>'))
