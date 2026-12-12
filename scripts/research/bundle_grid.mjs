import { rolldown } from "rolldown";
const build = await rolldown({input: "scripts/research/entry_grid.ts", platform: "node"});
try { await build.write({file: process.argv[2], format: "esm"}); }
finally { await build.close(); }
