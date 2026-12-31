"use client";

import { useEffect, useState } from "react";
import { format } from "date-fns";

/**
 * A moment in the reader's own time zone. The server does not know that zone, so the text is written once the page is
 * open; writing it on both sides would not match.
 */
export function LocalTime({ at, as = "MMM d, h:mm a" }: { at: string; as?: string }) {
  const [text, setText] = useState("");
  useEffect(() => setText(format(new Date(at), as)), [at, as]);
  return <time dateTime={at}>{text || "\u00a0"}</time>;
}
