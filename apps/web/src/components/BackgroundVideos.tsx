"use client";

import { useEffect, useRef, useState } from "react";
import { clsx } from "clsx";

interface Props {
  /** Folder under public/ holding <name>.mp4 and <name>.jpg (its first frame). Cached for a week, so give a changed video a new name. */
  dir: string;
  clips: readonly string[];
  /** Where this browser remembers which clip it saw last. */
  storageKey: string;
  /** Screens narrower than this do not download any video. */
  playFrom: number;
  /** Whether those narrower screens still get the clip's still image. */
  stillOnNarrow?: boolean;
}

/** A moving background that plays its clips one after another. */
export function BackgroundVideos({ dir, clips, storageKey, playFrom, stillOnNarrow = false }: Props) {
  // the clip on top is the last one; the one before stays underneath while the new one fades in
  const [shown, setShown] = useState<number[]>([]);
  const [moving, setMoving] = useState(false);
  const [ready, setReady] = useState<number | null>(null);
  const failures = useRef(0);

  useEffect(() => {
    const wide = window.matchMedia(`(min-width: ${playFrom}px)`).matches;
    if (!wide && !stillOnNarrow) return;
    // each visit starts with the clip after the one shown last time
    const stored = localStorage.getItem(storageKey);
    const start = stored === null ? Math.floor(Math.random() * clips.length) : (Number(stored) + 1 || 0) % clips.length;
    localStorage.setItem(storageKey, String(start));
    const saveData = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData;
    setMoving(wide && !saveData && !window.matchMedia("(prefers-reduced-motion: reduce)").matches);
    setShown([start]);
  }, [clips, storageKey, playFrom, stillOnNarrow]);

  if (shown.length === 0) return null;
  const top = shown[shown.length - 1]!;
  const next = () => setShown([top, (top + 1) % clips.length]);
  const file = (i: number, type: "mp4" | "jpg") => `${dir}/${clips[i]}.${type}`;

  return (
    <div aria-hidden className="absolute inset-0 bg-cover bg-center" style={{ backgroundImage: `url(${file(shown[0]!, "jpg")})` }}>
      {moving &&
        shown.map((i) => (
          <video
            key={clips[i]}
            src={file(i, "mp4")}
            autoPlay
            muted
            playsInline
            preload="auto"
            className={clsx("absolute inset-0 h-full w-full object-cover transition-opacity duration-1000", i === top && ready !== i ? "opacity-0" : "opacity-100")}
            onLoadedData={() => {
              failures.current = 0;
              setReady(i);
            }}
            onEnded={i === top ? next : undefined}
            // a clip that cannot be loaded is passed over, unless none of them can
            onError={i === top ? () => ++failures.current < clips.length && next() : undefined}
          />
        ))}
    </div>
  );
}
