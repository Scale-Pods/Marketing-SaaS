"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { AppError, taskRulesSchema } from "@growth-os/shared";
import { withOrgAction } from "@/lib/api/with-org";

// Who may change the rules is decided again by the database (task_rules_save).
export const saveTaskRulesAction = withOrgAction({ feature: "board", level: "full", input: z.object({ rules: z.unknown() }).strict() }, async (ctx, i) => {
  const parsed = taskRulesSchema.safeParse(i.rules);
  if (!parsed.success) throw new AppError("VALIDATION_ERROR", "Those settings are not valid.", 400);
  const r = parsed.data;
  const { error } = await ctx.supabase.rpc("task_rules_save", {
    p_org: ctx.orgId,
    p_overdue_on: r.overdueOn,
    p_repeat: r.overdueRepeatDays,
    p_tell_leads: r.overdueTellLeads,
    p_sendback_on: r.sendbackOn,
    p_due_days: r.sendbackDueDays,
  });
  if (error) {
    if (error.code === "42501") throw new AppError("FORBIDDEN", error.message, 403);
    ctx.log.error("could not save the task rules", { error: error.message, code: error.code });
    throw new AppError("INTERNAL_ERROR", "Could not save. Please try again.", 500);
  }
  revalidatePath("/task-rules");
  return { ok: true };
});
