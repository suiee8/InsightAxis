// Only the documented application keys belong in a user download.
const keys = [
  "ia.dashboard.v1","ia.drawings.v1","ia.chart-time","ia.manual-journal.v1",
  "ia.planner.paper.v1","ia.risk.v1","ia.alerts.seen",
] as const;

export function browserData(local:Storage,tab:Storage) {
  const data: Record<string,unknown>={};
  for(const key of keys) {
    const raw=local.getItem(key);
    if(raw===null) continue;
    try { data[key]=JSON.parse(raw); } catch { data[key]=raw; }
  }
  return {saved:data,tabRisk:tab.getItem("ia.risk.v1")};
}

export function clearBrowser(local:Storage,tab:Storage) {
  for(const key of keys) local.removeItem(key);
  tab.removeItem("ia.risk.v1");
}
