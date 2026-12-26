"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { AppError } from "@growth-os/shared";
import { withOrgAction } from "@/lib/api/with-org";

// Notifications belong to the person. Row-level security limits every query here to the caller's own rows,
// and a browser can change nothing on a notification except when it was read (column grant).
const FEATURE = "brand"; // every member holds at least view on this; the rows themselves are private
const TYPE = z.string().regex(/^[a-z][a-z_]{0,59}$/);

export const markNotificationReadAction = withOrgAction(
  { feature: FEATURE, level: "view", input: z.object({ id: z.string().uuid() }).strict() },
  async (ctx, i) => {
    const { error } = await ctx.supabase
      .from("notifications")
      .update({ read_at: new Date().toISOString() })
      .eq("id", i.id)
      .eq("org_id", ctx.orgId)
      .eq("user_id", ctx.user.id)
      .is("read_at", null);
    if (error) {
      ctx.log.error("mark notification read failed", { error: error.message });
      throw new AppError("INTERNAL_ERROR", "Could not update that notification.", 500);
    }
    revalidatePath("/notifications");
    return {};
  },
);

export const markAllNotificationsReadAction = withOrgAction({ feature: FEATURE, level: "view" }, async (ctx) => {
  const { error } = await ctx.supabase
    .from("notifications")
    .update({ read_at: new Date().toISOString() })
    .eq("org_id", ctx.orgId)
    .eq("user_id", ctx.user.id)
    .is("read_at", null);
  if (error) {
    ctx.log.error("mark all notifications read failed", { error: error.message });
    throw new AppError("INTERNAL_ERROR", "Could not update your notifications.", 500);
  }
  revalidatePath("/notifications");
  return {};
});

/** The person's choices per notification type: show in the app, send by email. */
export const saveNotificationPrefsAction = withOrgAction(
  { feature: FEATURE, level: "view", input: z.object({ prefs: z.array(z.object({ type: TYPE, inApp: z.boolean(), email: z.boolean() }).strict()).min(1).max(40) }).strict() },
  async (ctx, i) => {
    const rows = i.prefs.map((p) => ({ org_id: ctx.orgId, user_id: ctx.user.id, type: p.type, in_app: p.inApp, email: p.email }));
    const { error } = await ctx.supabase.from("notification_prefs").upsert(rows, { onConflict: "org_id,user_id,type" });
    if (error) {
      ctx.log.error("save notification prefs failed", { error: error.message });
      throw new AppError("INTERNAL_ERROR", "Could not save your choices. Please try again.", 500);
    }
    revalidatePath("/settings/notifications");
    return { saved: rows.length };
  },
);
