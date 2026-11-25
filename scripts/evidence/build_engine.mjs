import { fileURLToPath } from "node:url";
import { rolldown } from "rolldown";

const bundle = await rolldown({
  input: fileURLToPath(new URL("engine_decisions.ts", import.meta.url)),
  platform: "node",
});
try {
  await bundle.write({ file: process.argv[2], format: "esm" });
} finally {
  await bundle.close();
}
