import { submitForReviewAction } from "@/app/(app)/review/actions";

/** Sends every post for review. Gives the first reason when one could not be sent, or null when all were. */
export async function sendToReview(itemIds: readonly string[]): Promise<string | null> {
  let problem: string | null = null;
  for (const itemId of itemIds) {
    const res = await submitForReviewAction({ itemId });
    if (!res.ok) problem ??= res.error.message;
  }
  return problem;
}
