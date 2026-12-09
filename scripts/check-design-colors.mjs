import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const sourceRoot = fileURLToPath(new URL("../apps/web/src/", import.meta.url));
const canonicalFiles = new Set(["app/design-tokens.css", "app/facet-template.css", "lib/design-tokens.ts"]);
const sourceExtensions = new Set([".css", ".ts", ".tsx", ".svg"]);
const violations = [];

async function inspect(directory) {
  for (const entry of await fs.readdir(directory, { withFileTypes: true })) {
    const file = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      await inspect(file);
      continue;
    }

    const relative = path.relative(sourceRoot, file).replaceAll(path.sep, "/");
    if (!sourceExtensions.has(path.extname(file)) || canonicalFiles.has(relative)) continue;

    const source = await fs.readFile(file, "utf8");
    for (const match of source.matchAll(/#[\da-f]{3,8}\b/gi)) {
      const line = source.slice(0, match.index).split(/\r?\n/).length;
      violations.push(`${relative}:${line}: raw hex color ${match[0]}`);
    }
  }
}

await inspect(sourceRoot);

if (violations.length) {
  console.error(`Raw colors must use the canonical design tokens:\n${violations.join("\n")}`);
  process.exitCode = 1;
} else {
  console.log("Design color lint passed.");
}
