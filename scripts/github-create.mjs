// Opens Microsoft Edge (a visible window with its own fresh profile) at GitHub's sign-in page, waits while YOU sign in,
// then creates an empty repository from the "new repository" form. Your password and 2FA codes are typed by you
// into github.com only; this script never sees them.
//
//   node scripts/github-create.mjs [repo-name] [private|public]
import fs from "node:fs";
import path from "node:path";
import { chromium } from "playwright-core";

const name = process.argv[2] ?? "InsightAxis";
const visibility = process.argv[3] === "public" ? "Public" : "Private";
const profile = path.resolve("artifacts/edge-profile");
fs.mkdirSync(profile, { recursive: true });
const ctx = await chromium.launchPersistentContext(profile, { channel: "msedge", headless: false, viewport: null, args: ["--start-maximized"] });
const page = ctx.pages()[0] ?? (await ctx.newPage());
await page.goto("https://github.com/login?return_to=%2Fnew", { waitUntil: "domcontentloaded" });
console.log("WAITING: sign in to GitHub in the Edge window that just opened (up to 10 minutes).");
await page.waitForURL(/github\.com\/new(\?|$|\/)/, { timeout: 600_000 });
await page.waitForLoadState("domcontentloaded");
const user = await page.locator('meta[name="user-login"]').getAttribute("content");
console.log(`SIGNED_IN as ${user}`);

const nameBox = page.getByRole("textbox", { name: /repository name/i }).first();
await nameBox.waitFor({ timeout: 30_000 });
await nameBox.fill(name);
await page.waitForTimeout(1500); // GitHub checks availability
const taken = await page.getByText(/already exists/i).first().isVisible().catch(() => false);
if (taken) {
  console.log(`EXISTS: ${user}/${name} already exists; not creating it again.`);
  console.log(`REPO https://github.com/${user}/${name}`);
  await ctx.close();
  process.exit(0);
}
// Visibility dropdown (defaults to Public).
const vis = page.getByRole("button", { name: /^(Public|Private)/ }).first();
if (await vis.isVisible().catch(() => false)) {
  await vis.click();
  await page.getByRole("menuitemradio", { name: new RegExp(`^${visibility}`) }).click();
} else {
  await page.getByRole("radio", { name: new RegExp(visibility) }).check();
}
await page.screenshot({ path: path.resolve("artifacts/github-new-form.png") });
await page.getByRole("button", { name: /create repository/i }).click();
await page.waitForURL(new RegExp(`github\\.com/${user}/${name}`, "i"), { timeout: 60_000 });
console.log(`REPO https://github.com/${user}/${name}`);
console.log(`VISIBILITY ${visibility}`);
await page.waitForTimeout(1500);
await ctx.close();
