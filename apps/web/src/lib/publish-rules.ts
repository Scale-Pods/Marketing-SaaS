import type { ContentItemStatus } from "@growth-os/db";

/**
 * Why a content item cannot be published yet, or null when it can. A copy of `private.publish_block_reason` for
 * showing the reason up front; the database is the one that enforces it.
 */
export function blockedReason(status: ContentItemStatus, approvedAt: string | null, approvalRequired: boolean): string | null {
  if (status === "in_review") return "This post is waiting for review.";
  if (status === "rejected") return "This post was sent back. Change it and send it for review again.";
  if (status === "archived") return "This post is archived.";
  if (approvalRequired && !approvedAt) return "This post has not been approved yet.";
  return null;
}

/** Whether to offer "Schedule" for an item: finished content that nothing blocks. */
export function canOfferPublishing(status: ContentItemStatus, approvedAt: string | null, approvalRequired: boolean): boolean {
  return status !== "draft" && blockedReason(status, approvedAt, approvalRequired) === null;
}
