import type { SupabaseClient } from "@supabase/supabase-js";
import type { Logger } from "../runner";
import { renderNotificationEmail, type EmailSender } from "./email";

export interface ClaimedEmail {
  id: string;
  org_id: string;
  user_id: string;
  type: string;
  title: string;
  body: string | null;
  link: string | null;
  email: string | null;
  org_name: string;
}

export interface EmailStore {
  /** Hands out pending emails once each (the database marks them "sending"). */
  claim(limit: number): Promise<ClaimedEmail[]>;
  finish(id: string, state: "sent" | "failed" | "skipped", detail: string | null): Promise<void>;
}

export function supabaseEmailStore(db: SupabaseClient): EmailStore {
  return {
    async claim(limit) {
      const { data, error } = await db.rpc("claim_notification_emails", { p_limit: limit });
      if (error) throw new Error(`claim emails: ${error.message}`);
      return (data ?? []) as ClaimedEmail[];
    },
    async finish(id, state, detail) {
      const { error } = await db
        .from("notifications")
        .update({ email_state: state, email_detail: detail ? detail.slice(0, 500) : null, emailed_at: new Date().toISOString() })
        .eq("id", id);
      if (error) throw new Error(`record email outcome: ${error.message}`);
    },
  };
}

export interface SweepDeps {
  store: EmailStore;
  /** null when email is not set up on this server: every claimed email is marked skipped with that reason. */
  sender: EmailSender | null;
  appUrl: string | null;
  log: Logger;
  limit?: number;
}

export interface SweepSummary {
  sent: number;
  failed: number;
  skipped: number;
}

/**
 * Sends the emails that are waiting. One failure never stops the others, and every email ends as sent, failed
 * or skipped WITH a reason on its row. The row is marked only after the provider confirmed (or refused).
 */
export async function sweepEmails(d: SweepDeps): Promise<SweepSummary> {
  const summary: SweepSummary = { sent: 0, failed: 0, skipped: 0 };
  const rows = await d.store.claim(d.limit ?? 25);
  for (const row of rows) {
    if (!d.sender) {
      await d.store.finish(row.id, "skipped", "Email is not set up on this server yet.");
      summary.skipped++;
      continue;
    }
    if (!row.email) {
      await d.store.finish(row.id, "skipped", "This person has no email address on file.");
      summary.skipped++;
      continue;
    }
    try {
      const msg = renderNotificationEmail({ type: row.type, title: row.title, body: row.body, link: row.link, orgName: row.org_name }, d.appUrl);
      await d.sender.send({ to: row.email, ...msg });
      await d.store.finish(row.id, "sent", null);
      summary.sent++;
    } catch (e) {
      const reason = e instanceof Error ? e.message : "The email could not be sent.";
      d.log.warn("notification email failed", { notification_id: row.id, org_id: row.org_id, error: reason });
      await d.store.finish(row.id, "failed", reason);
      summary.failed++;
    }
  }
  return summary;
}
