import { createHmac, timingSafeEqual } from "node:crypto";
import { AppError } from "@growth-os/shared";

/**
 * Razorpay retries a failed delivery for about a day, so the freshness window is wide.
 * Replays inside it are harmless: every event id is applied once (billing_events is unique on it).
 */
export const RAZORPAY_EVENT_MAX_AGE_SECONDS = 2 * 24 * 60 * 60;
const FUTURE_TOLERANCE_SECONDS = 300;

export interface RazorpaySignatureInput {
  /** The exact bytes received, as text. Never a re-serialised JSON object. */
  rawBody: string;
  /** The X-Razorpay-Signature header. */
  signature: string | null | undefined;
  secret: string;
}

/** HMAC-SHA256 of the raw body with the webhook secret, compared in constant time. Throws a typed error. */
export function verifyRazorpaySignature(input: RazorpaySignatureInput): void {
  if (!input.secret) throw new AppError("INTERNAL_ERROR", "Razorpay webhook secret is not configured", 500);
  const given = (input.signature ?? "").trim().toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(given)) throw new AppError("UNAUTHORIZED", "Invalid webhook signature", 401);
  const expected = createHmac("sha256", input.secret).update(input.rawBody).digest();
  const actual = Buffer.from(given, "hex");
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) {
    throw new AppError("UNAUTHORIZED", "Invalid webhook signature", 401);
  }
}

/** Refuse events that are far too old or from the future (the body carries `created_at`, unix seconds). */
export function checkEventFreshness(createdAtSec: number, nowSec: number = Math.floor(Date.now() / 1000)): void {
  if (!Number.isFinite(createdAtSec)) throw new AppError("UNAUTHORIZED", "Webhook has no valid time", 401);
  if (createdAtSec < nowSec - RAZORPAY_EVENT_MAX_AGE_SECONDS || createdAtSec > nowSec + FUTURE_TOLERANCE_SECONDS) {
    throw new AppError("UNAUTHORIZED", "Webhook time is outside the allowed window", 401);
  }
}
