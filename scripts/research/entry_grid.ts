import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import type { Bar } from "@insightaxis/indicators";
import { entryGrid } from "../../packages/agent/src/planEntries";
import { engineFingerprint } from "../../packages/agent/src/replay";

const data = readFileSync(0);
if (!data.length) console.log(engineFingerprint());
else {
  const bars: Bar[] = [];
  const rows = [];
  for (let offset = 0; offset < data.length; offset += 56) {
    const [t,o,h,l,c,v,bv] = Array.from({length: 7}, (_,i) => data.readDoubleLE(offset+i*8)) as [number,number,number,number,number,number,number];
    bars.push({t,o,h,l,c,v,bv,closed:true});
    if (bars.length > 1000) bars.shift();
    const index = offset/56;
    if (index < 999 || (index-999)%49) continue;
    const {entries,atr} = entryGrid(bars);
    const hash = createHash("sha256").update(data.subarray(offset-999*56,offset+56)).digest();
    const chosen = entries[hash.readUInt32BE() % entries.length]!;
    rows.push([index, chosen.side === "long" ? 1 : -1, chosen.kind === "market", chosen.entry, atr]);
  }
  console.log(JSON.stringify(rows));
}
