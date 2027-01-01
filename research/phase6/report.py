"""Render the final report from verified receipts with ReportLab."""
import csv, hashlib, json
from pathlib import Path
from reportlab.pdfgen.canvas import Canvas
from reportlab.lib.colors import HexColor
from reportlab.lib.utils import simpleSplit
P=Path(__file__).resolve().parent
def read(path):
    p=P/path
    assert hashlib.sha256(p.read_bytes()).hexdigest()==json.loads((p.parent/'manifest.json').read_bytes())[p.name]
    with p.open() as f:return list(csv.DictReader(f))
tests=read('fixed/results/scores.csv')
pairs=read('fixed/results/paired.csv')
screen=read('screen/screen.csv')
base=read('fixed/results/baselines.csv')
delta=read('sensitivity/results/comparison.csv')
assert len(tests)==16 and len(pairs)==144 and len(screen)==16 and len(delta)==78
assert all(r['all_five']=='False' for r in tests)
c=Canvas(str(P/'InsightAxis-Phase6.pdf'),pagesize=(620,810),invariant=True)
c.setTitle('InsightAxis | Phase 6 historical decision')
navy='#132E40'; teal='#08776C'; muted='#455F72'; pale='#EEF4F5'; rust='#AC4623'; line='#CCDBDE'
def txt(x,y,s,size=10,color=navy,bold=False,right=False):
    s=str(s);font='Helvetica-Bold' if bold else 'Helvetica'
    c.setFont(font,size);c.setFillColor(HexColor(color))
    width=c.stringWidth(s,font,size)
    assert (x-width>=0 if right else x+width<=620),(s,width)
    (c.drawRightString if right else c.drawString)(x,810-y,s)
def box(x,y,w,h,col):
    c.setFillColor(HexColor(col));c.rect(x,810-y-h,w,h,fill=1,stroke=0)
def para(y,s,size=10):
    for t in simpleSplit(s,'Helvetica',size,544):
        txt(38,y,t,size,muted)
        y+=size+4
    return y
def page(section,title):
    box(38,30,16,5,teal)
    txt(61,36,'INSIGHTAXIS    /    PHASE 6',9,teal,True)
    txt(582,36,section.upper(),9,muted,True,True)
    txt(38,80,title,23,navy,True)
def end():
    box(38,764,544,.8,line)
    txt(38,783,'Historical research   /   USD-M perpetual contracts   /   Through 30 Dec 2026 UTC',8,muted)
    txt(582,783,f'{c.getPageNumber():02}',9,navy,True,True);c.showPage()
def fmt(v,n=2):
    return f'{float(v):.{n}f}' if v!='' else '-'
def ci(r,prefix=''):
    return '['+fmt(r[prefix+'lo'])+', '+fmt(r[prefix+'hi'])+']' if r[prefix+'lo'] else '-'
