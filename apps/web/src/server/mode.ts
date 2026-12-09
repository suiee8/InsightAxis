export function appMode() {
  const value = process.env.APP_MODE || "local";
  if (value === "local" || value === "demo" || value === "private-host") return value;
  throw new Error("APP_MODE must be local, demo, or private-host.");
}
