import type { ReactNode } from "react";
import { FileText, Play } from "lucide-react";
import { PlatformBadge } from "@/components/ui/PlatformBadge";
import type { PostFile } from "./types";

interface PostTileProps {
  platform: string | null;
  file: PostFile | undefined;
  /** Shown when there is no picture. */
  text: string;
  /** What a screen reader says for the tile. */
  label: string;
  topRight?: ReactNode;
  bottomLeft?: ReactNode;
  bottomRight?: ReactNode;
  onOpen: () => void;
}

/** A square thumbnail of one post: the picture first, the platform and where it stands in the corners. */
export function PostTile({ platform, file, text, label, topRight, bottomLeft, bottomRight, onOpen }: PostTileProps) {
  const picture = file && (file.thumb ?? (file.kind === "image" ? file.url : null));
  return (
    <button type="button" onClick={onOpen} aria-label={label} className="group relative aspect-square w-full overflow-hidden rounded-lg bg-[var(--fill-tertiary)] text-left">
      {picture ? (
        <img src={picture} alt="" className="h-full w-full object-cover transition-transform duration-200 group-hover:scale-105" />
      ) : file?.kind === "video" && file.url ? (
        <video src={file.url} muted playsInline preload="metadata" className="h-full w-full object-cover" />
      ) : file?.kind === "pdf" ? (
        <span className="flex h-full w-full flex-col items-center justify-center gap-1 text-[10px] font-semibold text-muted-foreground">
          <FileText className="h-5 w-5" />
          PDF document
        </span>
      ) : (
        <span className="mx-2 mt-8 line-clamp-2 text-center text-[11px] text-muted-foreground sm:line-clamp-4">{text}</span>
      )}
      {file?.kind === "video" && (
        <span className="pointer-events-none absolute inset-0 flex items-center justify-center">
          <span className="flex h-8 w-8 items-center justify-center rounded-full bg-black/55 text-white">
            <Play className="h-3.5 w-3.5" fill="currentColor" />
          </span>
        </span>
      )}
      <span className="absolute left-1.5 top-1.5">
        <PlatformBadge platform={platform} iconOnly />
      </span>
      {topRight && <span className="absolute right-1.5 top-1.5">{topRight}</span>}
      {bottomLeft && <span className="absolute bottom-1.5 left-1.5">{bottomLeft}</span>}
      {bottomRight && <span className="absolute bottom-1.5 right-1.5 rounded bg-black/60 px-1.5 py-0.5 text-[10px] font-medium text-white">{bottomRight}</span>}
      <span className="absolute inset-0 flex items-center justify-center bg-black/50 text-xs font-semibold text-white opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100">
        View post
      </span>
    </button>
  );
}
