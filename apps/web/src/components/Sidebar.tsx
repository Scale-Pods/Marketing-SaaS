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
  header: string;
  items: NavItemConfig[];
}

const NAV_GROUPS: NavGroupConfig[] = [
  {
    header: "Overview",
    items: [
      { key: "dashboard", label: "Dashboard", href: "/dashboard", icon: LayoutDashboard },
    ],
  },
  {
    header: "Marketing Strategy",
    items: [
      { key: "business", label: "Business", href: "/clients", icon: Building2 },
      { key: "intelligence", label: "Intelligence", href: "/intelligence", icon: BrainCircuit },
      { key: "trends", label: "Trends", href: "/trends", icon: TrendingUp },
      { key: "trend_alerts", label: "Trend Alerts", href: "/trend-alerts", icon: BellRing },
      { key: "strategy", label: "Strategy", href: "/strategy", icon: Target },
    ],
  },
  {
    header: "Content Generation",
    items: [
      { key: "studio", label: "AI Studio", href: "/studio", icon: Wand2 },
      { key: "carousel_studio", label: "Carousel Studio", href: "/carousel-studio", icon: Clapperboard },
      { key: "video_studio", label: "Video Studio", href: "/video-studio", icon: Film },
      // Content Factory is hidden (2026-12-25): /content redirects to Creative Review (next.config). Its code is kept.
      { key: "review", label: "Creative Review", href: "/review", icon: CheckSquare },
    ],
  },
  {
    header: "Publishing Engine",
    items: [
      { key: "calendar", label: "Calendar", href: "/calendar", icon: CalendarDays },
      { key: "publishing", label: "Publishing", href: "/publishing", icon: Send },
      { key: "blog", label: "Blog", href: "/blog", icon: Newspaper },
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
    header: "Insight",
    items: [
      { key: "analytics", label: "Analytics", href: "/analytics", icon: BarChart3 },
      { key: "leads", label: "Leads", href: "/leads", icon: Inbox },
      { key: "automations", label: "Automations", href: "/automations", icon: Zap },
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

  useEffect(() => {
    const saved = localStorage.getItem("sp-sidebar-pinned");
    if (saved !== null) {
      setPinned(saved === "true");
    }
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
      <nav className="relative flex-1 overflow-y-auto overflow-x-hidden p-3 space-y-4">
        <ActiveGlider place={`${pathname}|${isExpanded}|${filteredGroups.map((g) => g.items.length).join()}`} />
        {filteredGroups.map((group) => (
          <div key={group.header}>
            {isExpanded && (
              <div className="px-3 mb-1.5 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground whitespace-nowrap">
                {group.header}
              </div>
            )}
            <div className="space-y-1">
              {group.items.map((item) => {
                const Icon = item.icon;
                const active =
                  item.href === "/dashboard"
                    ? pathname === "/dashboard"
                    : item.href === "/settings"
                      ? pathname.startsWith("/settings") && !/^\/settings\/(channels|team|platform)/.test(pathname)
                      : pathname.startsWith(item.href);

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
