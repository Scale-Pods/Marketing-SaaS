"use server";

import { createHash, randomBytes } from "node:crypto";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { AppError, clientIdSchema, clientInviteSchema, clientProjectsSchema } from "@growth-os/shared";
import { withOrgAction, type OrgContext } from "@/lib/api/with-org";

// Only an owner or admin may let someone from outside in; the database checks that with the caller's own identity.
const GATE = { feature: "board", level: "full" } as const;

function dbFailure(ctx: OrgContext, what: string, error: { code?: string; message: string }): AppError {
  if (error.code === "42501") return new AppError("FORBIDDEN", error.message, 403);
  if (error.code === "22023") return new AppError("VALIDATION_ERROR", error.message, 400);
  ctx.log.error(what, { error: error.message, code: error.code });
  return new AppError("INTERNAL_ERROR", "Something went wrong. Please try again.", 500);
}

const done = () => {
  revalidatePath("/projects", "layout");
  revalidatePath("/board");
};

/** A client of the workspace the person is in: someone in two workspaces never changes one from the other. */
async function assertClientHere(ctx: OrgContext, clientId: string) {
  const { data } = await ctx.supabase.from("client_people").select("id").eq("id", clientId).eq("org_id", ctx.orgId).maybeSingle();
  if (!data) throw new AppError("NOT_FOUND", "That client was not found.", 404);
}

/** Invite a client, or show an existing one another project. Only a hash of the link is stored; it is returned once. */
export const inviteClientAction = withOrgAction(
  { ...GATE, input: z.object({ email: z.string(), name: z.string(), projectIds: z.array(z.string()) }).strict() },
  async (ctx, raw) => {
    const parsed = clientInviteSchema.safeParse(raw);
    if (!parsed.success) throw new AppError("VALIDATION_ERROR", parsed.error.issues[0]?.message ?? "Check the details.", 400);
    const token = randomBytes(32).toString("hex");
    const { data, error } = await ctx.supabase.rpc("client_invite", {
      p_org: ctx.orgId,
      p_email: parsed.data.email,
      p_name: parsed.data.name,
      p_token_hash: createHash("sha256").update(token).digest("hex"),
      p_projects: parsed.data.projectIds,
    });
    if (error) throw dbFailure(ctx, "invite client failed", error);
    done();
    const needsLink = (data as { needsLink?: boolean } | null)?.needsLink === true;
    const base = process.env.NEXT_PUBLIC_APP_URL ?? "http://localhost:3000";
    // someone who has already joined needs no new link: the project simply appears for them
    return { link: needsLink ? `${base}/client/join/${token}` : null };
  },
);

export const setClientProjectsAction = withOrgAction({ ...GATE, input: clientProjectsSchema }, async (ctx, i) => {
  await assertClientHere(ctx, i.clientId);
  const { error } = await ctx.supabase.rpc("client_set_projects", { p_client: i.clientId, p_projects: i.projectIds });
  if (error) throw dbFailure(ctx, "change a client's projects failed", error);
  done();
  return {};
});

export const removeClientAction = withOrgAction({ ...GATE, input: clientIdSchema }, async (ctx, i) => {
  await assertClientHere(ctx, i.clientId);
  const { error } = await ctx.supabase.rpc("client_remove", { p_client: i.clientId });
  if (error) throw dbFailure(ctx, "remove client failed", error);
  done();
  return {};
});
