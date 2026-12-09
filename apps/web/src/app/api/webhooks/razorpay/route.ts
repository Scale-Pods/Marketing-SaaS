import { NextResponse, type NextRequest } from "next/server";
import { AppError, createLogger } from "@growth-os/shared";
import { checkEventFreshness, parseRazorpayEvent, processBillingEvent, verifyRazorpaySignature } from "@growth-os/billing";
import { supabaseReceiptStore } from "@/lib/server-only/webhook-store";
import { supabaseBillingStore } from "@/lib/server-only/billing";

const log = createLogger({ service: "web", route: "razorpay-webhook" });
const PROVIDER = "razorpay";

/**
 * Payment events from Razorpay. This is the ONLY way a plan changes or credits are granted:
 * the signature is verified over the RAW body, the event is stored once (a replay is acknowledged, not applied again),
 * and the database function decides what the event means (order-tolerant, idempotent per billing period).
 */
export async function POST(req: NextRequest) {
  const rawBody = await req.text();
  if (rawBody.length > 200_000) return NextResponse.json({ error: "too large" }, { status: 413 });

  let eventId: string | null = null;
  let stored = false;
  const receipts = supabaseReceiptStore();
  try {
    verifyRazorpaySignature({
      rawBody,
      signature: req.headers.get("x-razorpay-signature"),
      secret: process.env.RAZORPAY_WEBHOOK_SECRET ?? "",
    });

    eventId = req.headers.get("x-razorpay-event-id");
    const parsed = parseRazorpayEvent(rawBody, eventId);
    if (parsed.kind === "ignored") {
      log.info("razorpay event acknowledged", { reason: parsed.reason });
      return NextResponse.json({ ok: true, status: "ignored" }, { status: 200 });
    }
    const { event } = parsed;
    checkEventFreshness(Math.floor(event.createdAt.getTime() / 1000));

    if (!(await receipts.insert(PROVIDER, event.eventId))) {
      return NextResponse.json({ ok: true, status: "duplicate" }, { status: 200 });
    }
    stored = true;

    const outcome = await processBillingEvent(supabaseBillingStore(), event);
    log.info("billing event processed", { event_id: event.eventId, type: event.type, outcome, org_id: event.orgId ?? undefined });
    return NextResponse.json({ ok: true, status: outcome }, { status: 200 });
  } catch (e) {
    // Give the receipt back so Razorpay's retry is processed from the start instead of being treated as a replay.
    if (stored && eventId) {
      try {
        await receipts.remove(PROVIDER, eventId);
      } catch (releaseError) {
        log.error("could not release webhook receipt", {
          event_id: eventId,
          error: releaseError instanceof Error ? releaseError.message : String(releaseError),
        });
      }
    }
    if (e instanceof AppError) {
      if (e.code === "UNAUTHORIZED") return NextResponse.json({ error: "unauthorized" }, { status: 401 });
      if (e.code === "VALIDATION_ERROR") return NextResponse.json({ error: "invalid event" }, { status: 400 });
      log.error("billing webhook refused", { event_id: eventId ?? undefined, code: e.code, error: e.message });
      return NextResponse.json({ error: "server error" }, { status: e.statusCode >= 400 ? e.statusCode : 500 });
    }
    log.error("billing webhook failed", { event_id: eventId ?? undefined, error: e instanceof Error ? e.message : String(e) });
    return NextResponse.json({ error: "server error" }, { status: 500 });
  }
}
