import { NextResponse } from "next/server";
import { z } from "zod";
import { AppError, exportDownloadName } from "@growth-os/shared";
import { withOrg } from "@/lib/api/with-org";
import { presignGet } from "@/lib/server-only/r2";
import { audit } from "@/lib/api/audit";

export const dynamic = "force-dynamic";

const input = z.object({ id: z.string().uuid() }).strict();

/**
 * Owner or admin: download a ready export. The workspace comes from the session, and the row is read with the person's
 * own session: the database shows it to owners and admins of that workspace only, so for anyone else it is simply
 * "not found". The browser is sent to a link that works for two minutes. The file itself stays private in storage.
 */
export const GET = withOrg({ feature: "team", level: "view", input }, async (ctx, { id }) => {
  const { data: row, error } = await ctx.supabase.from("data_exports").select("id, status, object_key, expires_at").eq("id", id).eq("org_id", ctx.orgId).maybeSingle();
  if (error) throw new AppError("INTERNAL_ERROR", "Could not load the export.", 500, error.message);
  if (!row) throw new AppError("NOT_FOUND", "That export was not found.", 404);
  if (row.status !== "ready" || !row.object_key || !row.expires_at || new Date(row.expires_at).getTime() <= Date.now()) {
    throw new AppError("NOT_FOUND", "That export is no longer available. Ask for a new one.", 410);
  }
  const { data: org } = await ctx.supabase.from("organizations").select("slug").eq("id", ctx.orgId).maybeSingle();
  const url = await presignGet(row.object_key, 120, exportDownloadName(org?.slug ?? "workspace", new Date()));
  await audit({ userId: ctx.user.id, orgId: ctx.orgId }, "data.export_downloaded", { type: "data_export", id: row.id });
  return NextResponse.redirect(url, 302);
});
