import "server-only";
import type { Ticket } from "@growth-os/db";
import type { getAppContext } from "@/lib/app-context";
import { toBoardTicket } from "@/lib/server-only/board";
import type { Person } from "@/components/board/types";

type Context = Awaited<ReturnType<typeof getAppContext>>;

const PAGE = 1000;
const PAGES = 10;

/** Every row, a thousand at a time. A failed read is an error: a short count would read as "nothing is late". */
async function every<T>(read: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>): Promise<{ rows: T[]; full: boolean }> {
  const rows: T[] = [];
  for (let page = 0; page < PAGES; page++) {
    const { data, error } = await read(page * PAGE, (page + 1) * PAGE - 1);
    if (error) throw new Error(`The team's work could not be loaded: ${error.message}`);
    rows.push(...(data ?? []));
    if ((data ?? []).length < PAGE) return { rows, full: false };
  }
  return { rows, full: true };
}

/** The workspace's unfinished tasks, from every brand, and the people who can be given them. */
export async function loadOpenWork({ supabase, org }: Context) {
  const [open, people] = await Promise.all([
    every<Ticket>((from, to) => supabase.from("tickets").select("*").eq("org_id", org.id).neq("status", "done").order("id").range(from, to)),
    supabase.rpc("board_people", { p_org: org.id }),
  ]);
  if (people.error) throw new Error(`The team could not be loaded: ${people.error.message}`);
  return {
    tickets: open.rows.map(toBoardTicket),
    people: (people.data ?? []).map((p): Person => ({ userId: p.user_id, name: p.full_name, avatar: p.avatar_url, level: p.level })),
    full: open.full,
  };
}

/** What was finished, and the time logged, in the last `days` days (and one more, for readers ahead of the server's clock). */
export async function loadPastWork({ supabase, org }: Context, days: number) {
  const since = new Date(Date.now() - (days + 1) * 86_400_000).toISOString();
  const [done, time] = await Promise.all([
    every<Ticket>((from, to) => supabase.from("tickets").select("*").eq("org_id", org.id).eq("status", "done").gte("accepted_at", since).order("id").range(from, to)),
    every<{ user_id: string | null; minutes: number; day: string }>((from, to) =>
      supabase.from("ticket_time").select("user_id, minutes, day").eq("org_id", org.id).gte("day", since.slice(0, 10)).order("id").range(from, to)),
  ]);
  return { done: done.rows.map(toBoardTicket), time: time.rows.map((e) => ({ userId: e.user_id, minutes: e.minutes, day: e.day })), full: done.full || time.full };
}
