// Writes 160 px copies of the crystal images (form-NN-sm.webp) for places that show them small, such as the
// dashboard emblem. Run again if the originals change:  node scripts/make-thumbs.mjs
import fs from "node:fs";
import path from "node:path";
import sharp from "sharp";

const dir = path.resolve("apps/web/public/crystals");
for (const f of fs.readdirSync(dir).filter((x) => /^form-\d+\.webp$/.test(x))) {
  const out = path.join(dir, f.replace(".webp", "-sm.webp"));
  await sharp(path.join(dir, f)).resize(160, 160).webp({ quality: 80, alphaQuality: 90 }).toFile(out);
  console.log(f, "->", path.basename(out), fs.statSync(out).size, "bytes");
}
