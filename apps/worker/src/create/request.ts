import type { SupabaseClient } from "@supabase/supabase-js";
import { aiChoice, createSkill, ownWords, type CreateIdea } from "@growth-os/shared";

/** What someone asked for on the Create screen, for the step that writes the post they picked. */
export interface CreateRequest {
  /** The AI they chose to write, if not the usual one. */
  model?: string;
  text: string;
  /** Their own words in it: the numbers there are theirs to use. */
  given: string;
}

export async function trendTopic(db: SupabaseClient, orgId: string, signalId: string | null): Promise<string | null> {
  if (!signalId) return null;
  const { data, error } = await db.from("trend_signals").select("topic").eq("id", signalId).eq("org_id", orgId).maybeSingle();
  if (error) throw new Error(`load trend: ${error.message}`);
  return (data?.topic as string | undefined) ?? null;
}

/** The request behind a studio job, a carousel or a video, or null when it was started in the studio itself. */
export async function createRequest(db: SupabaseClient, orgId: string, column: "studio_job_id" | "carousel_job_id" | "video_job_id", id: string): Promise<CreateRequest | null> {
  const { data, error } = await db.from("create_drafts").select("ask, notes, material, ideas, picked, signal_id, skill, ai").eq("org_id", orgId).eq(column, id).limit(1).maybeSingle();
  if (error) throw new Error(`load request: ${error.message}`);
  if (!data) return null;
  const d = data as { ask: string; notes: string[]; material: string | null; ideas: CreateIdea[]; picked: number | null; signal_id: string | null; skill: string | null; ai: string | null };
  const skill = createSkill(d.skill);
  const model = aiChoice(d.ai).model;
  const idea = d.picked === null ? undefined : d.ideas[d.picked];
  return {
    ...(model && { model }),
    text: [
      `They asked for: ${d.ask}`,
      ...(skill ? [`The kind of post they chose: ${skill.label}. ${skill.instruction}`] : []),
      ...d.notes.map((n) => `Then they said: ${n}`),
      ...(idea ? [`The idea they picked: ${idea.title}. ${idea.what}`, idea.opening && `Its opening line: ${idea.opening}`] : []),
      d.material && `From the file they attached: ${d.material}`,
    ]
      .filter(Boolean)
      .join("\n"),
    given: ownWords(d, await trendTopic(db, orgId, d.signal_id)),
  };
}
