/** The choices in the download window. Kept apart from the kits themselves, so the browser only gets this list. */
export const BLOG_KITS = [
  { id: "html", name: "Any website", hint: "A finished page, plus the same post to paste into any website builder" },
  { id: "php", name: "PHP", hint: "A blog folder that works on ordinary web hosting" },
  { id: "python", name: "Python", hint: "For Flask and Django" },
  { id: "node", name: "Node.js", hint: "For Express" },
  { id: "react", name: "React / Next.js", hint: "Next.js pages, and a component for any React app" },
] as const;
export type BlogKit = (typeof BLOG_KITS)[number]["id"];