def market(r):return r['market'][:3]+' '+str(int(r['h'])//1440)+'d'
def table(y,heads,rows,widths,step=22,size=9):
    assert sum(widths)==544
    for i,row in enumerate([heads]+rows):
        if not i or i%2:box(38,y,544,step,navy if not i else pale)
        x=38
        for j,(item,w) in enumerate(zip(row,widths)):
            right=j>0 and j not in (1,)
            bold=i==0 or j==0
            f=size if i else min(size,8.4)
            font='Helvetica-Bold' if bold else 'Helvetica'
            assert c.stringWidth(str(item),font,f)<w-6,(item,w)
            txt(x+w-5 if right else x+5,y+step*.5+3,item,f,'#FFFFFF' if not i else navy,bold,right)
            x+=w
        y+=step
    assert y<760
    return y
page('Decision','No call. None of the 16 tests passed.')
para(109,'Ten tests lost money after costs. Four had positive means, but none had a positive lower 95% bound. Two had no priced calls. All 16 adjusted p-values were 1.00. The historical search ends here.',11)
txt(38,166,'Gross return versus execution cost',15,navy,True)
para(185,'Basis points per priced call. Bars show gross returns. The orange tick marks 12 bp plus signed funding.')
zero=330
scale=.62
for v in [-200,-100,0,100]:
    x=zero+v*scale
    box(x,223,.75,402,line if v else muted)
    txt(x+6,216,v,8,muted,False,True)
for x,t in [(38,'Market'),(95,'Rule'),(476,'Gross'),(528,'Cost'),(580,'Net')]:
    txt(x,216,t,9,navy,True,x>400)
for i,r in enumerate(tests):
    y=240+i*25
    if i%4==0:box(38,y-16,544,.65,line)
    txt(38,y,market(r),9,navy,True);txt(95,y,r['rule'],9)
    if r['gross_bp']:
        g=float(r['gross_bp'])*scale
        box(zero+min(0,g),y-9,abs(g),10,teal if g>0 else muted)
        box(zero+float(r['cost_bp'])*scale-1,y-12,2,16,rust)
    else:txt(207,y,'No priced calls',9,muted)
    for x,k in [(476,'gross_bp'),(528,'cost_bp'),(580,'net_bp')]:
        txt(x,y,fmt(r[k]),9,navy,k=='net_bp',True)
box(38,649,544,1,line)
txt(38,676,'Why the largest gain does not settle the question',12,navy,True)
para(697,'BTC three-day Unwind earned 130.50 bp net on one call. The one-day BTC wave setup earned 19.88 bp on 28 calls, with a 95% interval from -32.76 to +67.89 bp. Neither gives reliable evidence of a positive return. Paper observation continues without early promotion.')
end()
page('Final tests','Returns and uncertainty')
para(108,'Coverage includes every eligible opportunity. These intervals use 3,000 paired seven-day draws. A missing bound means at least one draw lacked priced calls. Every row passed zero of five gates.')
def status(r):
    if not int(r['priced']):return 'Data missing'
    if r['all_five']=='True':return 'Passed'
    if not r['lo'] or float(r['net_bp'])>0 and r['g5']=='False':return 'Underpowered'
    return 'Failed'
table(150,['Market','Rule','Calls','Cover','Net bp','95% interval','Raw p','Status'],
 [[market(r),r['rule'],r['priced'],f"{float(r['coverage']):.2%}",fmt(r['net_bp']),ci(r),fmt(r['p'],5),status(r)] for r in tests],
 [60,67,42,53,53,112,54,103],24)
txt(38,595,'How to read these labels',13,navy,True)
y=para(617,'Data missing means there were no priced calls. Passed requires all five gates. Among the remaining cells, Underpowered means an unavailable interval or insufficient weeks for a positive observed mean. Failed covers the remaining nonpositive means. These are reporting labels only.')
para(y+16,'A pass required positive net return and lower bound, positive paired lower bounds against the strongest controls, at least 70% positive months and a positive total without the best month, Holm significance at 5% and adequate independent weeks. A historical pass alone could never authorize a call.')
end()
page('Before scoring','Cost and power screen')
para(108,'Four cells met both limits of two calendar years and break-even accuracy at most 55%. Opportunities are non-overlapping. An occupied Monday-based UTC week is a proxy for an independent observation.')
table(154,['Contract','Hold','Barrier bp','Break-even','Opportunities','Weeks','MDE bp','Admit'],
[[r['market'][:3],str(int(r['h'])//60)+'h',fmt(r['median_bp']),f"{float(r['break_even']):.2%}",f"{int(r['opportunities']):,}",r['weeks'],fmt(r['mde_bp']),'Yes' if r['admit']=='True' else 'No'] for r in screen],
[66,42,68,79,90,60,77,62],23)
txt(38,580,'Planning assumptions',13,navy,True)
y=para(603,'The median barrier assumes symmetric touches. Break-even accuracy is 50% plus 6 divided by the barrier in bp, expressed as a fraction. Opposite directions offset funding in the screen. Historical execution includes signed funding, ties and actual timeouts.')
y=para(y+10,'MDE is the approximate minimum net effect detectable at 80% power. It uses the RMS barrier divided by the square root of occupied weeks, scaled by the two-sided family-adjusted normal critical value plus the 80th percentile. The family contains 949 slots.')
para(y+10,'With 52 occupied weeks, planned MDEs are 101 and 177 bp for BTC at one and three days, and 136 and 237 bp for ETH. Fewer active weeks reduce power. Realized forward power is still unknown.')
end()
page('Audit trail','What changed in the 78-test rerun')
for y,title,body in [
(118,'1    Exact replay','All 397 archived file hashes matched. After restoring the archived recovery timestamp, the original scores matched byte for byte. All 574 archived shock, price and embargo checks were positive.'),
(207,'2    Market inputs','The archived rebuild found 275 timely BTC releases and 276 for ETH. No availability flags changed. Revised files could not establish original publication times. Unverifiable open interest stayed missing.'),
(296,'3    Units','The flow threshold equals a taker buy share below 40%. Funding and premium cutoffs each equal 2 bp. The original scaling, release delays and thresholds stayed fixed.'),
(385,'4    Resampling','Each series now uses its own available span. Shared calendar segments preserve overlapping draws across series. The confidence bounds changed in 58 comparisons. Daily silver Range moved from [-12.43, 85.72] to [-9.69, 85.90] bp. Its mean remained +35.79 bp.'),
(488,'5    Multiplicity','The first 4,999 shuffles matched. Raising the count to 99,999 changed 73 raw p-values. The smallest was 0.00679. All 855 prior slots carried forward, followed by 78 sensitivity and 16 final tests. Silver Range required 238 independent calls instead of 206, against 22 occupied weeks.'),
(592,'6    Decision','No gate changed in the sensitivity run. It retained 61 losses, 12 positive means and five tests without priced calls. The final historical tests used 318 walk-forward folds and 5,862 opportunities. No further rule search is planned.'),
(681,'Reproduction','Run original.ipynb, sensitivity/Sensitivity.ipynb, screen/screen.ipynb and fixed/fixed.ipynb in order on free Colab CPU. The Phase 6 folder contains source manifests, registrations and comparison tables.')]:
    txt(38,y,title,12,navy,True);para(y+19,body,9.6)
end()
page('Appendix A','Nine controls on each eligible grid')
para(106,'The selective and ungated models use the original monthly walk-forward fit. A dash denotes no priced calls. Cash earns zero per opportunity. Coverage is the fraction of opportunities with a call.')
table(147,['Market','Control','Calls','Coverage','Net bp / call','Net bp / opportunity'],
[[market(r),r['model'],r['priced'],f"{float(r['coverage']):.2%}",fmt(r['net_bp']),fmt(r['net_opportunity_bp'])] for r in base],
[75,90,68,80,95,136],16,8.5)
end()
for n in range(4):
    block=pairs[n*36:(n+1)*36]
    page('Appendix B   /   '+str(n+1)+' of 4',market(block[0])+'   /   Paired comparisons')
    para(107,'Differences are rule minus control in bp. Grid includes silence. Matched compares only the rule’s events. Intervals are 95% paired bounds. The gate reselects the strongest control inside each draw.')
    table(147,['Rule','Control','Grid','Grid interval','Matched','Matched interval'],
    [[r['rule'],r['baseline'],fmt(r['delta_opportunity_bp']),ci(r),fmt(r['matched_delta_bp']),ci(r,'matched_')] for r in block],
    [72,80,60,126,72,134],16,8.3)
    end()
c.save()
