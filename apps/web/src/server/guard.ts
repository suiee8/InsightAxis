/**
 * Browser requests that change something must come from this site. A page on another origin can send a simple
 * cross-site POST, so require an Origin header whose host is ours. Calls without an Origin header (curl, server
 * to server) are not browser requests and are allowed.
 */
export function sameOrigin(req: Request): boolean {
  const origin = req.headers.get("origin");
  if (origin === null) return req.headers.get("sec-fetch-site") === null || req.headers.get("sec-fetch-site") === "same-origin";
  const host = req.headers.get("host");
  try {
    return host !== null && new URL(origin).host === host;
  } catch {
    return false;
  }
}

/** What the browser may reach on the API through the settings proxy. Completions and streams are not on the list: the browser can only chat through /api/chat, which grounds every question in a saved verdict. */
const ALLOWED: { re: RegExp; methods: string[] }[] = [
  { re: /^ai\/presets$/, methods: ["GET"] },
  { re: /^ai\/status$/, methods: ["GET"] },
  { re: /^ai\/chain$/, methods: ["PUT"] },
  { re: /^ai\/chains\/(verdict|chat|post_trade_review)$/, methods: ["PUT"] },
  { re: /^ai\/usage$/, methods: ["GET"] },
  { re: /^ai\/budgets$/, methods: ["PUT"] },
  { re: /^ai\/env$/, methods: ["GET"] },
  { re: /^ai\/env\/import$/, methods: ["POST"] },
  { re: /^ai\/providers$/, methods: ["GET", "POST"] },
  { re: /^ai\/providers\/[a-f0-9]{8,32}$/, methods: ["PATCH", "DELETE"] },
  { re: /^ai\/providers\/[a-f0-9]{8,32}\/test$/, methods: ["POST"] },
  { re: /^ai\/providers\/[a-f0-9]{8,32}\/models$/, methods: ["GET"] },
  { re: /^verdicts$/, methods: ["GET"] },
  { re: /^verdicts\/[A-Za-z0-9-]{8,64}$/, methods: ["GET"] },
];

export function allowedProxy(path: string, method: string): boolean {
  return ALLOWED.some((a) => a.re.test(path) && a.methods.includes(method));
}

/**
 * What the browser may reach under /api/v1/*. The evaluator-only routes (`alerts/fired`, `alerts/rules/<id>/state`)
 * are not here: only the web server may report a fired alert or change a rule's state.
 */
const ALLOWED_V1: { re: RegExp; methods: string[] }[] = [
  { re: /^privacy$/, methods: ["POST"] },
  { re: /^(time|instrument|candles|quotes|heatmap|derivatives|symbols\/search)$/, methods: ["GET"] },
  { re: /^evidence\/(health|live-venues)$/, methods: ["GET"] },
  { re: /^evidence\/stats(?:\/(calibration|comparison|breakdown|paper|pool|replay-breakdown))?$/, methods: ["GET"] },
  { re: /^evidence\/paper\/watch$/, methods: ["POST"] },
  { re: /^ledger$/, methods: ["GET"] },
  { re: /^learning\/(overview|attribution|trials|weekly|shadow|verdicts\/[A-Za-z0-9:-]{8,100})$/, methods: ["GET"] },
  { re: /^learning\/shadow\/cycle$/, methods: ["GET"] },
  { re: /^learning\/quant(?:\/(assessment|research|evidence|adaptive))?$/, methods: ["GET"] },
  { re: /^learning\/quant\/(journal|manual)$/, methods: ["GET"] },
  { re: /^learning\/quant\/adaptive\/(pause|resume|restore|rollback)$/, methods: ["POST"] },
  { re: /^learning\/quant\/automation\/(health|coverage|summary|diagnostics)$/, methods: ["GET"] },
  { re: /^learning\/quant\/automation\/(pause|resume|refresh)$/, methods: ["POST"] },
  { re: /^learning\/quant\/manual\/[a-f0-9]{64}\/[a-f0-9]{64}$/, methods: ["POST"] },
  { re: /^learning\/quant\/(warm|track\/[a-f0-9]{64})$/, methods: ["POST"] },
  { re: /^learning\/hypotheses$/, methods: ["POST"] },
  { re: /^ledger\/(calibration|comparison|breakdown|paper)$/, methods: ["GET"] },
  { re: /^replay\/(runs|stats)$/, methods: ["GET"] },
  { re: /^replay\/runs\/[a-f0-9]{8,32}$/, methods: ["GET"] },
  { re: /^ledger\/run-provenance\/[a-f0-9]{16,32}$/, methods: ["GET"] },
  { re: /^ledger\/resolve$/, methods: ["POST"] },
  { re: /^ledger\/[A-Za-z0-9-]{8,64}\/annotation$/, methods: ["PUT"] },
  { re: /^ledger\/[A-Za-z0-9-]{8,64}\/risk$/, methods: ["POST"] },
  { re: /^backtest\/strategies$/, methods: ["GET"] },
  { re: /^backtest$/, methods: ["POST"] },
  { re: /^alerts\/(status|events)$/, methods: ["GET"] },
  { re: /^alerts\/rules$/, methods: ["GET", "POST"] },
  { re: /^alerts\/rules\/[a-f0-9]{8,32}$/, methods: ["PATCH", "DELETE"] },
  { re: /^alerts\/push\/(subscribe|unsubscribe)$/, methods: ["POST"] },
  { re: /^alerts\/test$/, methods: ["POST"] },
];

export function allowedV1(path: string, method: string): boolean {
  return ALLOWED_V1.some((a) => a.re.test(path) && a.methods.includes(method));
}
