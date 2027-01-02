/**
 * The Create chat: who can be talked to (agents), what they can be asked to be good at (skills), and which AI writes.
 * Shared by the screen, the server and the worker. The instructions are ours: nothing here is typed by a customer.
 */
import type { CreateFormat } from "./create";

export const CREATE_AGENT_IDS = ["post", "picture", "carousel", "video"] as const;
export type CreateAgentId = (typeof CREATE_AGENT_IDS)[number];

export interface CreateAgent {
  id: CreateAgentId;
  label: string;
  about: string;
  formats: readonly CreateFormat[];
}

export const CREATE_AGENTS: readonly CreateAgent[] = [
  { id: "post", label: "Post maker", about: "Pictures and carousels. It suggests what suits your idea.", formats: ["picture", "slides"] },
  { id: "picture", label: "Picture designer", about: "One designed picture with a headline and your logo.", formats: ["picture"] },
  { id: "carousel", label: "Carousel writer", about: "A set of slides that explains something step by step.", formats: ["slides"] },
  { id: "video", label: "Video maker", about: "Moving slides, or short scenes filmed by AI.", formats: ["video", "motion"] },
];

export const createAgent = (id: unknown): CreateAgent => CREATE_AGENTS.find((a) => a.id === id) ?? CREATE_AGENTS[0]!;

/** What this person may talk to: at least one of its formats is theirs to make. */
export const agentsFor = (mine: readonly CreateFormat[]): CreateAgent[] => CREATE_AGENTS.filter((a) => a.formats.some((f) => mine.includes(f)));
export const agentFormats = (id: unknown, mine: readonly CreateFormat[]): CreateFormat[] => createAgent(id).formats.filter((f) => mine.includes(f));

export interface CreateSkill {
  id: string;
  label: string;
  /** Told to the writer. */
  instruction: string;
}

export const CREATE_SKILLS: readonly CreateSkill[] = [
  { id: "launch", label: "Launch or news", instruction: "Announce something new: what it is, why it matters to the reader, and the one thing to do next." },
  { id: "offer", label: "Offer or sale", instruction: "Lead with the offer. Give its price, dates and terms only as the customer gave them. One clear call to action." },
  { id: "howto", label: "Tip or how-to", instruction: "Teach one useful thing in a few clear steps the reader can try today." },
  { id: "story", label: "Customer story", instruction: "Tell it as before and after. Never invent a customer, a name, a quote or a result: use only what the customer gave." },
  { id: "behind", label: "Behind the scenes", instruction: "Show how the work is done and by whom, plainly and warmly, without inventing people or events." },
  { id: "event", label: "Event", instruction: "Say what, when and where only as the customer gave them, and why to come." },
];

export const createSkill = (id: unknown): CreateSkill | undefined => CREATE_SKILLS.find((s) => s.id === id);
