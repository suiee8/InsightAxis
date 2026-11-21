// Copies public/ and .next/static into the Next.js standalone output so that
// `node .next/standalone/apps/web/server.js` serves them (Next does not copy them itself).
import fs from "node:fs";
import path from "node:path";

const web = path.resolve(import.meta.dirname, "..", "apps", "web");
const target = path.join(web, ".next", "standalone", "apps", "web");
if (!fs.existsSync(path.join(target, "server.js"))) {
  console.error("No standalone build found. Run `npm run build` first.");
  process.exit(1);
}
fs.cpSync(path.join(web, "public"), path.join(target, "public"), { recursive: true });
fs.cpSync(path.join(web, ".next", "static"), path.join(target, ".next", "static"), { recursive: true });
console.log(`staged public/ and .next/static into ${path.relative(process.cwd(), target)}`);
