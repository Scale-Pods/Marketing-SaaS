"use client";

import { useEffect, useRef, useState } from "react";
import { clsx } from "clsx";

/**
 * The moving background of the sign-in screens. Files live in public/auth-videos as <name>.mp4 and <name>.jpg (its
 * first frame). They are cached for a week, so give a changed video a new name.
 */
const CLIPS = ["horses", "city", "bird", "bridge", "glacier", "light"];
const LAST = "auth-video";

const video = (i: number) => `/auth-videos/${CLIPS[i]}.mp4`;
const still = (i: number) => `/auth-videos/${CLIPS[i]}.jpg`;

export function AuthVideos() {
  // the clip on top is the last one; the one before stays underneath while the new one fades in
  const [shown, setShown] = useState<number[]>([]);
  const [moving, setMoving] = useState(false);
  const [ready, setReady] = useState<number | null>(null);
  const failures = useRef(0);

  useEffect(() => {
    // the panel is only on large screens: a phone should not download any of this
    if (!window.matchMedia("(min-width: 1024px)").matches) return;
    // each visit starts with the clip after the one shown last time
    const stored = localStorage.getItem(LAST);
    const start = stored === null ? Math.floor(Math.random() * CLIPS.length) : (Number(stored) + 1 || 0) % CLIPS.length;
    localStorage.setItem(LAST, String(start));
    const saveData = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData;
    setMoving(!saveData && !window.matchMedia("(prefers-reduced-motion: reduce)").matches);
    setShown([start]);
  }, []);

  if (shown.length === 0) return null;
  const top = shown[shown.length - 1]!;
  const next = () => setShown([top, (top + 1) % CLIPS.length]);

  return (
    <div aria-hidden className="absolute inset-0 bg-cover bg-center" style={{ backgroundImage: `url(${still(shown[0]!)})` }}>
      {moving &&
        shown.map((i) => (
          <video
            key={CLIPS[i]}
            src={video(i)}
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
            onError={i === top ? () => ++failures.current < CLIPS.length && next() : undefined}
          />
        ))}
    </div>
  );
}
