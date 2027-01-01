import "server-only";
import { ASK_ACTION_BUTTONS, TICKET_PRIORITIES, TICKET_TYPES, ticketKey, type AskProposal, type AskSource } from "@growth-os/shared";
import type { ChatTool, ChatToolCall } from "@growth-os/ai";
import { Refused } from "@/lib/server-only/ask-refused";
import type { LookupContext } from "@/lib/server-only/ask-tools";
import { journeyActionsFor } from "@/lib/server-only/journey-actions";

/**
 * What Ask AI may suggest. Nothing here writes anything: it turns the model's words into one card, with every name and
 * number looked up, so the person sees exactly what their button would do. The database checks their rights again
 * when they press it.
 */
export interface SuggestContext extends LookupContext {
  /** The chat's project, used when the model names none. */
  projectId: string | null;
}

const PRIORITIES = Object.keys(TICKET_PRIORITIES);
const TYPES = Object.keys(TICKET_TYPES);
const who = { type: "string" as const, description: "A person's name as it is on the board, or \"me\"." };

const TOOLS: ChatTool[] = [
  {
    name: "suggest_task",
    description: "Suggest a new task on the board. This only shows the person a card; the task is made if they press its button.",
    parameters: {
      type: "object",
      properties: {
        title: { type: "string", description: "Short, up to 200 characters." },
        details: { type: "string", description: "What is wanted." },
        assignee: who,
        checker: who,
        due: { type: "string", description: "YYYY-MM-DD" },
        priority: { type: "string", enum: PRIORITIES },
        type: { type: "string", enum: TYPES },
        project: { type: "string", description: "Part of a project name." },
      },
      required: ["title"],
    },
  },
  {
    name: "suggest_task_change",
    description: "Suggest changing who does or checks a task, its due date or its priority. Shows a card; nothing changes until they press it.",
    parameters: {
      type: "object",
      properties: {
        number: { type: "integer", description: "The number in the task's key, 12 for T-12." },
        assignee: who,
        checker: who,
        due: { type: "string", description: "YYYY-MM-DD, or \"none\" to clear it." },
        priority: { type: "string", enum: PRIORITIES },
      },
      required: ["number"],
    },
  },
  {
    name: "suggest_send_for_check",
    description: "Suggest sending a task to be checked (the In Review column). Shows a card; nothing moves until they press it.",
    parameters: { type: "object", properties: { number: { type: "integer", description: "The number in the task's key." } }, required: ["number"] },
  },
];

interface Person {
  user_id: string;
  full_name: string;
  level: number;
}

