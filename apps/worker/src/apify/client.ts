/**
 * The one place that talks to Apify. The key travels in a header (never in an address, which gets logged), and errors
 * are our own words: the provider's reply is never repeated, so nothing secret can end up in a job's error message.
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
const DEFAULT_TIMEOUT_SECS = 120;

function reason(status: number): string {
  if (status === 401 || status === 403) return "The data service refused our key.";
  if (status === 402) return "The data service's spending limit is used up.";
  if (status === 408) return "The search took too long.";
  if (status === 429) return "The data service is busy. Try again in a minute.";
  return `The data service could not run this search (code ${status}).`;
}

export function apifyClient(token: string, fetchFn: typeof fetch = fetch): RunActor {
  return async (actor, input, opts) => {
    const timeout = opts.timeoutSecs ?? DEFAULT_TIMEOUT_SECS;
    const query = new URLSearchParams({
      timeout: String(timeout),
      maxTotalChargeUsd: String(opts.maxChargeUsd),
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
    if (!res.ok) throw new Error(reason(res.status));
    const body: unknown = await res.json().catch(() => null);
    if (!Array.isArray(body)) throw new Error("The data service sent an answer we could not read.");
    return body;
  };
}
