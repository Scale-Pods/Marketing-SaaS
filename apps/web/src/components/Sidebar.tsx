"use client";

import { useState, useEffect, useRef } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { clsx } from "clsx";
import {
  LayoutDashboard,
  Building2,
  TrendingUp,
  BellRing,
  Target,
  PenLine,
  Wand2,
  Clapperboard,
  Gauge,
  Files,
  Film,
  CheckSquare,
  CalendarDays,
  Send,
  Newspaper,
  KanbanSquare,
  FolderKanban,
  ListChecks,
  Sparkles,
  BarChart3,
  BrainCircuit,
  Settings,
  Users,
  BookOpen,
  Activity,
  Share2,
  Inbox,
  Zap,
  PanelLeftClose,
  PanelLeftOpen,
  X,
  ChevronDown,
} from "lucide-react";
import { WorkspaceSwitcher } from "./WorkspaceSwitcher";
import { BrandSwitcher } from "./BrandSwitcher";
import type { Organization, Brand, OrgRole } from "@growth-os/db";
import { canOpenScreen } from "@growth-os/shared";

interface NavItemConfig {
  key: string;
  label: string;
  href: string;
  icon: React.ComponentType<{ className?: string }>;
  badge?: number | string;
  badgeTone?: "green" | "blue" | "orange";
}

interface NavGroupConfig {
  /** A group with a heading opens and closes, and starts closed. One without is always shown. */
  header?: string;
  items: NavItemConfig[];
}

/** In the order of the journey, then the team's own tools, then settings. The manual has the same groups. */
const NAV_GROUPS: NavGroupConfig[] = [
  {
    items: [
      { key: "dashboard", label: "Dashboard", href: "/dashboard", icon: LayoutDashboard },
    ],
  },
  {
    header: "Research",
    items: [
      { key: "business", label: "Business", href: "/clients", icon: Building2 },
      { key: "intelligence", label: "Intelligence", href: "/intelligence", icon: BrainCircuit },
      { key: "trends", label: "Trends", href: "/trends", icon: TrendingUp },
      { key: "trend_alerts", label: "Trend Alerts", href: "/trend-alerts", icon: BellRing },
    ],
  },
  {
    header: "Plan & create",
    items: [
      { key: "strategy", label: "Strategy", href: "/strategy", icon: Target },
      { key: "create", label: "Create", href: "/create", icon: PenLine },
      { key: "studio", label: "AI Studio", href: "/studio", icon: Wand2 },
      { key: "carousel_studio", label: "Carousel Studio", href: "/carousel-studio", icon: Clapperboard },
      { key: "video_studio", label: "Video Studio", href: "/video-studio", icon: Film },
      // Content Factory is hidden (2026-12-25): /content redirects to Creative Review (next.config). Its code is kept.
      { key: "blog", label: "Blog", href: "/blog", icon: Newspaper },
    ],
  },
  {
    header: "Review & publish",
    items: [
      { key: "review", label: "Creative Review", href: "/review", icon: CheckSquare },
      { key: "calendar", label: "Calendar", href: "/calendar", icon: CalendarDays },
      { key: "publishing", label: "Publishing", href: "/publishing", icon: Send },
    ],
  },
  {
    header: "Results",
    items: [
      { key: "analytics", label: "Analytics", href: "/analytics", icon: BarChart3 },
      { key: "leads", label: "Leads", href: "/leads", icon: Inbox },
      { key: "automations", label: "Automations", href: "/automations", icon: Zap },
    ],
  },
  {
    header: "Team",
    items: [
      { key: "ask", label: "Ask AI", href: "/ask", icon: Sparkles },
      { key: "projects", label: "Projects", href: "/projects", icon: FolderKanban },
      { key: "board", label: "Board", href: "/board", icon: KanbanSquare },
      { key: "workload", label: "Workload", href: "/workload", icon: Gauge },
      { key: "files", label: "Files", href: "/files", icon: Files },
      { key: "task-rules", label: "Task rules", href: "/task-rules", icon: ListChecks },
    ],
  },
  {
    header: "Settings",
    items: [
      { key: "settings", label: "Settings", href: "/settings", icon: Settings },
      { key: "channels", label: "Channels", href: "/settings/channels", icon: Share2 },
      { key: "team", label: "Team & access", href: "/settings/team", icon: Users },
      { key: "platform", label: "Platform", href: "/settings/platform", icon: Activity },
      { key: "manual", label: "User Manual", href: "/manual", icon: BookOpen },
    ],
  },
];

/**
 * The highlight behind the open screen's menu item. It slides from one item to the next. Until it has measured where to
 * go, the item keeps its own highlight.
 */
