# Design replication: internal ScalePods Growth OS → Growth OS SaaS

Written 2026-12-15. Source studied: `G:\1 Scalepods Client Projects\ScalePods Growth OS` (Vite + React, the internal tool).
Target: `apps/web` in this repo (Next.js). Only the **look and layout** are copied. Data, permissions, credits and
multi-tenancy in the SaaS stay as they are.

How this was done: read the internal tool's `index.css`, `tailwind.config.ts`, `ui.tsx`, `AppShell.tsx`, `Login.tsx`,
`Dashboard.tsx`, `Trends.tsx`, `mediaUi.tsx`, `brand-kit/`, then compared each with the SaaS equivalent.
The internal tool's login page was viewed running; its signed-in screens were read from source only (they need a
real login to the internal tool's own database, which was not used).

## 1. What the internal tool's design is

**Same brand, same tokens.** Dark navy `#04070D`, sage `#B1D997` (primary), electric blue `#63A5E7`, terracotta
`#CC6B49` (warnings), Inter + Instrument Serif italic. The SaaS already uses the same colour names, so the palette
is not the gap. The gap is the *finish*: "Apple liquid glass".

Its rules, in one place:

| Area | Internal tool |
|---|---|
| Page background | Four large blurred sage/blue blobs behind everything, fixed, drifting slowly (90 s loop, off for reduced motion). Colours come from tokens, so it works in light mode too. |
| Cards | Frosted glass (`blur 40px`, saturate 180%), **no border**: a 1 px inner outline plus a layered 3-step shadow. Hover lifts 2 px with a springy ease. Radius 20. |
| Panels (nested) | Recessed fill, `blur 20px`, inner outline, radius 14. |
| Buttons | Primary = **flat** sage fill, dark-green text, radius 10, hover fades to 88%, press scales to 97%. Ghost = faint fill + outline. |
| Badges | Soft tint, **no border**, radius 7 (rounded square, not a pill), 12 px, capitalised. |
| Inputs | Radius 10, 15 px text, sage focus ring (3 px, 22%). |
| Labels | 12 px, medium, **sentence case**, secondary colour. |
| Headings | Weight 700, tight tracking. Page title is `text-2xl`; a small badge sits above it; the italic serif word is used only in hero headings. |
| Sidebar | Frosted rail, hairline right border, items radius 9, hover = faint fill (no movement), active = **solid sage** with dark text. Full logo image when open, icon-only when collapsed. Orange count badges (e.g. Creative Review). Pin/unpin button. |
| Top bar | Plain strip with a hairline: notifications, theme, name + coloured role, avatar (blue→green gradient), sign out. No breadcrumb pill. |
| Modals | Portalled to `<body>`, blurred dark overlay, glass sheet radius 28, spring entry (scale 0.94 → 1). |
| Login | Split screen. Left: looping background video under a green wash and a faint grid, logo, "The marketing OS we *run on ourselves*", a badge. Right: Google button first, divider, email + password with show/hide, small "Forgot?" link. |
| Dashboard | Four small metric tiles (icon + small label + light-weight number), then "This week" strip (7 columns, event chips) next to "Recent activity" and "Connected platforms" panels, then a grid of pipeline cards. |
| Platform badges | Solid brand-colour pill (Instagram pink, LinkedIn blue, etc.), white text, small glyph. |
| Motion | Only CSS (no framer-motion is actually used). Spring easing on cards and modals, press-scale on buttons. |

## 2. Where the SaaS differs today

