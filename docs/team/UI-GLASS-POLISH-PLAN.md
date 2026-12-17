# UI polish plan: glass finish, sidebar pin, landing and legal pages

Written 2026-12-17. Builds on `DESIGN-REPLICATION.md` (the glass design system is already in; this is the second pass).
Reference for the sidebar: the internal tool's `AppShell.tsx` (Gmail-style rail: pinned = full width and remembered,
unpinned = icon rail that opens on hover and closes when the cursor leaves).

## What is already there
Glass cards and panels, drifting four-blob background, flat sage buttons, pin toggle in the sidebar, real logo, restyled screens.
So this pass is about **finish and feel**, not a redesign.

## Steps
1. **Foundations (`globals.css`)**: film-grain layer and a soft vignette behind every page; a faint light sheen on glass cards;
   floating colour orbs for hero areas; scroll-reveal and skeleton-shimmer helpers; visible keyboard focus on buttons and nav
   items. All motion is off for people who ask for reduced motion.
2. **Sidebar**: same pin behaviour as the internal tool (PanelLeftClose / PanelLeftOpen icon, "Unpin / Pin sidebar open").
   Improvement: when unpinned, hovering opens the sidebar **over** the page instead of pushing it, so content does not jump.
   Keyboard focus opens it too. No width animation on first paint.
3. **Landing page**: real logo in the nav, hero with orbs and a glass product preview of the seven-step loop, scroll-reveal on
   sections, a connected loop strip, feature cards with a coloured top glow, footer logo.
4. **Legal pages**: wider layout with a sticky glass "On this page" list and anchored sections, "Last updated" badge, link row as
   glass chips. Text is unchanged.
5. **In-app shell**: top bar as a glass strip with a fade line, softer sidebar overlay shadow, skeleton helper for loading states.
6. **Checks**: typecheck, lint, tests; look at landing, legal, login and (locally) the dashboard in dark and light, and on a phone.

## Out of scope
Changing any screen's content or data, new features, and the login video (still waiting on the decision in `DESIGN-REPLICATION.md`).
Nibhi owns screen-level front-end work: this branch touches only shared styling, the shell, the landing page and the legal layout.
