import type { AskActionKind, AskActionStatus, AskCard, AskLevel, AskModel, AskRates, AskSource } from "@growth-os/shared";

export interface ChatCard {
  id: string;
  kind: AskActionKind;
  show: AskCard;
  status: AskActionStatus;
  ticketNumber: number | null;
}

export interface ChatSummary {
  id: string;
  title: string;
  pinned: boolean;
  projectId: string | null;
  model: string;
  level: AskLevel;
  lastMessageAt: string;
}

export interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  status: "pending" | "done" | "failed" | "stopped";
  body: string;
  model: string | null;
  level: string | null;
  lookups: AskSource[];
  problem: string | null;
  credits: number;
  files: { name: string; contentType: string }[];
  cards: ChatCard[];
}

export type ModelChoice = AskModel & { rates: AskRates };
