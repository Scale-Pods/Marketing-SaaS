import type { BlogPostStatus } from "@growth-os/db";
import { Badge, type BadgeTone } from "@/components/ui/Badge";

export const BLOG_STATUS: Record<BlogPostStatus, { label: string; tone: BadgeTone }> = {
  draft: { label: "Draft", tone: "grey" },
  in_review: { label: "Waiting for approval", tone: "blue" },
  approved: { label: "Approved", tone: "green" },
  sent_back: { label: "Sent back", tone: "orange" },
};

export const BlogStatus = ({ status }: { status: BlogPostStatus }) => <Badge tone={BLOG_STATUS[status].tone}>{BLOG_STATUS[status].label}</Badge>;
