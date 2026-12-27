import { NextResponse } from "next/server";
import { z } from "zod";
import { AppError } from "@growth-os/shared";
import { withOrg } from "@/lib/api/with-org";
import { presignGet } from "@/lib/server-only/r2";

export const dynamic = "force-dynamic";

const input = z.object({ from: z.enum(["task", "post", "earlier"]), id: z.string().uuid() }).strict();
const TABLE = { task: "ticket_attachments", post: "content_item_media", earlier: "content_media_history" } as const;

/**
 * Save one of the workspace's files. The row is read with the person's own session, so the database decides whether
 * they may see it; the browser is then sent to a link that saves the file and works for two minutes.
 */
export const GET = withOrg({ feature: "board", level: "view", input }, async (ctx, { from, id }) => {
  const { data: row, error } = await ctx.supabase.from(TABLE[from]).select("*").eq("id", id).eq("org_id", ctx.orgId).maybeSingle();
  if (error) throw new AppError("INTERNAL_ERROR", "Could not load the file.", 500, error.message);
  const path = row?.path;
  if (!path || !path.startsWith(`org/${ctx.orgId}/`)) throw new AppError("NOT_FOUND", "That file was not found.", 404);
  const extension = path.slice(path.lastIndexOf("."));
  const name = row && "name" in row && typeof row.name === "string" ? row.name : `file${extension}`;
  return NextResponse.redirect(await presignGet(path, 120, name.toLowerCase().endsWith(extension) ? name : `${name}${extension}`), 302);
});