| # | Area | SaaS now | Needed to match |
|---|---|---|---|
| 1 | Page background | Two very faint gradients (5% / 3%) | The four-blob field with slow drift |
| 2 | Cards / panels | 1 px solid border, single shadow, border turns green on hover | Borderless glass, inner outline, 3-step shadow, spring lift |
| 3 | Glass strength | blur 28 / 48 | blur 40 / 60 |
| 4 | Primary button | Green **gradient** with glow, radius 12, lifts on hover | Flat sage, radius 10, fade + press-scale |
| 5 | Badges | Full pill with border and shadow | Radius 7, no border, capitalised |
| 6 | Labels | UPPERCASE, 600 weight | Sentence case, 500 weight |
| 7 | Inputs | Radius 12, 14 px text | Radius 10, 15 px text |
| 8 | Page header | `text-4xl extrabold`, serif word at `text-5xl` with glow, divider line under it | `text-2xl` bold, small badge above, serif word only on hero headings, no divider |
| 9 | Metric tiles | Large mono `text-4xl extrabold`, uppercase label, boxed icon | Small tile: icon + sentence-case label, light-weight number (`text-2xl font-light`) |
| 10 | Sidebar logo | A green "S" square plus text | The real logo image (white/black by theme); icon when collapsed. Logo files are not in `apps/web/public` yet. |
| 11 | Sidebar items | Hover slides 2 px right; icon colour changes; gradient active state | Hover fill only; solid sage active; radius 9 |
| 12 | Sidebar extras | "SaaS Core Live v0.2.0" footer, switchers with borders | Remove footer; keep workspace + brand switchers (SaaS-only) in the internal tool's "profile switcher" style |
| 13 | Top bar | Breadcrumb pill + credits pill + role shield | Keep credits pill (SaaS-only); drop the pill chrome; show name with coloured role like the internal tool |
| 14 | Modal | Solid card, border, 16 px radius, no animation | Glass sheet, radius 28, spring entry, blurred overlay (**keep** the SaaS focus trap and Esc handling: the internal one lacks them) |
| 15 | Empty state | Panel with boxed icon | Card with plain icon, medium title, muted hint (same content; low priority) |
| 16 | Login | Single centred card, no brand panel, no Google button | Split screen with the video panel, headline and Google button. The video file (`login-bg.mp4`) must be copied across. |
| 17 | Platform badge | Tinted, uppercase, tiny dot | Solid brand colour, white text, glyph |
| 18 | Light mode | Accents darkened to `#37631E` / `#1D62AC`, CTA text white | Internal and brand kit use `#8FBC6A` / `#408CD6` with dark CTA text. **Decision needed** (see section 4). |
| 19 | Fonts | Loaded from Google Fonts at runtime | Self-host the woff2 files from `brand-kit/fonts` (project rule, and faster) |
| 20 | Scrollbars, selection | 6 px thin, no selection colour | 8 px macOS style, sage selection |

Things the SaaS has that the internal tool does not, and which stay: credits pill, workspace and brand switchers,
Leads/Automations/Channels/Platform nav items, focus-trapping modal, mobile drawer, permission-based nav.

## 3. Suggested order of work (small PRs, biggest visual change first)

1. **Foundations** (`globals.css`, `tailwind.config.ts`, layout): tokens, background blobs, card/panel/badge/button/input/label
   classes, scrollbar, self-hosted fonts. One PR. This alone changes every screen.
2. **Shell**: sidebar (logo, items, counts), top bar, page header, metric tile, empty state, modal.
3. **Login, signup, reset-password**: split-screen layout and Google button.
4. **Dashboard** to the internal layout.
5. **Screen by screen**, in this order: Trends, Trend Alerts, Strategy, AI Studio, Carousel, Video Studio, Review,
   Calendar, Publishing, Analytics, Settings. Each is mostly class changes once step 1 is done.

Each PR: screenshots before/after in dark and light, `pnpm lint && pnpm typecheck && pnpm test`.

## 4. Decisions for Hrishikesh

1. **Light-mode green.** Copy the internal tool exactly (`#8FBC6A`, brand-kit approved) or keep the SaaS's darker
   `#37631E`? The darker one reads better on white (text contrast), the internal one matches the brand kit.
2. **Login video.** `login-bg.mp4` is stock footage (Pixabay licence, no attribution). OK to use in the SaaS, or
   make a new one?
3. **Google sign-in** on the SaaS login: needs the Google OAuth client set up in Supabase first. Build the button now
   and hide it until that is ready?
4. **Who does it.** Nibhi owns front-end screens; step 1 touches shared files, so it should be one person at a time.

## 5. Progress

- **Step 1 (foundations): done 2026-12-15, not yet committed.** `globals.css` now has the glass cards and panels, flat sage
  button, small-radius badges, sentence-case labels, 15 px inputs, the drifting background glow, scrollbar and selection.
  Fonts are self-hosted in `apps/web/public/fonts` (Google Fonts link removed). Full-page wrappers no longer paint a solid
  `bg-background` (it hid the glow); new pages must not add it. Light mode keeps the darker accents until decision 1 is made.
  Modal, sidebar-logo and page-header classes are ready but those components are step 2.
- Items 1 to 7, 19 and 20 in section 2 are covered by step 1. The rest are steps 2 to 5.
- **Step 2 (shell): done 2026-12-15, not yet committed.** Real logo (white/black by theme, icon when collapsed) in the sidebar,
  flat nav items with no slide, switchers restyled as panels, "SaaS Core Live" footer removed, top bar without the breadcrumb pill
  (name with coloured role, round avatar), smaller page titles with no divider, small metric tiles, glass empty state, and the
  modal is now a glass sheet with a spring entry, rendered on `<body>`, keeping the SaaS focus trap and Esc. Items 8 to 15 in
  section 2 are covered. Left: login (16), platform badge (17), the dashboard layout, then screen-by-screen.
- **Platform badge and dashboard: done 2026-12-15, not yet committed.** Badges are solid brand-colour pills with white glyph text
  (Instagram gradient), matching on names like `linkedin_page`. Dashboard rows are now soft panels with calmer headings, and a
  row of quick-link cards (Business profile to Analytics) sits below, shown only for screens the person can open. Left: login
  (16, waiting on the video and Google decisions), then screen by screen.
