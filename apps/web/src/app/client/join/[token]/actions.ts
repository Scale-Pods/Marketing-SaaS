"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { AppError } from "@growth-os/shared";
import { withUserAction } from "@/lib/api/with-user";

/** Hash, expiry, confirmed and matching email, and single use are all checked by the database. */
export const acceptClientInviteAction = withUserAction(z.object({ token: z.string().regex(/^[a-f0-9]{64}$/, "This invitation link is not valid.") }).strict(), async (ctx, i) => {
  const { error } = await ctx.supabase.rpc("client_accept", { p_token: i.token });
  if (error) {
    // these messages are written for people ("sent to a different email address", "has expired")
    if (error.code === "42501" || error.code === "22023") throw new AppError("VALIDATION_ERROR", error.message, 400);
    ctx.log.error("accept client invitation failed", { error: error.message, code: error.code });
    throw new AppError("INTERNAL_ERROR", "Could not accept the invitation.", 500);
  }
  revalidatePath("/client", "layout");
  return {};
});
