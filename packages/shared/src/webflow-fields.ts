import { z } from "zod";

/**
 * Every Webflow blog has its own fields. This says which part of a post goes into which of them. Used by the screen that
 * connects a site, and by the server, which checks the same rules again.
 */
export interface WebflowField {
  slug: string;
  name: string;
  type: string;
  required: boolean;
}

const TEXT = ["PlainText"];
export const WEBFLOW_PARTS = [
  { id: "body", name: "Text of the post", types: ["RichText"], guess: /body|content|text|article/i },
  { id: "summary", name: "Summary", types: TEXT, guess: /summary|excerpt|intro|description|teaser/i },
  { id: "cover", name: "Cover picture", types: ["Image"], guess: /main|cover|hero|header|featured|image|photo/i },
  { id: "thumbnail", name: "Small picture for lists", types: ["Image"], guess: /thumb|preview|card/i },
  { id: "date", name: "Date", types: ["DateTime"], guess: /date|publish/i },
  { id: "author", name: "Author", types: [...TEXT, "Reference"], guess: /author|writer|written/i },
  { id: "category", name: "Category", types: [...TEXT, "Option", "Reference", "MultiReference"], guess: /categor|topic/i },
  { id: "searchTitle", name: "Title for Google", types: TEXT, guess: /(seo|meta|search).*title|title.*(seo|meta|tag)/i },
  { id: "searchText", name: "Description for Google", types: TEXT, guess: /(seo|meta|search).*(desc|text)/i },
] as const;
export type WebflowPart = (typeof WEBFLOW_PARTS)[number]["id"];
export type WebflowMapping = Partial<Record<WebflowPart, string>>;

const id = z.string().regex(/^[0-9a-f]{24}$/i);
const fieldSlug = z.string().regex(/^[A-Za-z0-9_-]{1,120}$/);
export const webflowMappingSchema = z.object(Object.fromEntries(WEBFLOW_PARTS.map((p) => [p.id, fieldSlug.optional()])) as Record<WebflowPart, z.ZodOptional<typeof fieldSlug>>).strict();
export const webflowSettingsSchema = z.object({ siteId: id, collectionId: id, collectionSlug: fieldSlug, collectionName: z.string().max(200), fields: webflowMappingSchema });
export type WebflowSettings = z.infer<typeof webflowSettingsSchema>;
export const webflowId = id;

/** Filled for every post by itself. */
const BUILT_IN = new Set(["name", "slug"]);
export const webflowOwnFields = (fields: WebflowField[]) => fields.filter((f) => !BUILT_IN.has(f.slug));

/** A first proposal from the names of the fields. The more exact names come first, so "Meta description" is not taken for the summary. */
export function guessWebflowMapping(all: WebflowField[]): WebflowMapping {
  const left = webflowOwnFields(all);
  const out: WebflowMapping = {};
  const take = (part: (typeof WEBFLOW_PARTS)[number], match: (f: WebflowField) => boolean) => {
    const i = left.findIndex((f) => (part.types as readonly string[]).includes(f.type) && match(f));
    if (i >= 0) out[part.id] = left.splice(i, 1)[0]!.slug;
  };
  for (const pid of ["searchTitle", "searchText", "thumbnail", "body", "summary", "cover", "date", "author", "category"] as const) {
    const part = WEBFLOW_PARTS.find((p) => p.id === pid)!;
    take(part, (f) => part.guess.test(f.name) || part.guess.test(f.slug));
  }
  const body = WEBFLOW_PARTS[0];
  if (!out.body) take(body, () => true);
  return out;
}

/** Why this choice cannot work, in words for the person choosing. Null when it can. */
export function webflowMappingProblem(all: WebflowField[], mapping: WebflowMapping): string | null {
  const used = new Set<string>();
  for (const part of WEBFLOW_PARTS) {
    const slug = mapping[part.id];
    if (!slug) continue;
    const field = webflowOwnFields(all).find((f) => f.slug === slug);
    if (!field || !(part.types as readonly string[]).includes(field.type)) return `The field chosen for “${part.name}” does not fit. Choose another one.`;
    if (used.has(slug)) return `The field “${field.name}” is chosen twice.`;
    used.add(slug);
  }
  if (!mapping.body) return "Choose the field for the text of the post. It has to be a rich text field.";
  const missing = webflowOwnFields(all).filter((f) => f.required && !used.has(f.slug));
  if (missing.length) {
    return `Webflow requires ${missing.map((f) => `“${f.name}”`).join(" and ")} for every post here. Choose what goes in, or make ${missing.length > 1 ? "them" : "it"} optional in Webflow.`;
  }
  return null;
}
