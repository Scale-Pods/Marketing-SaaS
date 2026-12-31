import type { ContentItem, ContentItemMedia, ContentMediaHistory } from "@growth-os/db";
import type { ReviewItemState, ReviewViewer } from "@growth-os/shared";
import type { BadgeTone } from "@/components/ui/Badge";
import type { PlanPlace } from "@/lib/plan-places";

export interface ReviewCommentItem {
  id: string;
  author: string;
  kind: "comment" | "submitted" | "approved" | "sent_back" | "cancelled" | "revised" | "attached" | "reopened";
  body: string;
  createdAt: string;
}

/** A reference attached to a post: a file in our storage (opened with a short-lived link) or an https link. */
export interface ReviewAttachment {
  id: string;
  name: string;
  kind: "file" | "link";
  url: string | null;
  contentType: string | null;
  sizeBytes: number | null;
  uploadedBy: string | null;
  addedBy: string;
  createdAt: string;
}

/** What the signed-in person may do here (from the database): 1 read and comment, 2 send for review, 3 approve. */
export interface ReviewAccess {
  level: number;
  /** "Someone else has to approve my work" (the plan asks for two people and there is a second approver). */
  makerChecker: boolean;
  /** The plan requires approval before publishing. */
  approvalRequired: boolean;
  /** Two-person plan, but nobody else can approve, so this person may approve their own. */
  selfApprove: boolean;
  /** May upload pictures and video (needed to import or replace a creative). */
  canUpload: boolean;
  /** May write and schedule posts in Publishing. */
  canWrite: boolean;
  /** The names of the workspace’s approval steps, in order. Empty: one approval, and the writer may pick who. */
  stepNames: string[];
}

export interface Reviewer {
  userId: string;
  name: string;
  role: string;
}

/** Where a post waiting for approval stands, and what this person may do about it (from the database). */
export interface ReviewStep {
  step: number;
  steps: number;
  name: string;
  canApprove: boolean;
  canSendBack: boolean;
  named: boolean;
  waitingFor: string[];
}

export interface ReviewContentItem extends ContentItem {
  media: ContentItemMedia[];
  /** The files it had before they were replaced, oldest version first. */
  earlier: ContentMediaHistory[];
  /** The note from the last time it was sent back, while it is still sent back. */
  sentBackNote: string | null;
  reviewerName: string | null;
  sentByName: string | null;
  approvalStep: ReviewStep | null;
  /** Its place in the plan it was made for. */
  plan: PlanPlace | null;
}

export const STATUS_META: Record<ContentItem["status"], { label: string; tone: BadgeTone }> = {
  draft: { label: "Draft", tone: "grey" },
  ready: { label: "Ready", tone: "blue" },
  in_review: { label: "In review", tone: "orange" },
  approved: { label: "Approved", tone: "green" },
  rejected: { label: "Sent back", tone: "orange" },
  scheduled: { label: "Scheduled", tone: "blue" },
  published: { label: "Published", tone: "green" },
  archived: { label: "Archived", tone: "grey" },
};

export const itemState = (i: ContentItem & { approvalStep?: ReviewStep | null }): ReviewItemState => ({
  status: i.status,
  submittedBy: i.submitted_by,
  createdBy: i.created_by,
  editedBy: i.edited_by,
  stepCanApprove: i.approvalStep?.canApprove,
  stepCanSendBack: i.approvalStep?.canSendBack,
});

export const viewerOf = (me: string, access: ReviewAccess): ReviewViewer => ({
  userId: me,
  level: access.level,
  twoPerson: access.makerChecker,
});

/** Reviewers this person may pick for a post: on a two-person plan, never the writer or themselves. */
export const reviewerChoices = (reviewers: Reviewer[], item: ContentItem, me: string, access: ReviewAccess): Reviewer[] => {
  // with approval steps, each step decides who reviews
  if (access.stepNames.length) return [];
  return access.makerChecker ? reviewers.filter((r) => r.userId !== me && r.userId !== item.created_by && r.userId !== item.edited_by) : reviewers;
};

export const initials = (name: string): string =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join("");
