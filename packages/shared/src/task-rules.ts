// Task rules: what the board can do by itself. Shared by the screen and the server; the database does the work
// (task_rules_save, task_rules_remind and a trigger on the tasks).
import { z } from "zod";

export const OVERDUE_REPEATS = [0, 1, 3, 7] as const;
export const OVERDUE_REPEAT_LABELS: Record<(typeof OVERDUE_REPEATS)[number], string> = { 0: "Once", 1: "Every day", 3: "Every 3 days", 7: "Every week" };

/** Days the person has for a "Fix" subtask. 0 is the same day. */
export const SEND_BACK_DUE_DAYS = [0, 1, 2, 3, 7] as const;
export const sendBackDueLabel = (days: number): string => (days === 0 ? "The same day" : days === 1 ? "The next day" : `In ${days} days`);

export const taskRulesSchema = z
  .object({
    overdueOn: z.boolean(),
    overdueRepeatDays: z.union([z.literal(0), z.literal(1), z.literal(3), z.literal(7)]),
    overdueTellLeads: z.boolean(),
    sendbackOn: z.boolean(),
    sendbackDueDays: z.number().int().min(0).max(30),
  })
  .strict();
export type TaskRules = z.infer<typeof taskRulesSchema>;

/** What a workspace has before anyone changes it: nothing runs. */
export const DEFAULT_TASK_RULES: TaskRules = { overdueOn: false, overdueRepeatDays: 0, overdueTellLeads: true, sendbackOn: false, sendbackDueDays: 1 };