- **Trends screen: done 2026-12-15, not yet committed.** Brand select and counts use the shared input style, source rows and
  source-status tiles are panels, the cost estimate is a soft pill, and signal cards show the reason in an italic panel with a
  full-width "Open source" button. Checked empty state and a ticked source in dark; result cards not seen (no scan data locally).
- **Trend Alerts: done 2026-12-15, not yet committed.** Watch form and rules form use the shared input style; source rows, chips,
  tabs and icon buttons use panel and ghost-button styles; error and info notes are panels. Checked empty state and the New watch
  dialog in dark; watch cards and stories not seen (no watch data locally).
- **Strategy: done 2026-12-15, not yet committed.** Form inputs use the shared style; signal pickers, section tabs, strategy item
  cards, credit pills and error notes are panels. Checked the empty page and new-strategy form in dark; generated strategy
  sections and competitor cards not seen (no data locally).
- **AI Studio: done 2026-12-15, not yet committed.** All six studio components: shared input style, panel icon boxes, look picker,
  history cards, result tiles, brief items and credit pills; no borders or gradients left. Checked the set-up step in dark; the
  brief editor, results and history not seen (nothing generated locally, to avoid credit use).
- **Carousel Studio: done 2026-12-15, not yet committed.** Same treatment as AI Studio across its five components: shared input
  style, panel icon boxes, option rows, slide cards, rendered tiles, ghost icon buttons and a glass step bar. Checked the set-up
  step in dark; slide editor, render panel and history not seen (nothing generated locally, to avoid credit use).
- **Video Studio: done 2026-12-15, not yet committed.** Shared input style, panel option and style tiles with a green ring when
  chosen, panel storyboard shots and cost note, flat on/off toggles, glass cost dialog. Checked the first step in dark; storyboard,
  player and cost dialog not seen (making one costs credits).
- **Creative Review: done 2026-12-15, not yet committed.** Filter bar uses the shared input style; review cards, the bulk-action
  bar, the preview modal's post mock-up, note boxes, attachment rows and comment inputs use the glass styles. Checked the filter
  bar and empty state in dark; cards and the preview modal not seen (no content to review locally).
- **Calendar, Publishing, Analytics and Settings: done 2026-12-15, not yet committed.** Calendar: glass controls and grid, flat
  status chips. Publishing: panel tabs and cards, ghost buttons, shared input. Analytics: shared inputs, panel rows and drawer
  tiles. Settings: hub cards with panel icon boxes, plus Channels, Billing plan picker, Notifications, Team access matrix, Audit
  log and Your data. Checked Calendar, Publishing (with data), Analytics, Settings hub, Notifications, Billing and Channels in
  dark; the post drawer, Team, Audit log and Your data pages not seen.
- **Business, Post Composer and Content Factory: done 2026-12-15, not yet committed.** Business (brand management): glass header
  and brand card, panel rows for facts, pillars and competitors, glass Add brand dialog. Composer: panel channel picker, shared
  inputs, flat buttons, preview cards. Content Factory: panel filter chips and tiles, ghost buttons, glass Make-this-week panel.
  Checked Business, Content library and the Composer in dark; the other Business tabs, dialogs and the library cards not seen.
- **Leads, Automations and Onboarding: done 2026-12-15, not yet committed.** Shared inputs, panel rows, flat on/off switches, glass
  workspace card and wizard (progress bar without glow, panel colour pickers and summary rows). Checked Leads, Automations and
  the first onboarding step in dark; later wizard steps, automation rows and lead rows not seen (no data locally).
- **Intelligence, Blog, Board and User Manual: done 2026-12-15, not yet committed.** Blog and Board share the "coming soon" card
  (glass, panel icon box and feature list); Intelligence uses the shared input and panel tabs; the manual's section cards,
  page links and badges are flat panels. Checked Blog, Intelligence and the manual in dark; Board uses the same card as Blog.
- **Public pages: done 2026-12-15, not yet committed.** Landing (nav, hero, seven-step loop, feature cards, footer), pricing, help,
  legal layout, cookie banner and the invite page: flat panels and glass cards, no hover lift, no borders or heavy shadows,
  titles at semibold. Checked landing, pricing and help in dark; legal pages and the invite page not opened. All planned and
  extra app screens are now restyled except login, sign-up and reset, which wait on the three open decisions.
- **Login, sign-up, forgot and reset password: done 2026-12-15, not yet committed.** New `components/auth/AuthLayout.tsx`: brand panel
  on the left (real logo, headline, three points; no video yet), the form on the right with the theme switch; on phones only the
  form shows with a small logo. Forms use the shared input, label and button styles; the Google button has the Google mark and
  stays hidden until NEXT_PUBLIC_GOOGLE_AUTH is true. Open decisions, now low-stakes: the login video can be added later to the
  left panel, and light mode keeps the current darker green. Checked login, sign-up and forgot password in dark, login in light
  and on a phone; reset password and the Google button not seen.
