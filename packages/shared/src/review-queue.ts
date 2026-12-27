/**
 * What Creative Review offers on a post. These mirror the database rules (decide_one, submit_for_review,
 * replace_content_media) so buttons that would be refused are not shown. The database is what enforces them.
 */
export interface ReviewItemState {
  status: string;
  submittedBy: string | null;
  createdBy: string | null;
  editedBy: string | null;
  /** Set only where the workspace uses approval steps: what the database says this person may do at this step. */
  stepCanApprove?: boolean;
  stepCanSendBack?: boolean;
}

export interface ReviewViewer {
  userId: string;
  /** 0 none, 1 read and comment, 2 edit, 3 approve. */
  level: number;
  /** Someone other than the writer has to approve (the plan asks for two people and there is a second approver). */
  twoPerson: boolean;
}

const EDITABLE = ["draft", "ready", "rejected"];

/** Why this person cannot approve the post right now, or null if they can. */
export function approveBlocker(item: ReviewItemState, viewer: ReviewViewer): "level" | "status" | "own" | "step" | null {
  if (viewer.level < 3) return "level";
  if (item.status !== "ready" && item.status !== "in_review") return "status";
  const wroteIt = item.createdBy === viewer.userId || item.editedBy === viewer.userId;
  const sentIt = item.status === "in_review" && item.submittedBy === viewer.userId;
  if (viewer.twoPerson && (wroteIt || sentIt)) return "own";
  return item.stepCanApprove === false ? "step" : null;
}

export function reviewActions(item: ReviewItemState, viewer: ReviewViewer) {
  const editable = EDITABLE.includes(item.status);
  const canEdit = viewer.level >= 2;
  return {
    approve: approveBlocker(item, viewer) === null,
    sendBack: viewer.level >= 3 && (item.status === "ready" || item.status === "in_review") && item.stepCanSendBack !== false,
    send: canEdit && editable,
    revise: canEdit && editable,
    replace: canEdit && item.status !== "published" && item.status !== "archived",
    withdraw: item.status === "in_review" && (item.submittedBy === viewer.userId || viewer.level >= 3),
  };
}

export type ReviewTab = "all" | "waiting" | "sent_back" | "approved";

export function inReviewTab(status: string, tab: ReviewTab): boolean {
  if (status === "archived") return false;
  if (tab === "waiting") return status === "draft" || status === "ready" || status === "in_review";
  if (tab === "sent_back") return status === "rejected";
  if (tab === "approved") return status === "approved" || status === "scheduled" || status === "published";
  return true;
}

/** One post carries up to 10 pictures, or one video, or one PDF. Returns what is wrong with a pick, or null. */
export function mediaPickProblem(contentTypes: string[]): string | null {
  if (contentTypes.length === 0) return "Choose a file first.";
  const image = (t: string) => t === "image/png" || t === "image/jpeg" || t === "image/webp";
  const single = (t: string) => t === "video/mp4" || t === "video/quicktime" || t === "application/pdf";
  if (contentTypes.some((t) => !image(t) && !single(t))) return "Use PNG, JPG, WebP, MP4, MOV or PDF files.";
  if (contentTypes.length > 1 && contentTypes.some(single)) return "A video or PDF goes on its own, one file at a time.";
  if (contentTypes.length > 10) return "Choose at most 10 pictures.";
  return null;
}
