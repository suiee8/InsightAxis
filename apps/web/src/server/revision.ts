import { execFileSync } from "node:child_process";

const SHA = /^[0-9a-f]{40}$/;
let revision: string | null | undefined;

export function serverRevision(): string | null {
  if (revision !== undefined) return revision;
  const configured = process.env.IA_CODE_COMMIT ?? process.env.VERCEL_GIT_COMMIT_SHA;
  if (configured && SHA.test(configured)) return (revision = configured);
  try {
    const git = execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 2_000 }).trim();
    revision = SHA.test(git) ? git : null;
  } catch {
    revision = null;
  }
  return revision;
}
