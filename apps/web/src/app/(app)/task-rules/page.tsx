import { DEFAULT_TASK_RULES, taskRulesSchema } from "@growth-os/shared";
import { getAppContext } from "@/lib/app-context";
import { PageHeader } from "@/components/ui/PageHeader";
import { TaskRulesView, type RuleRun } from "@/components/task-rules/TaskRulesView";

export const dynamic = "force-dynamic";

export default async function TaskRulesPage() {
  const { supabase, org, features } = await getAppContext();
  const level = features.find((f) => f.feature === "board")?.level ?? "none";

  const [rules, runs, people] = await Promise.all([
    supabase.from("task_rules").select("overdue_on, overdue_repeat_days, overdue_tell_leads, sendback_on, sendback_due_days").eq("org_id", org.id).maybeSingle(),
    supabase.from("task_rule_runs").select("id, rule, day, ticket_id, made_ticket_id, person_id").eq("org_id", org.id).order("created_at", { ascending: false }).limit(20),
    supabase.rpc("board_people", { p_org: org.id }),
  ]);
  if (rules.error || runs.error || people.error) throw new Error("The task rules could not be loaded.");

  const ids = [...new Set((runs.data ?? []).flatMap((r) => [r.ticket_id, ...(r.made_ticket_id ? [r.made_ticket_id] : [])]))];
  const tickets = ids.length ? await supabase.from("tickets").select("id, number, title").eq("org_id", org.id).in("id", ids) : { data: [], error: null };
  if (tickets.error) throw new Error("The task rules could not be loaded.");

  const task = new Map((tickets.data ?? []).map((t) => [t.id, t]));
  const name = new Map((people.data ?? []).map((p) => [p.user_id, p.full_name]));
  const saved = rules.data
    ? taskRulesSchema.parse({
        overdueOn: rules.data.overdue_on,
        overdueRepeatDays: rules.data.overdue_repeat_days,
        overdueTellLeads: rules.data.overdue_tell_leads,
        sendbackOn: rules.data.sendback_on,
        sendbackDueDays: rules.data.sendback_due_days,
      })
    : DEFAULT_TASK_RULES;

  return (
    <>
      <PageHeader title="Task" serifWord="rules" subtitle="Small jobs the Board does by itself, so nobody has to remember them." />
      <TaskRulesView
        rules={saved}
        canManage={level === "full"}
        runs={(runs.data ?? []).flatMap((r): RuleRun[] => {
          const t = task.get(r.ticket_id);
          if (!t) return [];
          const made = r.made_ticket_id ? task.get(r.made_ticket_id) : undefined;
          return [{ id: r.id, rule: r.rule, day: r.day, number: t.number, title: t.title, madeNumber: made?.number ?? null, person: r.person_id ? (name.get(r.person_id) ?? null) : null }];
        })}
      />
    </>
  );
}
