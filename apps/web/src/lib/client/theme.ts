"use client";

import { useEffect, useState } from "react";

export type Theme = "dark" | "light";

const read = (): Theme => (document.documentElement.getAttribute("data-theme") === "light" ? "light" : "dark");

/** The current theme, kept in step between every control that shows it (top bar and Settings). */
export function useTheme(): [Theme, (next: Theme) => void] {
  const [theme, setTheme] = useState<Theme>("dark");

  useEffect(() => {
    setTheme(read());
    const watcher = new MutationObserver(() => setTheme(read()));
    watcher.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    return () => watcher.disconnect();
  }, []);

  return [
    theme,
    (next) => {
      document.documentElement.setAttribute("data-theme", next);
      document.cookie = `sp-theme=${next}; path=/; max-age=31536000; SameSite=Lax`;
    },
  ];
}
