/**
 * The one place that talks to Apify. The key travels in a header (never in an address, which gets logged), and errors
 * are our own words. When a run is refused for another reason (for example bad input) the provider's short error type and
 * message are added, cut to 160 characters and with the key removed, so a failed source can be diagnosed from the screen.
 */
export interface ActorRunOptions {
  /** How many items we read back. */
  maxItems: number;
  /** Hard spending ceiling for this run, enforced by Apify. */
  maxChargeUsd: number;
  timeoutSecs?: number;
}

export type RunActor = (actor: string, input: unknown, opts: ActorRunOptions) => Promise<unknown[]>;

const BASE = "https://api.apify.com/v2";

/**
 * Some actors refuse a spending ceiling below their own minimum (Google Search: "max-total-charge-usd-below-minimum", $0.50).
 * The ceiling is only a cap: what we pay, and what a customer is billed, is still what the run actually used.
 */
const MIN_CEILING_USD: Record<string, number> = { "apify/google-search-scraper": 0.5 };
const DEFAULT_TIMEOUT_SECS = 120;

function reason(status: number): string {
  if (status === 401 || status === 403) return "The data service refused our key.";
  if (status === 402) return "The data service's spending limit is used up.";
  if (status === 408) return "The search took too long.";
  if (status === 429) return "The data service is busy. Try again in a minute.";
  return `The data service could not run this search (code ${status}).`;
}

/** The provider's own short explanation (for example "invalid-input: Field input.queries is required"), key removed. */
async function explain(res: Response, token: string): Promise<string> {
  try {
    const e = ((await res.json()) as { error?: { type?: unknown; message?: unknown } }).error;
    const type = typeof e?.type === "string" ? e.type : "";
    const message = typeof e?.message === "string" ? e.message : "";
    return [type, message].filter(Boolean).join(": ").split(token).join("[key]").replace(/\s+/g, " ").trim().slice(0, 160);
  } catch {
    return "";
  }
}

/** Statuses that already say everything useful. */
const SELF_EXPLAINING = new Set([401, 402, 403, 408, 429]);

export function apifyClient(token: string, fetchFn: typeof fetch = fetch): RunActor {
  return async (actor, input, opts) => {
    const timeout = opts.timeoutSecs ?? DEFAULT_TIMEOUT_SECS;
    const query = new URLSearchParams({
      timeout: String(timeout),
      maxTotalChargeUsd: String(Math.max(opts.maxChargeUsd, MIN_CEILING_USD[actor] ?? 0)),
      limit: String(opts.maxItems),
      clean: "true",
      format: "json",
    });
    let res: Response;
    try {
      res = await fetchFn(`${BASE}/acts/${actor.replace("/", "~")}/run-sync-get-dataset-items?${query}`, {
        method: "POST",
        headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
        body: JSON.stringify(input),
        signal: AbortSignal.timeout((timeout + 15) * 1000),
      });
    } catch {
      throw new Error("The data service could not be reached.");
    }
    if (!res.ok) {
      const why = SELF_EXPLAINING.has(res.status) ? "" : await explain(res, token);
      throw new Error(why ? `${reason(res.status)} ${why}` : reason(res.status));
    }
    const body: unknown = await res.json().catch(() => null);
    if (!Array.isArray(body)) throw new Error("The data service sent an answer we could not read.");
    return body;
  };
}
