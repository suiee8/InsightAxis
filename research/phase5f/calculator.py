"""Build an offline, matched-decision cost calculator."""
import json
from pathlib import Path
import pandas as pd

here=Path(__file__).resolve().parent
months=pd.read_csv(here/'monthly.csv').query("scenario=='zero_bound'")
data=[]
for (market,rule,h),d in months.groupby(['market','rule','h']):
    data.append([market,'Recalibrated 1h' if rule=='hourly_bins' else str(h//60)+'h',d[['net','priced']].values.tolist()])
template="""<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>InsightAxis · Execution costs</title>
<style>
body{font:16px/1.5 system-ui;background:#f4f6f9;color:#153142;margin:auto;padding:5vw;max-width:980px}h1{font-size:clamp(25px,4vw,43px);letter-spacing:-.04em;line-height:1.1}small{color:#216360;letter-spacing:.1em;font-weight:700}section{background:white;border-radius:16px;padding:20px;margin:24px 0;box-shadow:0 4px 16px #15314208}form{display:flex;gap:18px;flex-wrap:wrap}select,input{display:block;padding:10px;font:inherit;border:1px solid #9eb0bc;border-radius:7px;width:155px;box-sizing:border-box}label{font-size:14px;font-weight:600}table{width:100%;border-collapse:collapse;font-variant-numeric:tabular-nums;text-align:right;white-space:nowrap}td,th{padding:12px;border-bottom:1px solid #dce4e6}th{font-size:13px;color:#455b6e}td:first-child,th:first-child{text-align:left}div{overflow:auto}.neg{color:#a53123}.pos{color:#156759}#note{background:#dfefee;padding:14px;border-radius:8px}</style>
<small>INSIGHTAXIS &nbsp; / &nbsp; PHASE 5F</small><h1>What could lower costs change?</h1>
<p>Same historical decisions, different fees and slippage. Funding is already included. All figures are in basis points (1 bp = 0.01%).</p>
<section><form onsubmit="return false"><label>Market<select id="market"><option>Pooled</option><option>BTCUSDT</option><option>ETHUSDT</option><option>XAUUSDT</option><option>XAGUSDT</option></select></label>
<label>Round-trip fee (bp)<input id="fee" type="number" min="0" step="any" value="10"></label>
<label>Round-trip slippage (bp)<input id="slip" type="number" min="0" step="any" value="2"></label></form>
<p id="info" aria-live="polite"></p>
<div><table><thead><tr><th>Holding time</th><th>Priced calls</th><th>12 bp net/call</th><th>Chosen net/call</th><th>Positive months</th><th>Required</th></tr></thead><tbody id="rows"></tbody></table></div>
<p id="note">No nonnegative cost can meet the 70% monthly requirement on these calls. A positive average alone does not qualify a policy.</p></section>
<p>The defaults are research assumptions. No account is connected. The calculator runs locally and sends no data. Entry signals, barriers and exits remain fixed. Pooled horizons overlap. Gold and silver have less than two years of history.</p>
<script>
const data=DATA, byId=id=>document.getElementById(id);
function calc(a,c){
 const count=a.reduce((s,r)=>s+r[1],0),total=a.reduce((s,r)=>s+r[0],0);
 return [count,count?total/count-12:null,count?total/count-c:null,a.filter(r=>r[0]>r[1]*c).length,Math.ceil(.7*a.length)]
}
function render(){
 const inputs=['fee','slip'].map(id=>byId(id).valueAsNumber), c=inputs[0]+inputs[1];
 byId('rows').innerHTML='';
 if(!inputs.every(x=>Number.isFinite(x)&&x>=0)){byId('info').textContent='Enter both costs as nonnegative numbers.';return}
 byId('info').textContent='Chosen round trip · '+c.toFixed(3)+' bp';
 for(const [m,name,a] of data){
 if(m!==byId('market').value)continue;
 const [count,primary,net,positive,needed]=calc(a,c);
 const cell=x=>x===null?'<td>—</td>':'<td class="'+(x>0?'pos':'neg')+'">'+x.toFixed(2)+'</td>';
 byId('rows').insertAdjacentHTML('beforeend','<tr><td>'+name+'</td><td>'+count+'</td>'+cell(primary)+cell(net)+'<td>'+positive+' / '+a.length+'</td><td>'+needed+'</td></tr>');
 }}
document.querySelector('form').addEventListener('input',render);render()
</script></html>"""
(here/'costs.html').write_text(template.replace('=DATA,','='+json.dumps(data,allow_nan=False)+','),encoding='utf8')
