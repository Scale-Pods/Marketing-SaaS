"use client";

import { format } from "date-fns";
import { Modal } from "@/components/ui/Modal";
import { Badge } from "@/components/ui/Badge";

export interface TopPostMetric {
  id: string;
  title: string;
  platform: string;
  publishedAt: string;
  engagement: number;
  likes: number;
  comments: number;
  views: number;
}

interface PostDrilldownDrawerProps {
  post: TopPostMetric | null;
  onClose: () => void;
}

export function PostDrilldownDrawer({
  post,
  onClose,
}: PostDrilldownDrawerProps) {
  if (!post) return null;

  return (
    <Modal
      open={Boolean(post)}
      onClose={onClose}
      title="Post performance"
      size="md"
    >
      <div className="space-y-4">
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone="blue" className="capitalize">
              {post.platform}
            </Badge>
            <span className="text-xs text-muted-foreground">
              Published {format(new Date(post.publishedAt), "MMM d, yyyy")}
            </span>
          </div>
          <p className="text-sm font-semibold text-foreground">{post.title}</p>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div className="rounded-xl border border-glass-border bg-panel/60 p-3">
            <p className="text-[11px] text-muted-foreground">Total engagement</p>
            <p className="mt-1 font-mono text-lg font-bold text-foreground">
              {post.engagement.toLocaleString()}
            </p>
          </div>
          <div className="rounded-xl border border-glass-border bg-panel/60 p-3">
            <p className="text-[11px] text-muted-foreground">Likes</p>
            <p className="mt-1 font-mono text-lg font-bold text-foreground">
              {post.likes.toLocaleString()}
            </p>
          </div>
          <div className="rounded-xl border border-glass-border bg-panel/60 p-3">
            <p className="text-[11px] text-muted-foreground">Comments</p>
            <p className="mt-1 font-mono text-lg font-bold text-foreground">
              {post.comments.toLocaleString()}
            </p>
          </div>
          <div className="rounded-xl border border-glass-border bg-panel/60 p-3">
            <p className="text-[11px] text-muted-foreground">Views / reach</p>
            <p className="mt-1 font-mono text-lg font-bold text-foreground">
              {post.views.toLocaleString()}
            </p>
          </div>
        </div>
      </div>
    </Modal>
  );
}
