import { AppError } from "@growth-os/shared";

/** Written on every subscription we create: the Razorpay account is shared with the company's other products. */
export const PRODUCT_NOTE = "growth-os";

export interface RazorpayClientOptions {
  keyId: string;
  keySecret: string;
  /** For tests. Defaults to the global fetch. */
  fetchImpl?: typeof fetch;
  baseUrl?: string;
}

export interface CreateSubscriptionInput {
  providerPlanId: string;
  orgId: string;
  planId: string;
  interval: "monthly" | "yearly";
  /** How many billing cycles before it ends on its own (Razorpay requires a number). */
  totalCount: number;
  /** Unix seconds. The first charge is taken then, not now. */
  startAt?: number;
}

/** What the provider says about one subscription right now. */
export interface ProviderSubscription {
  status: string;
  /** "card", "upi", "emandate"; null until the person has approved a payment. */
  paymentMethod: string | null;
  currentEnd: Date | null;
}

/**
 * The small part of Razorpay's REST API that billing needs. Server-only: it holds the secret key.
 * Every call returns what the provider said; plan state still changes only when the webhook arrives.
 */
export class RazorpayClient {
  private readonly auth: string;
  private readonly fetchImpl: typeof fetch;
  private readonly baseUrl: string;

  constructor(opts: RazorpayClientOptions) {
    if (!opts.keyId || !opts.keySecret) {
      throw new AppError("INTERNAL_ERROR", "Razorpay keys are not configured on the server", 500);
    }
    this.auth = `Basic ${Buffer.from(`${opts.keyId}:${opts.keySecret}`).toString("base64")}`;
    this.fetchImpl = opts.fetchImpl ?? fetch;
    this.baseUrl = opts.baseUrl ?? "https://api.razorpay.com/v1";
  }

  private async call(method: "GET" | "POST" | "PATCH", path: string, body?: unknown): Promise<Record<string, unknown>> {
    let res: Response;
    try {
      res = await this.fetchImpl(`${this.baseUrl}${path}`, {
        method,
        headers: { Authorization: this.auth, "Content-Type": "application/json" },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
    } catch {
      throw new AppError("PROVIDER_ERROR", "Could not reach the payment provider. Nothing was charged. Try again in a moment.", 502);
    }
    let json: unknown = null;
    try {
      json = await res.json();
    } catch {
      /* handled below */
    }
    if (!res.ok) {
      const description = (json as { error?: { description?: unknown } } | null)?.error?.description;
      const text = typeof description === "string" ? description.slice(0, 200) : "the request was refused";
      // Never echo anything that could contain our keys; the description comes from the provider, not from us.
      throw new AppError("PROVIDER_ERROR", `The payment provider said: ${text}`, 502);
    }
    if (typeof json !== "object" || json === null) {
      throw new AppError("PROVIDER_ERROR", "The payment provider sent an unreadable answer.", 502);
    }
    return json as Record<string, unknown>;
  }

  /** Create a plan at the provider (one per plan and interval). Amounts are integers in paise. */
  async createPlan(input: { name: string; description: string; interval: "monthly" | "yearly"; amountMinor: number; currency: string }): Promise<{ providerPlanId: string }> {
    if (!Number.isInteger(input.amountMinor) || input.amountMinor < 100) {
      throw new AppError("VALIDATION_ERROR", "A plan amount must be a whole number of paise, at least 100.", 400);
    }
    const out = await this.call("POST", "/plans", {
      period: input.interval === "yearly" ? "yearly" : "monthly",
      interval: 1,
      item: { name: input.name, description: input.description, amount: input.amountMinor, currency: input.currency },
    });
    if (typeof out.id !== "string") throw new AppError("PROVIDER_ERROR", "The payment provider did not return a plan id.", 502);
    return { providerPlanId: out.id };
  }

  /** Create a subscription. The customer pays on Razorpay's hosted page (`shortUrl`) or in Checkout with the id. */
  async createSubscription(input: CreateSubscriptionInput): Promise<{ providerSubscriptionId: string; shortUrl: string | null }> {
    const out = await this.call("POST", "/subscriptions", {
      plan_id: input.providerPlanId,
      total_count: input.totalCount,
      quantity: 1,
      customer_notify: 1,
      notes: { product: PRODUCT_NOTE, org_id: input.orgId, plan_id: input.planId, interval: input.interval },
      ...(input.startAt ? { start_at: input.startAt } : {}),
    });
    if (typeof out.id !== "string") throw new AppError("PROVIDER_ERROR", "The payment provider did not return a subscription id.", 502);
    return { providerSubscriptionId: out.id, shortUrl: typeof out.short_url === "string" ? out.short_url : null };
  }

  async fetchSubscription(providerSubscriptionId: string): Promise<ProviderSubscription> {
    const out = await this.call("GET", `/subscriptions/${encodeURIComponent(providerSubscriptionId)}`);
    if (typeof out.status !== "string") throw new AppError("PROVIDER_ERROR", "The payment provider did not say what state the plan is in.", 502);
    return {
      status: out.status,
      paymentMethod: typeof out.payment_method === "string" ? out.payment_method : null,
      currentEnd: typeof out.current_end === "number" ? new Date(out.current_end * 1000) : null,
    };
  }

  /** Cancel now or at the end of the paid period. Access ends when the `cancelled` event arrives. */
  async cancelSubscription(providerSubscriptionId: string, opts: { atCycleEnd: boolean }): Promise<void> {
    await this.call("POST", `/subscriptions/${encodeURIComponent(providerSubscriptionId)}/cancel`, { cancel_at_cycle_end: opts.atCycleEnd ? 1 : 0 });
  }

  /** Move to another plan: an upgrade now (the provider prorates), a downgrade at the end of the period. */
  async changePlan(providerSubscriptionId: string, input: { providerPlanId: string; atCycleEnd: boolean }): Promise<void> {
    await this.call("PATCH", `/subscriptions/${encodeURIComponent(providerSubscriptionId)}`, {
      plan_id: input.providerPlanId,
      schedule_change_at: input.atCycleEnd ? "cycle_end" : "now",
    });
  }
}