const text = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");
const isDay = (v: string) => /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`)) && new Date(`${v}T00:00:00Z`).toISOString().startsWith(v);
const dayWords = (v: string | null) => (v ? new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).format(new Date(`${v}T00:00:00Z`)) : "No date");
const priorityWords = (v: string) => TICKET_PRIORITIES[v as keyof typeof TICKET_PRIORITIES] ?? v;

function findPerson(people: Person[], said: string, me: string): Person {
  const wanted = said.toLowerCase();
  const working = people.filter((p) => p.level >= 2);
  const found = wanted === "me" ? people.filter((p) => p.user_id === me) : working.filter((p) => p.full_name.toLowerCase() === wanted);
  const matches = found.length ? found : working.filter((p) => p.full_name.toLowerCase().includes(wanted));
  const names = working.map((p) => p.full_name).join(", ");
  if (!matches.length) throw new Refused(`Nobody who can work on the board is called "${said}". They are: ${names}.`);
  if (matches.length > 1) throw new Refused(`More than one person matches "${said}": ${matches.map((p) => p.full_name).join(", ")}. Ask which one.`);
  if (matches[0]!.level < 2) throw new Refused(`${matches[0]!.full_name} cannot work on the board.`);
  return matches[0]!;
}

async function build(c: SuggestContext, name: string, args: Record<string, unknown>): Promise<AskProposal> {
  const read = await c.supabase.rpc("board_people", { p_org: c.orgId });
  if (read.error) throw new Error(`could not read the people: ${read.error.message}`);
  const people = (read.data ?? []) as Person[];
  const nameOf = (id: string | null) => (id ? (people.find((p) => p.user_id === id)?.full_name ?? "Someone no longer here") : "Nobody");
  const full = (c.levels.get("board") ?? 0) >= 3;
  const due = text(args.due, 20);
  if (due && due !== "none" && !isDay(due)) throw new Refused("The date has to be written as YYYY-MM-DD.");
  const priority = text(args.priority, 20);
  if (priority && !PRIORITIES.includes(priority)) throw new Refused(`Priority is one of: ${PRIORITIES.join(", ")}.`);
  const assignee = text(args.assignee, 100);
  const checker = text(args.checker, 100);

  if (name === "suggest_task") {
    const title = text(args.title, 200);
    if (!title) throw new Refused("Give the task a title.");
    const details = text(args.details, 4000);
    const to = assignee ? findPerson(people, assignee, c.userId) : null;
    if (to && !full && to.user_id !== c.userId) throw new Refused("Only someone with full board access can give a task to another person. Suggest it for this person, or for nobody.");
    const by = checker ? findPerson(people, checker, c.userId) : null;
    const type = TYPES.includes(text(args.type, 20)) ? text(args.type, 20) : "task";

    const projects = await c.supabase.from("projects").select("id, name, brand_id").eq("org_id", c.orgId).neq("status", "archived").limit(500);
    if (projects.error) throw new Error(`could not read the projects: ${projects.error.message}`);
    const said = text(args.project, 100).toLowerCase();
    let project = projects.data.find((p) => p.id === c.projectId) ?? null;
    if (said) {
      const exact = projects.data.filter((p) => p.name.toLowerCase() === said);
      const matches = exact.length ? exact : projects.data.filter((p) => p.name.toLowerCase().includes(said));
      if (matches.length !== 1) throw new Refused(matches.length ? `More than one project matches: ${matches.map((p) => p.name).join(", ")}. Ask which one.` : "No project has that name.");
      project = matches[0]!;
    }

    const rows: [string, string][] = [
      ["For", to?.full_name ?? "Nobody yet"],
      ["Checked by", by?.full_name ?? "Nobody set"],
      ["Due", dayWords(isDay(due) ? due : null)],
      ["Priority", priorityWords(priority || "medium")],
      ["Type", TICKET_TYPES[type as keyof typeof TICKET_TYPES]],
    ];
    if (project) rows.push(["Project", project.name]);
    if (details) rows.push(["Details", details.length > 280 ? `${details.slice(0, 280)}…` : details]);
    return {
      kind: "create_task",
      params: {
        title,
        description: details,
        type,
        priority: priority || "medium",
        assignee_id: to?.user_id ?? "",
        reviewer_id: by?.user_id ?? "",
        due_date: isDay(due) ? due : "",
        project_id: project?.id ?? "",
        brand_id: project?.brand_id ?? c.brandId ?? "",
      },
      show: { title: `Create a task: ${title}`, rows },
    };
  }

  const number = typeof args.number === "number" && Number.isInteger(args.number) ? args.number : 0;
  const found = await c.supabase.from("tickets").select("id, number, title, status, priority, due_date, assignee_id, reviewer_id, reporter_id").eq("org_id", c.orgId).eq("number", number).maybeSingle();
  if (found.error) throw new Error(`could not read the task: ${found.error.message}`);
  const t = found.data;
  if (!t) throw new Refused(`There is no task ${ticketKey(number)}.`);
  if (!full && ![t.assignee_id, t.reviewer_id, t.reporter_id].includes(c.userId)) throw new Refused("This person can only change tasks they are on. Someone with full board access can change any task.");
  const label = `${ticketKey(t.number)} ${t.title}`;

  if (name === "suggest_send_for_check") {
    if (t.status === "done") throw new Refused(`${ticketKey(t.number)} is already finished.`);
    if (t.status === "in_review") throw new Refused(`${ticketKey(t.number)} is already waiting to be checked.`);
    return { kind: "send_for_check", params: { ticket_id: t.id }, show: { title: `Send ${label} to be checked`, rows: [["Checked by", t.reviewer_id ? nameOf(t.reviewer_id) : "Nobody set"]] } };
  }

  const changes: Record<string, string> = {};
  const rows: [string, string][] = [];
  if ((assignee || checker) && !full) throw new Refused("Only someone with full board access can change who is on a task.");
  for (const [said, key, was, row] of [
    [assignee, "assignee_id", t.assignee_id, "Who does it"],
    [checker, "reviewer_id", t.reviewer_id, "Who checks it"],
  ] as const) {
    if (!said) continue;
    const next = said.toLowerCase() === "nobody" ? null : findPerson(people, said, c.userId).user_id;
    if (next === was) continue;
    changes[key] = next ?? "";
    rows.push([row, `${nameOf(was)} → ${nameOf(next)}`]);
  }
  if (due) {
    const next = due === "none" ? null : due;
    if (next !== t.due_date) {
      changes.due_date = next ?? "";
      rows.push(["Due", `${dayWords(t.due_date)} → ${dayWords(next)}`]);
    }
  }
  if (priority && priority !== t.priority) {
    changes.priority = priority;
    rows.push(["Priority", `${priorityWords(t.priority)} → ${priorityWords(priority)}`]);
  }
  if (!rows.length) throw new Refused("Nothing would change: the task already is that way.");
  return { kind: "change_task", params: { ticket_id: t.id, changes }, show: { title: `Change ${label}`, rows } };
}

export function suggestionsFor(levels: ReadonlyMap<string, number>) {
  const board = (levels.get("board") ?? 0) >= 2;
  const journey = journeyActionsFor(levels);
  const tools = [...(board ? TOOLS : []), ...journey.map((a) => a.tool)];
  return {
    tools,
    board,
    journey: journey.length > 0,
    has: (name: string) => tools.some((t) => t.name === name),
    async run(c: SuggestContext, call: ChatToolCall): Promise<{ content: string; sources: AskSource[]; proposal?: AskProposal }> {
      if (!tools.some((t) => t.name === call.name)) throw new Error(`no suggestion called ${call.name}`);
      try {
        const step = journey.find((a) => a.tool.name === call.name);
        const proposal = step ? await step.propose(c, call.args ?? {}) : await build(c, call.name, call.args ?? {});
        return {
          content: JSON.stringify({ card_on_their_screen: proposal.show.title, its_button: proposal.show.button ?? ASK_ACTION_BUTTONS[proposal.kind], it_says: proposal.show.rows.map(([k, v]) => `${k}: ${v}`), note: "They can read the card, so do not copy it out. Nothing has been done: it happens only if they press its button. Do not say it was done." }),
          sources: [],
          proposal,
        };
      } catch (e) {
        if (!(e instanceof Refused)) throw e;
        return { content: JSON.stringify({ no_card: e.message }), sources: [] };
      }
    },
  };
}