function ActiveGlider({ place }: { /** Changes whenever the item may have moved. */ place: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  const [box, setBox] = useState<{ top: number; height: number } | null>(null);

  useEffect(() => {
    const nav = ref.current?.parentElement;
    const active = nav?.querySelector<HTMLElement>(".nav-item.active");
    if (!nav || !active) return setBox(null);
    setBox({ top: active.getBoundingClientRect().top - nav.getBoundingClientRect().top + nav.scrollTop, height: active.offsetHeight });
  }, [place]);

  return <span ref={ref} aria-hidden="true" className="nav-glider" data-ready={box !== null} style={box ? { translate: `0 ${box.top}px`, height: box.height } : undefined} />;
}

interface SidebarProps {
  currentOrg: Organization;
  organizations: { organization: Organization; role: OrgRole }[];
  currentBrand: Brand | null;
  brands: Brand[];
  userRole: OrgRole;
  features: { feature: string; level: string }[];
  mobileOpen: boolean;
  onMobileClose: () => void;
}

export function Sidebar({
  currentOrg,
  organizations,
  currentBrand,
  brands,
  userRole,
  features,
  mobileOpen,
  onMobileClose,
}: SidebarProps) {
  const pathname = usePathname();
  // Same behaviour as the internal ScalePods tool: pinned = the full sidebar, remembered between
  // visits; unpinned = a narrow icon rail that opens while the cursor (or keyboard focus) is on it
  // and closes again when it leaves. Unlike the internal tool, the opened rail floats over the page
  // instead of pushing it, so the content does not jump around.
  const [pinned, setPinned] = useState(true);
  const [hovered, setHovered] = useState(false);
  const [ready, setReady] = useState(false);
  const [unfolded, setUnfolded] = useState<string[]>([]);
  /** The group of the open screen, when someone closed it. It opens again on the next screen. */
  const [shut, setShut] = useState<string | null>(null);

  useEffect(() => setShut(null), [pathname]);

  useEffect(() => {
    const saved = localStorage.getItem("sp-sidebar-pinned");
    if (saved !== null) {
      setPinned(saved === "true");
    }
    setUnfolded((localStorage.getItem("sp-sidebar-open") ?? "").split("|").filter(Boolean));
    // Turn the width animation on only after the saved choice is applied, so an unpinned
    // sidebar does not visibly shrink on every page load.
    const id = requestAnimationFrame(() => setReady(true));
    return () => cancelAnimationFrame(id);
  }, []);

  const togglePin = () => {
    const next = !pinned;
    setPinned(next);
    // Unpinning while the cursor is on the sidebar should collapse it once the cursor leaves, not at once.
    setHovered(!next);
    localStorage.setItem("sp-sidebar-pinned", String(next));
  };

  const isExpanded = pinned || hovered;

  const isActive = (href: string) =>
    href === "/dashboard"
      ? pathname === "/dashboard"
      : href === "/settings"
        ? pathname.startsWith("/settings") && !/^\/settings\/(channels|team|platform)/.test(pathname)
        : pathname.startsWith(href);

  // The group of the open screen is open on arriving. The others are as they were last left on this device.
  const holdsScreen = (g: NavGroupConfig) => g.items.some((i) => isActive(i.href));
  const isOpen = (g: NavGroupConfig) => !g.header || (holdsScreen(g) ? shut !== g.header : unfolded.includes(g.header));
  const toggleGroup = (g: NavGroupConfig & { header: string }) => {
    const open = isOpen(g);
    if (holdsScreen(g)) setShut(open ? g.header : null);
    // Looking at a screen of a group is not the same as asking for it to stay open, so only a press on another is kept.
    if (!open && holdsScreen(g)) return;
    const next = open ? unfolded.filter((h) => h !== g.header) : [...unfolded, g.header];
    setUnfolded(next);
    localStorage.setItem("sp-sidebar-open", next.join("|"));
  };

  // Filter navigation items by user role and permissions
  const filteredGroups = NAV_GROUPS.map((group) => {
    // The same rule the manual uses (SCREEN_ACCESS in @growth-os/shared).
    const items = group.items.filter((item) => canOpenScreen(item.key, userRole, features));
    return { ...group, items };
  }).filter((g) => g.items.length > 0);

  // The drawer on a phone is always shown in full, whatever the desktop pin setting is.
  const renderContent = (isExpanded: boolean) => (
    <div className="flex flex-col h-full select-none">
      {/* Top Brand Header */}
      <div
        className={clsx(
          "p-5 flex items-center border-b border-border/60 shrink-0",
          isExpanded ? "justify-between" : "justify-center"
        )}
      >
        <Link href="/dashboard" aria-label="ScalePods Growth OS home" className="flex items-center overflow-hidden">
          {isExpanded ? (
            <>
              <img src="/brand/logo-white.png" alt="ScalePods" className="h-7 w-auto shrink-0 hidden dark:block" />
              <img src="/brand/logo-black.png" alt="ScalePods" className="h-7 w-auto shrink-0 dark:hidden" />
            </>
          ) : (
            <img src="/brand/icon.png" alt="ScalePods" className="h-7 w-7 object-contain shrink-0" />
          )}
        </Link>

        {isExpanded && (
          <button
            onClick={togglePin}
            title={pinned ? "Unpin sidebar" : "Pin sidebar open"}
            aria-label={pinned ? "Unpin sidebar" : "Pin sidebar open"}
            aria-pressed={pinned}
            className="hidden md:flex p-1.5 rounded-lg text-muted-foreground hover:text-foreground hover:bg-fill-tertiary transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
          >
            {pinned ? <PanelLeftClose className="w-[17px] h-[17px]" /> : <PanelLeftOpen className="w-[17px] h-[17px]" />}
          </button>
        )}

        {/* Mobile Close Button */}
        <button
          onClick={onMobileClose}
          className="md:hidden p-1.5 rounded-lg text-muted-foreground hover:text-foreground hover:bg-fill-tertiary"
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      {/* Switchers Region */}
      <div className="p-3 space-y-2 border-b border-border/60 shrink-0">
        <WorkspaceSwitcher
          currentOrg={currentOrg}
          organizations={organizations}
          collapsed={!isExpanded}
        />
        <BrandSwitcher
          currentBrand={currentBrand}
          brands={brands}
          collapsed={!isExpanded}
        />
      </div>

      {/* Scrolling Nav Groups */}
      <nav className="relative flex-1 overflow-y-auto overflow-x-hidden p-3 space-y-1.5">
        <ActiveGlider place={`${pathname}|${isExpanded}|${filteredGroups.map((g) => (isOpen(g) ? g.items.length : 0)).join()}`} />
        {filteredGroups.map((group) => (
          <div key={group.header ?? "top"}>
            {isExpanded && group.header && (
              <button
                type="button"
                aria-expanded={isOpen(group)}
                onClick={() => toggleGroup({ ...group, header: group.header! })}
                className={clsx(
                  "flex w-full items-center justify-between rounded-lg px-3 py-2 text-[11px] font-semibold uppercase tracking-wide whitespace-nowrap hover:bg-fill-tertiary hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary",
                  holdsScreen(group) ? "text-foreground" : "text-muted-foreground",
                  isOpen(group) && "mb-1",
                )}
              >
                {group.header}
                <ChevronDown aria-hidden className={clsx("h-3.5 w-3.5 transition-transform duration-200 motion-reduce:transition-none", isOpen(group) && "rotate-180")} />
              </button>
            )}
            <div className="space-y-1">
              {(isOpen(group) ? group.items : []).map((item) => {
                const Icon = item.icon;
                const active = isActive(item.href);

                return (
                  <Link
                    key={item.key}
                    href={item.href}
                    title={!isExpanded ? item.label : undefined}
                    className={clsx(
                      "nav-item group relative",
                      active && "active",
                      !isExpanded && "justify-center"
                    )}
                  >
                    <Icon className={clsx("w-[18px] h-[18px] flex-shrink-0", active && "text-ctaText")} />
                    {isExpanded && (
                      <span className="flex-1 whitespace-nowrap">{item.label}</span>
                    )}

                    {/* Badge */}
                    {item.badge && isExpanded && (
                      <span
                        className={clsx(
                          "px-1.5 py-0.2 rounded-md text-[10px] font-bold",
                          item.badgeTone === "orange"
                            ? "bg-destructive/20 text-destructive border border-destructive/30"
                            : "bg-primary/20 text-primary border border-primary/30"
                        )}
                      >
                        {item.badge}
                      </span>
                    )}
                    {item.badge && !isExpanded && (
                      <span className="absolute top-1 right-2 w-2 h-2 rounded-full bg-destructive" />
                    )}
                  </Link>
                );
              })}
            </div>
          </div>
        ))}
      </nav>
    </div>
  );

  return (
    <>
      {/* Desktop sidebar. The outer box holds the space in the layout (full width when pinned, rail width
          otherwise); the inner panel is what grows, so an unpinned sidebar opens over the page. */}
      <div
        onMouseEnter={() => !pinned && setHovered(true)}
        onMouseLeave={() => !pinned && setHovered(false)}
        onFocus={() => !pinned && setHovered(true)}
        onBlur={(e) => {
          if (!pinned && !e.currentTarget.contains(e.relatedTarget as Node | null)) setHovered(false);
        }}
        className={clsx(
          "hidden md:block shrink-0 sticky top-0 h-screen z-30",
          ready && "transition-[width] duration-200",
          pinned ? "w-64" : "w-[72px]"
        )}
      >
        <aside
          className={clsx(
            "sidebar absolute inset-y-0 left-0 overflow-hidden",
            ready && "transition-[width,box-shadow] duration-200",
            isExpanded ? "w-64" : "w-[72px]",
            !pinned && hovered && "sidebar-floating"
          )}
        >
          {renderContent(isExpanded)}
        </aside>
      </div>

      {/* Mobile Drawer (Only rendered in DOM when mobileOpen is true) */}
      {mobileOpen && (
        <>
          <div
            onClick={onMobileClose}
            className="fixed inset-0 bg-background/80 backdrop-blur-sm z-40 md:hidden animate-in fade-in duration-200"
          />
          <aside
            className="fixed top-0 bottom-0 left-0 w-72 bg-card border-r border-border z-50 md:hidden shadow-2xl animate-in slide-in-from-left duration-200"
          >
            {renderContent(true)}
          </aside>
        </>
      )}
    </>
  );
}
