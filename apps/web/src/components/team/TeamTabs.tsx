import Link from "next/link";

const TABS = [
  { id: "people", label: "People", href: "/settings/team" },
  { id: "roles", label: "Roles", href: "/settings/team/roles" },
  { id: "teams", label: "Teams", href: "/settings/team/groups" },
  { id: "approvals", label: "Approvals", href: "/settings/team/approvals" },
] as const;

export function TeamTabs({ active }: { active: (typeof TABS)[number]["id"] }) {
  return (
    <nav aria-label="Team and access" className="flex gap-1">
      {TABS.map((t) => (
        <Link
          key={t.id}
          href={t.href}
          aria-current={t.id === active ? "page" : undefined}
          className={`min-h-[36px] rounded-lg px-3 py-2 text-xs font-semibold ${t.id === active ? "bg-primary/15 text-primary ring-1 ring-primary/40" : "text-muted-foreground hover:bg-fill-tertiary hover:text-foreground"}`}
        >
          {t.label}
        </Link>
      ))}
    </nav>
  );
}
