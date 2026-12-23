import { PlatformBadge } from "@/components/ui/PlatformBadge";
import type { MediaKindKey } from "@growth-os/shared";
import type { SocialAccount } from "@growth-os/db";

export interface PreviewFile {
  kind: MediaKindKey;
  url: string | null;
}

function FileView({ file, index, className }: { file: PreviewFile; index: number; className: string }) {
  if (file.kind === "image" && file.url) return <img src={file.url} alt={`Attached file ${index + 1}`} className={className} />;
  if (file.kind === "video" && file.url) return <video src={file.url} controls className={className} />;
  return <p className="p-6 text-center text-xs text-muted-foreground">{file.kind === "pdf" ? "PDF document" : "Preview unavailable"}</p>;
}

/** Roughly how one channel will show the post: what text goes with it, every file in order, and the Story shape. */
export function PostPreview({ account, brandName, caption, media, story }: { account: SocialAccount; brandName: string; caption: string; media: PreviewFile[]; story: boolean }) {
  const isStory = story && account.platform === "instagram";
  const isYouTube = account.platform === "youtube";
  const [title = "", ...rest] = caption.split("\n");
  const empty = <span className="italic text-muted-foreground/60">Your text appears here.</span>;

  return (
    <div className="card space-y-3 p-5">
      <div className="flex items-center gap-2.5 pb-2.5">
        <span className="flex h-8 w-8 items-center justify-center rounded-full bg-primary/15 text-xs font-semibold text-primary">{brandName.slice(0, 2).toUpperCase()}</span>
        <span className="text-xs font-semibold text-foreground">{account.display_name}</span>
        <PlatformBadge platform={account.platform} size="sm" />
        {isStory && <span className="ml-auto rounded-full bg-primary/15 px-2.5 py-1 text-[11px] font-semibold text-primary">Story</span>}
      </div>

      {isStory ? (
        <div className="panel mx-auto flex aspect-[9/16] w-48 items-center justify-center overflow-hidden !p-0">
          {media[0] ? <FileView file={media[0]} index={0} className="h-full w-full object-contain" /> : <p className="p-4 text-center text-xs text-muted-foreground">Add one picture or video.</p>}
        </div>
      ) : (
        <>
          {isYouTube ? (
            <div className="space-y-1.5">
              <p className="text-sm font-semibold leading-snug text-foreground">{title.trim() || empty}</p>
              {rest.join("\n").trim() && <p className="whitespace-pre-wrap text-xs leading-relaxed text-muted-foreground">{rest.join("\n").trim()}</p>}
            </div>
          ) : (
            <p className="whitespace-pre-wrap text-xs leading-relaxed text-foreground">{caption || empty}</p>
          )}
          {media.length === 1 && (
            <div className="panel overflow-hidden">
              <FileView file={media[0]!} index={0} className="max-h-80 w-full object-cover" />
            </div>
          )}
          {media.length > 1 && (
            <ul className="grid grid-cols-3 gap-1.5">
              {media.map((file, i) => (
                <li key={`${file.url}-${i}`} className="panel relative flex aspect-square items-center justify-center overflow-hidden !p-0">
                  <FileView file={file} index={i} className="h-full w-full object-cover" />
                  <span className="absolute left-1.5 top-1.5 rounded-full bg-background/85 px-2 py-0.5 text-[10px] font-semibold text-foreground">{i + 1}</span>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </div>
  );
}
