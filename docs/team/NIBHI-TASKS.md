# Nibhi's task list: UI building with Antigravity

You are building the **screens** of Growth OS SaaS. Hrishikesh and Claude Code build the **engine** (database, server code, AI, background worker). The two meet at a clear line, so you can work in parallel without breaking each other's work.

If you are new to the project, read **Part 1 and 2 only** (10 minutes), then do **Task T0**. Then pick tasks in order.

---

## Part 1. Who does what

| Person | Owns | Never touches |
|---|---|---|
| **Hrishikesh** | All keys and accounts (OpenAI, Gemini, Cloudflare, Railway, Supabase). Decisions. Merging to `main`. | |
| **Claude Code** | `packages/db` (database), `packages/ai`, `packages/shared`, `apps/worker`, `apps/web/src/app/api/**`, `apps/web/src/lib/api/**`, every `actions.ts` file, middleware | UI polish |
| **Nibhi (you)** | `apps/web/src/components/**` and new pages (`page.tsx`) and their styling | The folders in the previous row |

**The golden rule:** you build how it *looks and feels*. When a button needs to *do* something real (save, publish, connect), you leave a clearly marked stub and Claude wires it up:

```tsx
// TODO(claude): wire to server action
onSchedule={() => notify("Not connected yet", "error")}
```

You never need a password or API key. You work against a **local database with fake sample data** (Task T0 sets this up).

## Part 2. Rules (the short version)

These come from `CLAUDE.md` in the repo root. Antigravity must follow them:

1. **No secrets in code, chat, screenshots or commits.** Never open or paste any `.env` file's contents.
2. **No `console.log`.** The checks fail on it.
3. **Never call OpenAI, Gemini or any social platform from the browser.** UI components only show data and call the stubs.
4. **Never put a workspace id (`org_id`) in a request.** The server knows the workspace from the login.
5. **Every list needs an empty state** (use `EmptyState`), and every page needs loading and error states.
6. **Reuse what exists** in `apps/web/src/components/ui/` (`Modal`, `ConfirmDialog`, `Toast`, `DataTable`, `StatusBadge`, `PageHeader`, `MetricTile`, `EmptyState`, `Card`, `Badge`, `PlatformBadge`). Do not create a second version of any of them.
7. **Dark and light themes both must look right.** Use the colour tokens (`bg-background`, `text-foreground`, `border-border`, `text-primary` ...), never hard-coded colours.
8. **Works at 360 px, 768 px and 1440 px.** No sideways scrolling on a phone.
9. **Keyboard friendly:** visible focus ring, buttons are real `<button>`, images have `alt`.
10. Names: files are `kebab-case` or the existing `PascalCase.tsx` for components, variables `camelCase`.

## Part 3. How to work (every task)

```powershell
git checkout main
git pull
git checkout -b nibhi/<task-name>        # e.g. nibhi/calendar-screen
# ... build with Antigravity ...
pnpm lint
pnpm typecheck
pnpm test
git add -A
git commit -m "feat(ui): calendar screen"
git push -u origin nibhi/<task-name>
```

Then open a **Pull Request** into `main` on GitHub and tell Hrishikesh. Do not push straight to `main`. Keep each PR small: one task = one PR.

A PR description needs 4 lines: **What** you built, **Why**, **How you checked it** (a screenshot at phone and desktop size), **What could break**.

If `pnpm lint` or `typecheck` fails, fix it before pushing. Warnings are fine, errors are not.

### Start every Antigravity session with this

> Read `CLAUDE.md` and `docs/team/NIBHI-TASKS.md` first. I am working on task **<ID>** from that file. Only create or edit files in the places that task allows. Follow the rules in Part 2. Use the existing components in `apps/web/src/components/ui`. Before you finish, run `pnpm lint && pnpm typecheck` and fix every error.

---

## Task T0. Set up your computer (do this first, about 45 minutes)

You need: **Git**, **Node 22+**, **pnpm** (`npm install -g pnpm`), **Docker Desktop** (must be running).

```powershell
git clone https://github.com/Scale-Pods/growth-os-saas.git
cd growth-os-saas
pnpm install
```

**1. Start the local database** (first time downloads a few GB):

```powershell
cd packages/db/supabase
copy .env.example .env
cd ..
pnpm db:start
```

When it finishes it prints several values. You need `ANON_KEY` and `SERVICE_ROLE_KEY`. To print them again later: `pnpm exec supabase status -o env --workdir .`

**2. Create your web settings file** `apps/web/.env.development.local` (it is ignored by git, so it never gets committed). Paste the two keys in where shown:

```
NEXT_PUBLIC_APP_URL=http://localhost:3000
NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:54321
NEXT_PUBLIC_SUPABASE_ANON_KEY=<ANON_KEY>
SUPABASE_SERVICE_ROLE_KEY=<SERVICE_ROLE_KEY>
NEXT_PUBLIC_TURNSTILE_SITE_KEY=1x00000000000000000000AA
DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:54322/postgres
```

**3. Load the sample data** (one login, one brand, two fake channels, six posts in every status):

```powershell
cd packages/db
pnpm seed:dev
```

**4. Run the app:**

```powershell
cd ../..
pnpm --filter @growth-os/web dev
```

Open http://localhost:3000/login and sign in with **dev@scalepods-test.dev** / **DevPass-12345**. This test account needs no two-factor step. If the sign-in button complains about a "verification check", wait a few seconds and press it again.

**Done when:** you can see the dashboard with the sidebar. You can re-run `pnpm seed:dev` any time to reset the sample data.

> Sample data is **local only**. The seed script refuses to run against anything but your own computer.

---

## The tasks

Difficulty: 🟢 easy · 🟡 medium · 🔴 harder. Do them in order. Each says exactly which files you may touch.

### T1 🟢 Placeholder pages for every sidebar link
**Why:** 16 sidebar links lead to a "Page not found" today.
**Do:** Create one page for each missing route: `/trends`, `/trend-alerts`, `/strategy`, `/studio`, `/carousel-studio`, `/video-studio`, `/content`, `/review`, `/calendar`, `/publishing`, `/blog`, `/board`, `/analytics`, `/intelligence`, `/settings`, `/manual`. Make one shared `ComingSoon` component (title, one-sentence description, icon, link back to the dashboard) and use it everywhere. Copy the page structure of `apps/web/src/app/settings/team/page.tsx` (it loads the shell with `getAppContext` and wraps the page in `AppShell`).
**You may touch:** new `apps/web/src/app/<route>/page.tsx` files, new `apps/web/src/components/ComingSoon.tsx`.
**Done when:** every sidebar link opens a page that matches the app's look, in both themes.

> Prompt: *"Task T1. Using the structure of `apps/web/src/app/settings/team/page.tsx`, create a page for each missing sidebar route listed in the task, all using one new shared `ComingSoon` component with an icon, title and a one-line description per area. Match the existing design."*

### T2 🟢 Landing page (`/`)
**Why:** The home page still says "P01 Tenancy & Authentication Initialized".
**Do:** A real product landing page: hero, the 7-step loop (research, plan, create, review, publish, measure, learn) as an illustrated row, three feature cards, "Sign in" and "Create workspace" buttons. No fake customer logos or fake statistics.
**You may touch:** `apps/web/src/app/page.tsx`, new files in `apps/web/src/components/landing/`.
**Done when:** it looks good on phone and desktop in both themes.

### T3 🟢 User Manual (`/manual`)
**Do:** A readable help page: what each section of the sidebar is for, how a post goes from idea to published, and a short glossary (brand, workspace, credits, channel). Plain language, short paragraphs, collapsible sections. Do not hide it from anyone (everyone can open it).
**You may touch:** `apps/web/src/app/manual/page.tsx` (replace the T1 placeholder), `apps/web/src/components/manual/`.

### T4 🟢 Notification bell dropdown
**Do:** Build `NotificationBell` (client component, props only): bell icon with a red dot when `unreadCount > 0`, a dropdown listing notifications (icon, title, one line, relative time using `date-fns`), "Mark all read" button, and a nice empty state "You're all caught up". Props: `notifications: { id, title, body, createdAt, readAt, href? }[]`, `onMarkAllRead: () => void`. Replace the static bell in `TopBar.tsx` with it, passing an empty list and a stub for now.
**You may touch:** new `apps/web/src/components/NotificationBell.tsx`, and **only the bell part** of `TopBar.tsx`.
**Done when:** it opens and closes with click, Esc and clicking outside; works with the keyboard.

### T5 🟢 Sign-in, sign-up and password reset screens (look only)
**Do:** Polish `login`, `signup` pages, and add the screens `forgot-password` and `reset-password` (email field, success message, new password + confirm with a strength hint). Keep the Turnstile widget and the Google button exactly where they are.
**You may touch:** page and component files under `apps/web/src/app/login`, `signup`, new `forgot-password`, `reset-password`, and `apps/web/src/components`. **Do not edit** `apps/web/src/app/auth/actions.ts`. For the reset forms, leave `// TODO(claude): server action` stubs.

### T6 🟡 Dashboard: remove the fake numbers
**Why:** The dashboard shows made-up numbers (12 ready, 28 published, 14.8k engagement). A customer must never see invented data.
**Do:** Split the dashboard into small components (`MetricTile` row, "This week" strip, "Recent activity", "Connected platforms"). Feed them real data from the database through the user's session: counts of `scheduled_posts` by status, the next 7 days of scheduled posts, the latest 5 posts, and the `social_accounts` list. Anything with no data shows an `EmptyState` with a helpful next step ("Connect your first channel"). No engagement number until analytics exist: show "Available after you publish".
**You may touch:** `apps/web/src/app/dashboard/page.tsx` and new components in `apps/web/src/components/dashboard/`. Read data the way `settings/team/page.tsx` does (server component, `ctx.supabase`).
**Done when:** with the sample data you see 2 scheduled, 2 published, 1 failed, 1 draft; on a brand new workspace everything shows an empty state.

### T7 🟡 Calendar screen (`/calendar`)
**Do:** A month grid. Each day shows post chips (platform icon, short caption, time) coloured by status (green published, blue scheduled, orange failed, grey draft) using `StatusBadge` colours. Month navigation with `?month=2026-12` in the address. Clicking a chip opens a `Modal` with the full caption, status, channel and (if failed) the error message. A "New post" button on each day is **disabled** with the hover text "Coming soon" for now. Load posts from `scheduled_posts` for the visible month. Show times in the browser's time zone and print the zone name somewhere visible.
**You may touch:** `apps/web/src/app/calendar/page.tsx`, new `apps/web/src/components/calendar/*`.
**Types:** import `ScheduledPost`, `SocialAccount` from `@growth-os/db`.
**Done when:** the six sample posts appear on the right days, the empty month shows an empty state, and it is usable on a phone (switch to a list view under 640 px).

### T8 🟡 Publishing screen (`/publishing`)
**Do:** Filter tabs **All / Published / Scheduled / Failed / Drafts** with live counts. A grid of post tiles (image placeholder, caption, channel badge, status badge, time). Clicking a tile opens a preview `Modal` with the caption and a link to the live post when `post_url` exists. For failed posts show the reason and a **Retry** button (stub). Scheduled posts get **Reschedule** and **Cancel** buttons (stubs). Everything is read from `scheduled_posts` and `publish_attempts`.
**You may touch:** `apps/web/src/app/publishing/page.tsx`, new `apps/web/src/components/publishing/*`.
**Done when:** each filter shows the right sample posts, and every state has an empty state.

### T9 🟡 Channels settings (`/settings/channels`)
**Do:** A page listing connected channels grouped by brand: avatar, name, platform badge (`PlatformBadge`), status (green Active, orange **Needs reconnect**, grey Disconnected) and "last checked". Under it, a grid of "Connect Instagram / Facebook / LinkedIn / YouTube / X" buttons: all disabled with "Coming soon" for now. A **Reconnect** button on `needs_reconnect` rows and a **Disconnect** button (confirm with `ConfirmDialog`), both stubs. Add a sidebar link under Settings.
**The Connect buttons are wired by Claude (ready now):** `POST /api/social/connect` returns a link; the provider sends the user back and the server redirects to `/settings/channels?connected=1` or `/settings/channels?error=<reason>`. Your page must read those and show a friendly message at the top: `connected` (success toast "Channel connected"), `expired` ("That connection link expired. Please try again."), `invalid_state` ("That connection link was not valid."), `forbidden` ("Only owners and admins can connect channels."), `mfa` ("Finish two-factor sign-in first."), `plan_limit` ("Your plan's channel limit is reached."), `connect_failed` and `server` ("Something went wrong. Please try again.").
**You may touch:** `apps/web/src/app/settings/channels/page.tsx`, new `apps/web/src/components/channels/*`, and one line in `Sidebar.tsx`.

### T10 🔴 Post composer (`/publishing/new`)
**Do:** A two-column screen. **Left:** pick one or more channels (from `social_accounts`), write the caption with a **live character counter per platform** (Instagram 2,200 · LinkedIn 3,000 · Facebook 63,206 · X 280 · YouTube title 100), add hashtags, add media (stub uploader area), choose **Save draft** or **Schedule**. The scheduler date and time picker must **disable past dates, require at least 5 minutes from now, and show the time zone**. **Right:** a live preview card per selected platform with the right shape (Instagram square, LinkedIn wide, Facebook wide). Over-limit captions turn the counter red and block Schedule. All save actions are stubs that show a toast "Not connected yet".
**Do not copy the limits.** Import them: `import { PLATFORM_LIMITS, validatePostContent } from "@growth-os/shared"`. `PLATFORM_LIMITS.instagram.captionMax` gives the character limit, and `validatePostContent(platform, caption, mediaKinds)` returns `{ ok: true }` or `{ ok: false, message }`. Show that `message` to the user as is.
**You may touch:** `apps/web/src/app/publishing/new/page.tsx`, new `apps/web/src/components/composer/*`. Keep the composer a client component driven by props so Claude can wire the real save later.
**Done when:** every rule above works with the keyboard, in both themes, at 360 px.

### T11 🟡 Light theme and contrast pass
**Do:** Switch to the light theme and walk every page. Fix low contrast text, invisible borders and hard-coded colours (WCAG AA). Check that the focus ring is visible everywhere.
**You may touch:** `apps/web/src/app/globals.css` (colour tokens only) and component classes.

### T12 🟡 Accessibility and phone audit
**Do:** On every page at 360 / 768 / 1440 px: no sideways scrolling, tap targets at least 40 px, labels on all inputs, `alt` on images, headings in order. Run the browser's Lighthouse accessibility check on the dashboard; the target is **95 or more**. Write what you changed in the PR.

### T13 🟢 Docs
**Do:** Turn Task T0 into a short `docs/team/SETUP.md` after you have done it yourself (fix any step that did not work for you). Link it from `README.md`.

---

## Batch 2: the research screens and billing design (T14 to T19)

Claude has built the database, AI jobs and server actions for all of these (phase P06). Your job is the screens. Same rules as before: your own branch and a PR, only the folders each task lists, no hard-coded numbers, every list has an empty state, every spend shows its estimate first. Do them in order. Everything the screens call is listed in **Part 4c** near the end of this file.

### T14 🟡 Trend Alerts (`/trend-alerts`)
**Why:** this is the most complete backend we have, and the most visible screen for customers.
**Do:** Replace the placeholder with:
- **Watches list:** name, status badge (active, paused, budget paused), keywords, how often it checks, credits spent this month versus the monthly budget (a progress bar), last checked time, and a **Check now** button that shows `JobProgress` while it runs.
- **New watch** (a modal or its own section): name, description, keywords (up to 10), words to exclude, sources (Google News and RSS work today; show Reddit, Web and YouTube as "Needs a data provider, coming soon" and disabled), RSS feed addresses, region (two letters), look-back hours, relevance threshold, how often to check, **monthly budget in credits (required)**. Below the form show the live estimate from `estimateWatchAction` ("about N credits a month, at most M. It stops at your budget."). A pause and resume switch, and delete with a confirm dialog.
- **Rules** per watch: in the app, Slack, or webhook. Slack and webhook need a public https address; show the server's message if it refuses. Choose the minimum relevance, the minimum importance, and instant, daily or weekly digest. Do not offer email (it is not available yet).
- **Stories feed:** the newest stories for the selected watch, with title, summary, importance badge, sentiment, how many sources, and the links.
**You may touch:** `apps/web/src/app/trend-alerts/page.tsx` and new `apps/web/src/components/trend-alerts/*`. Do not edit `actions.ts`.
**Done when:** you can create a watch, see the estimate change as you change frequency and budget, press Check now and see progress, and read the stories (use `pnpm seed:dev` data or run a check against the local database). It works at 360 px and in both themes.

> Prompt: *"Task T14. Build the Trend Alerts screen as described in the task, calling the existing server actions in `apps/web/src/app/trend-alerts/actions.ts`. Types come from `@growth-os/db` (`TrendWatch`, `TrendRule`, `TrendEvent`, `TrendWatchRun`). Load data in a server component with the user's Supabase client; use client components only for the form and buttons. Show `error.message` from failed actions."*

### T15 🟡 Intelligence (`/intelligence`)
**Do:** A brand research report page. Brand picker (the workspace's brands), a **Generate report** button that shows "About 8 credits" first, then `JobProgress`. The report has seven sections (website, Instagram, Facebook, LinkedIn, competitors, SEO, audience): show them as tabs or a table of contents with the text underneath (plain text with paragraphs; do not render it as HTML). Show the status (pending, processing, completed, or failed with the reason and a Try again button), the date it was made, and an empty state that explains what the report is.
**You may touch:** `apps/web/src/app/intelligence/page.tsx` and new `apps/web/src/components/intelligence/*`.
**Done when:** generating, progress, a finished report, and a failed report all look right.

### T16 🟡 Strategy (`/strategy`)
**Do:** Brand picker, then a **New strategy** form: scope (day, week or month), optional platform and content type, optional trend signals to include (a checklist from the latest trend scan). Show "About 12 credits" first, then `JobProgress`. A finished strategy shows seven sections (campaign planning, weekly content strategy, content pillars, platform strategy, lead generation strategy, CTA strategy, content calendar). Each section has a **Regenerate this section** button ("About 2 credits"). Add an **Approve** button; only one strategy per brand stays approved, so show an "Approved" badge and explain that approving replaces the previous one. Also show a **Competitor suggestions** list with Accept and Reject buttons per suggestion.
**You may touch:** `apps/web/src/app/strategy/page.tsx` and new `apps/web/src/components/strategy/*`.

### T17 🟢 Trends (`/trends`)
**Do:** A **Scan trends** panel: tick the sources (Reddit, Instagram, YouTube, Google Search, Google Trends), set how many items per source (1 to 50), show "About 4 credits" first, then `JobProgress`. Below it, the list of signals from the latest scan grouped by source, with title, a short summary, a score, and a link that opens in a new tab with `rel="noopener noreferrer"`. If a source could not be read, show the reason next to it. Empty state for a brand that has never scanned.
**You may touch:** `apps/web/src/app/trends/page.tsx` and new `apps/web/src/components/trends/*`.

### T18 🟡 Credits and billing screens (design only)
**Why:** billing is wired last (Razorpay), but the screens should exist and look right now.
**Do:** Under `/settings/billing` (add the link to the settings page): (1) **Plan picker** with three plan cards and a monthly or yearly switch; (2) **Credits** card: the real balance (same data as `CreditsPill`), plus a table of recent credit movements from `credit_ledger` (date, what for, amount, balance after); (3) an **Out of credits** state and a **Low credits** banner component we can reuse next to any "Generate" button; (4) an invoices table with an empty state. Plan names, prices and credit amounts are **not decided yet**: take them from one small `plans-placeholder.ts` file clearly marked "placeholder, not final", so we can replace them in one place. The Upgrade buttons show a toast "Billing is not connected yet".
**You may touch:** new `apps/web/src/app/settings/billing/page.tsx`, new `apps/web/src/components/billing/*`, and one link on `apps/web/src/app/settings/page.tsx`.

### T19 🟡 Polish pass
**Do:** After T14 to T18, walk every screen at 360, 768 and 1440 px in both themes: empty, loading and error states for every list; no sideways scrolling; focus rings; tap targets of 40 px or more. Then review the shared files you edited in PR #1 (`AppShell`, `Sidebar`, `TopBar`, the dashboard, `OnboardingWizard`, `BrandManagementView`) and confirm nothing there still shows fake numbers. Write what you changed in the PR.
**You may touch:** component classes and `globals.css` (colour tokens only).

### What Claude does at the same time
Phase P07, content creation: the generation jobs, the review and approval flow, and media. Once those server pieces exist, Studio, Review and Content get their own task cards.

---

## Batch 3: AI Studio, the content library and Carousel Studio (T20 to T22)

The AI Studio server side is finished and tested (phase P07a). It makes a branded image post, or a carousel, in two steps: first a **brief** (the caption and an image prompt, about 1 credit), then the **pictures** (priced before you press the button). Everything it calls is in **Part 4d**.

### T20 🔴 AI Studio (`/studio`)
**Why:** this is the screen customers will use most. Do it after T14, or before T14 if Hrishikesh asks.
**Do:** Replace the placeholder with a three-step screen plus a history list.
1. **Set up** (a form):
   - Brand picker.
   - **Topic** (a text box).
   - **Where the idea comes from:** "My own topic", "A trend" (a picker of the brand's latest trend signals) or "A strategy item" (pick an approved or completed strategy, then one row of its content calendar).
   - **Platform** (Instagram, LinkedIn, Facebook, X, YouTube).
   - **Post type:** single image or carousel. A carousel has 3 to 8 slides (default 5).
   - **Number of versions** (1 to 4, single image only).
   - **Look:** a grid of tiles for the 15 built-in looks, with label and "best for". Import them: `import { STUDIO_STYLES, PLATFORM_DEFAULT_RATIO, STUDIO_RATIOS } from "@growth-os/shared"`. Thumbnails do not exist yet, so show a neutral tile with an icon. Choosing a look or a platform preselects the ratio (the look's `defaultRatio`), and the person can change it.
   - **Ratio** picker.
   - **Image model** picker. Import the list: `import { imageModels, DEFAULT_IMAGE_MODEL } from "@growth-os/ai"`. Only offer the ratios the chosen model lists in `aspectRatios`.
   - Show **"Writing the brief costs about 1 credit"** next to the button, then call `startStudioBriefAction` and show `JobProgress` with the returned `jobId`.
2. **Review the brief** (when the studio job is `draft_ready`):
   - Editable hook, body, hashtags and call to action.
   - Editable **image prompt** for a single post, or one card per slide (title, caption and image prompt) for a carousel. Save with `updateStudioDraftAction`.
   - Show the price of the pictures from `estimateStudioAction` (model, ratio, count = versions, or number of slides), in credits.
   - A **Make the pictures** button that calls `generateStudioAction`, then shows `JobProgress`.
3. **Results** (when the studio job is `done`):
   - Single post: a grid of the versions; the person picks one.
   - Carousel: the slides in order, each with its own status (done, failed with its reason) and a **Redo this slide** button (`generateStudioAction` with `slide`, price shown first, count 1).
   - If `error_message` is set (some images failed), show it in a calm notice.
   - **Save to content** calls `saveStudioToContentAction` (with the chosen `variant` for a single post) and shows a toast with a link to `/content`.
   - Show the job's `cost_credits` ("This post cost N credits").
4. **History:** the brand's last 20 studio jobs (thumbnail, topic, look, status badge, date). Clicking one opens it at the right step. Include an empty state.

**Showing images:** the storage is private. In your **server component**, collect the `thumb_path` and `path` values you need, then call `signMediaPaths(org.id, paths)` from `@/lib/server-only/media-urls` (with `org` from `getAppContext()`, never an id from the URL). It returns `{ [path]: url }`. Links last 10 minutes, so reload the data after a job finishes rather than caching links. Never build image URLs yourself.

**Statuses:** a studio job is `drafting` (brief being written), `draft_ready`, `generating`, `done` or `failed` (show `error_message` and a Try again button: write the brief again, or make the pictures again). Nothing can be edited while it is `drafting` or `generating`; disable the buttons.

**You may touch:** `apps/web/src/app/studio/page.tsx` and new `apps/web/src/components/studio/*`. Do not edit `actions.ts`, `lib/api/*` or `lib/server-only/*`.
**Done when:** with the local worker running, you can go from topic to brief to an edited prompt to one picture to "Save to content" for a single post, and for a 3-slide carousel including "Redo this slide"; prices show before every paid step; it works at 360 px and in both themes. **Use the cheapest model (`gpt-image-1-mini`), one version, and three slides at most when testing: each picture is a real cost (about 2 credits).**

> Prompt: *"Task T20. Build the AI Studio screen as described in the task, calling the existing server actions in `apps/web/src/app/studio/actions.ts`. Types come from `@growth-os/db` (`StudioJob`, `StudioSlide`, `StudioOutput`, `ContentItem`). Load data in a server component with the user's Supabase client and sign image paths with `signMediaPaths` from `@/lib/server-only/media-urls`; use client components only for the form, editors and buttons. Show `error.message` from failed actions."*


### T21 🟡 Content library and "Make this week" (`/content`)
**Why:** the content engine can now make a whole week of posts from the approved strategy calendar in one go. Customers need to start it and see the results.
**Do:** Replace the placeholder with:
1. **Content library:** the brand's `content_items`, newest first, filterable by status (`ready`, `draft`, and so on) and type (image, carousel, caption). Each card shows the first picture (from `content_item_media`, position 0, signed with `signMediaPaths` like in T20), title, platform, status badge and date. Carousels show the slide count. Captions show the first lines of text. Empty state: "Nothing here yet. Make a post in AI Studio or make this week's posts below."
2. **Make this week** panel (only when the brand has an approved strategy; otherwise explain "Approve a strategy first" with a link to `/strategy`):
   - Choose **Pictures and captions** or **Captions only** (`mode` = `images` or `caption`), a **look** (same tiles as T20) and an **image model** (pictures only).
   - Call `previewContentBatchAction` whenever a choice changes. Show the list it returns: each post (date, platform, title, single or carousel, credits) and, separately, the **skipped** items with their reason (for example video, which is never made automatically). Let the person untick posts; send the ticked `indexes` on the next preview.
   - Show the **total price** (`totalCredits`) next to the button, then `startContentBatchAction`. Show a toast "N posts are being made. They appear here as each one is ready." and refresh the library every few seconds while any post from that batch is still being made (studio rows with that `batch_id` in `drafting` or `generating`).
   - A post that stopped shows its studio job's `error_message` (for example "The caption is ready but the picture was not started: You do not have enough credits for this.") with a link to open it in AI Studio.
**You may touch:** `apps/web/src/app/content/page.tsx` and new `apps/web/src/components/content/*`. Do not edit `actions.ts`.
**Done when:** with the local worker running and an approved strategy whose calendar has items this week, a two-post batch ends as two ready posts with pictures, a captions-only batch ends as caption posts, and skipped items are explained. **Test with two posts at most and the cheapest model.**


### T22 🟡 Carousel Studio (`/carousel-studio`)
**Why:** branded, swipeable carousels (Instagram and LinkedIn) rendered in the brand's own colours, logo and handle.
**Do:** Replace the placeholder with three steps plus a history list.
1. **Set up:** brand, topic, where the idea comes from (topic, trend or strategy item, same as T20), platform, **shape** (4:5 or 1:1) and **number of slides** (3 to 10, default 6). Show "Writing the slides costs about 1 credit", then `startCarouselOutlineAction` and `JobProgress`.
2. **Edit the slides** (when the carousel is `draft_ready`): one card per slide, by type:
   - **cover:** eyebrow, headline (up to 3 lines), subhead.
   - **step:** label, heading, and 1 to 3 items (heading and one line each).
   - **stat:** eyebrow, big value, label.
   - **cta:** eyebrow, headline, action (the button text).
   Let the person reorder, add or remove step slides (the first stays the cover, the last stays the call to action), edit the caption and hashtags, and change the shape. Save with `updateCarouselOutlineAction`; show its error message as is (for example "Slide 3: ..."). Import the limits from `@growth-os/shared`: `CAROUSEL_SLIDE_LIMITS`, `CAROUSEL_RATIOS`, `outlineProblem` (use it to show problems before saving).
3. **Render:** tick the exports: **Images** (always on), **PDF** (for LinkedIn documents) and **Video** (MP4 per slide, takes about 20 seconds a slide). Say "Rendering is free". Call `renderCarouselAction`, then show progress from the carousel's `progress` (`done` of `total`, `stage`). When `done`, show the slides in order (thumbnails from `outputs.slides[].thumb_path`, full size on click from `png_path`), a **Download PDF** link and per-slide video links when they exist. Sign every path with `signMediaPaths` (T20). **Save to content** calls `saveCarouselToContentAction`.
4. **History:** the brand's last 20 carousels with the first slide's thumbnail, topic, status and date.
Statuses: `drafting`, `draft_ready`, `rendering`, `done`, `failed` (show `error_message` and Try again). Nothing can be edited while `drafting` or `rendering`. A workspace can render two carousels at once; a third shows the server's message.
**You may touch:** `apps/web/src/app/carousel-studio/page.tsx` and new `apps/web/src/components/carousel/*`. Do not edit `actions.ts`.
**Done when:** with the local worker running (it needs Chrome on your machine; see `docs/team/SETUP.md`), you can go from a topic to an edited 5-slide outline to a rendered carousel with a PDF, and save it to content. Test the video export once only (it is slow).


---

## Batch 4: all remaining front-end work (T22 to T31)

This is every screen left in the product, in one list, so you can work straight through it. Each task says **Works now** (the server side exists, use the real actions) or **Design only** (the server side is not built yet: build the full screen, but the buttons call placeholders that Claude replaces later).

### Rules for this batch (read first)
1. **Order:** do the tasks in the order below. One branch and one PR per task (or per two small tasks), named `nibhi/t23-review` and so on. Smaller PRs are reviewed and merged faster.
2. **Design-only placeholders:** put every not-yet-built call in ONE file next to the screen, `apps/web/src/components/<area>/pending-actions.ts`, as small async functions that return `{ ok: false, error: { message: "Not connected yet" } }`. Show that message in a toast. Claude later swaps the file for the real actions, so nothing else in your screen has to change.
3. **No made-up numbers, ever.** Design-only screens show their **empty state** ("No data yet: this fills in once ...") and are built from components that take their data as props. If you need to see a full layout while designing, use a local story file that is not imported by the app, and do not commit sample numbers into pages.
4. **Still not yours:** `actions.ts` files, `apps/web/src/lib/api/*`, `apps/web/src/lib/server-only/*`, `packages/*`, `apps/worker/*`, migrations. If you need a change there, write it in the PR description and Claude makes it. (PR #2 changed `trend-alerts/actions.ts`; it was harmless, but ask first next time.)
5. **Dependencies:** ask before adding a package or an override. Note from review: the `cross-spawn: ">=7.1.0"` override pulls in version 8 (a new major version); change it to `"^7.1.2"`, which also fixes the audit warning.
6. Every list has an empty state, every spend shows its price first, everything works at 360 px and in both themes.

### T22 🟡 Carousel Studio (`/carousel-studio`) · Works now
The card is above (Batch 3). Do it first.

### T23 🔴 Creative Review (`/review`) · Reading works now, decisions are design only
**Do:** Port the look of the old Creative Review. A tile grid of the brand's `content_items` (read with the user's client: first picture from `content_item_media`, signed with `signMediaPaths`), filters for platform, type (image, carousel, caption, video) and status (all, ready, in review, approved, sent back). Multi-select with **Approve** and **Send back** buttons (bulk). A **preview modal** with a platform mockup (Instagram 4:5 frame, LinkedIn feed card), carousel slides you can swipe, the caption beside it, a notes box for the reviewer, **Revise with AI** (shows "about 1 credit"), and a **comments** thread with an activity list (who approved, who sent back, when).
**Placeholders:** `approveContent`, `sendBackContent`, `reviseWithAi`, `addComment` in `components/review/pending-actions.ts`.
**You may touch:** `app/review/page.tsx`, new `components/review/*`.

### T24 🟡 Team access matrix (`/settings/team`) · Invites work now, the matrix is design only
**Do:** Keep the existing invite and role screen. Add an **access matrix**: one row per feature (strategy, studio, carousel studio, video studio, review, calendar, publishing, analytics, trend alerts, and so on: read the list from `my_feature_levels`), one column per member, each cell a picker with **None, View, Edit, Full** and the plain-language meaning on hover ("Full: can spend credits"). Owners and admins edit; everyone else sees it read-only. Add a **monthly credit cap** field per member.
**Placeholders:** `setFeatureLevel`, `setMemberCreditCap`.
**You may touch:** `app/settings/team/page.tsx` and new `components/team/*`.

### T25 🟢 Notifications (`/notifications` and the bell) · Reading works now, "mark as read" and preferences are design only
**Do:** Wire the bell from T4 to the real `notifications` table (the user's own rows, newest first, unread count). A full `/notifications` page with filters (all, unread, by type) and links to the item. A **Notification settings** page under Settings: one row per type (assigned for review, approved, sent back, mentioned, post published, post failed, channel needs reconnect, credits low, trend alert) with In-app and Email switches. Email is shown but disabled with "Coming soon".
**Placeholders:** `markRead`, `markAllRead`, `saveNotificationPrefs`.
**You may touch:** `components/NotificationBell.tsx`, new `app/notifications/page.tsx`, new `app/settings/notifications/page.tsx`, new `components/notifications/*`, one link on `app/settings/page.tsx`.

### T26 🔴 Analytics (`/analytics`) · Design only
**Do:** Four metric tiles (total engagement, likes, comments, views or reach), an **engagement by platform** bar chart and a **trend over time** line chart (use `recharts`, already in the stack), a **top posts** list, a per-post drill-down drawer, a date range picker (7, 30, 90 days, custom), a channel filter, a **Refresh now** button that shows when the last sync ran, and an **AI insights** card (what works, best times, pillar balance against target). Every part takes its data as props and has an empty state: "No published posts with results yet. Numbers appear here within 12 hours of your first post."
**Placeholders:** `refreshAnalytics`, `generateInsights`.
**You may touch:** `app/analytics/page.tsx`, new `components/analytics/*`.

### T27 🟡 Leads and comment automations (`/leads`, `/automations`) · Design only
**Do:** **Automations:** a list of rules (post, keywords, on/off), and a builder: pick a published post, keywords (with "close matches count"), the DM message, an optional link or file, an optional **follow gate** (ask to follow first) and an optional **public reply** to the comment. **Leads:** a table (username, comment, post, when, matched keyword, DM status chip: sent, failed, pending, expired), filters by post and status, **Export CSV**, **Sync comments now**, **Retry failed**. Show "This channel needs reconnecting" states. Add both to the sidebar if they are missing.
**Placeholders:** `saveAutomation`, `toggleAutomation`, `syncComments`, `retryLead`, `exportLeads`.
**You may touch:** new `app/leads/*`, new `app/automations/*`, new `components/leads/*`, `components/Sidebar.tsx` (links only).

### T28 🔴 Video Studio (`/video-studio`) · Design only (the server side is P07c, next)
**Do:**
- **Type picker:** 8 video types as tiles (for example explainer, product teaser, testimonial-style, behind the scenes; Claude sends the real list).
- **Storyboard editor:** the post copy, then 1 to 6 shots, each with a length (4, 6 or 8 seconds), a description and the on-screen text. Show the total length.
- **Audio:** a voiceover switch with a voice picker (play a short preview) and a music switch.
- **Two ways to make it:** **Motion graphics** (free, uses the carousel look) or **AI video clips** (paid).
- **Cost confirmation dialog** before any AI clip: the price in credits plus USD and INR, the estimated time, and the rule "one video can never cost more than $5". Choose "shot by shot" or "all at once"; finished shots are reused for free.
- **Progress:** one progress bar per shot plus an overall time left, then a preview player and **Save to content**.
- Show "AI clips are on the Pro plan" when the plan does not include them.

**Placeholders:** `startStoryboard`, `updateStoryboard`, `estimateVideo`, `generateVideo`, `saveVideoToContent`.
**You may touch:** `app/video-studio/page.tsx`, new `components/video/*`.

### T29 🟡 Billing, second part (`/settings/billing`) · Design only
**Do:** On top of T18: **Buy credits** (pack cards with price, opens a confirm step), **Change plan** with what changes (upgrade now; downgrade at the end of the period, listing exactly what must be removed first when the new plan's limits are lower: brands, channels, seats), **Cancel plan** with a confirmation, usage **by feature** for this month (bar list), the renewal date, and a **Payment method** link. Prices and limits still come from `plans-placeholder.ts` only.
**Placeholders:** `buyCredits`, `changePlan`, `cancelPlan`, `openPaymentPortal`.
**You may touch:** `app/settings/billing/*`, `components/billing/*`.

### T30 🟡 Workspace safety settings (`/settings/security`, `/settings/data`) · Audit log works now, export and delete are design only
**Do:** **Audit log** for owners and admins: read `audit_log` with the user's client (sign-in, role change, invite, plan change, publish, delete), with filters by person, action and date, and paging. **Your data:** **Export all data** (explains it arrives as a zip by email) and **Delete this workspace** (type the workspace name to confirm; explains the 30-day grace period). Link both from Settings.
**Placeholders:** `requestExport`, `requestDeletion`.
**You may touch:** new `app/settings/security/*`, new `app/settings/data/*`, new `components/settings/*`, one link each on `app/settings/page.tsx`.

### T31 🟢 Public site and help (`/pricing`, `/legal/*`, `/help`) · Design only
**Do:** A **pricing** page (three plan cards, monthly or yearly, from `plans-placeholder.ts`), legal pages **Terms**, **Privacy**, **Sub-processors**, **Security**, **Data deletion** and **Contact**, each with a clear banner "Draft: to be reviewed by our lawyer" and headings only (no invented legal text). A **cookie consent** banner (decline non-essential is as easy as accept). A **Help** area: a "Getting started in 15 minutes" guide (onboarding, brand kit, connecting channels, first post, credits), an FAQ, and a **Send feedback** button. Footer links on the landing page.
**Placeholders:** `sendFeedback`.
**You may touch:** new `app/pricing/*`, new `app/legal/*`, new `app/help/*`, new `components/public/*`, `components/landing/*` (footer links).

### Later (not now)
The **Board** (team tickets) and the **client approval link** for agencies come after launch. You will get cards when they are scheduled.

---

## Part 4. What happens next (so you know the plan)

| Phase | What it is | Who | Your part |
|---|---|---|---|
| **P05** (now) | Social accounts, posts, calendar, publishing | Claude: database (done), connect flow, scheduler, publish worker, wiring | T7, T8, T9, T10 |
| **P06** | Research and strategy (business report, trends, strategy) | Claude: AI jobs | T14 to T17: Trend Alerts, Intelligence, Strategy and Trends screens |
| **P07** | Content creation (copy, images, carousels, video) | Claude: AI and render jobs | T20 to T22 (Studio, content library, Carousel Studio), T28 Video Studio (design first) |
| **P08** | Review and team (approvals) | Claude | T23 Creative Review, T24 access matrix, T25 notifications |
| **P09** | Analytics and leads | Claude | T26 Analytics, T27 leads and automations |
| **P10** | Billing | Hrishikesh + Claude | T18 and T29 billing, T31 pricing page (design only for now) |

You can use the typed data shapes straight away: `import type { ScheduledPost, SocialAccount, PublishAttempt, Job } from "@growth-os/db"`.

## Part 4b. What Claude has already built that your screens will call

You do not wire these, but you should know their names, so your stubs match. All are in `apps/web/src/app/publishing/actions.ts` (server actions) and return `{ ok: true, data }` or `{ ok: false, error: { message } }`. Always show `error.message` to the user.

| Action | What it does | Input |
|---|---|---|
| `savePostsAction` | Creates a draft or a scheduled post for each selected channel | `brandId`, `accountIds[]`, `caption`, `media[]`, `mode` (`draft` or `schedule`), `scheduledFor` (ISO time) |
| `updatePostAction` | Edits a post that is not publishing or published | `id`, any of `caption`, `media`, `mode`, `scheduledFor` |
| `reschedulePostAction` | Moves a scheduled post | `id`, `scheduledFor` |
| `cancelPostAction` | Cancels a post | `id` |
| `postNowAction` | Publishes right away (usually within seconds) | `id` |
| `retryPostAction` | Retries a failed post | `id` |

Rules the server already enforces (so your UI just reflects them): a scheduled time must be at least 5 minutes ahead; a post cannot be edited once it is publishing or published; a channel that "needs reconnect" cannot post; Instagram needs an image or video; X allows 280 characters.

Until real social providers are connected, everything runs on a **fake provider**. In local development you can test failures by typing a marker into the caption: `[fail:AUTH_EXPIRED]`, `[fail:RATE_LIMITED]`, `[fail-once:RATE_LIMITED]` or `[fail:MEDIA_INVALID]`. A post with `[fail:AUTH_EXPIRED]` ends as **Failed** with the reconnect message and flags the channel "Needs reconnect": use it to check your failed and reconnect states.

## Part 4c. Server actions for T14 to T19

Same return shape as Part 4b (`{ ok: true, data }` or `{ ok: false, error: { message } }`). Job actions return `{ jobId, rowId, estimatedCredits }`; pass `jobId` to `JobProgress`. Never send `orgId` from the browser: the server adds it.

**Trend Alerts** (`apps/web/src/app/trend-alerts/actions.ts`)

| Action | Input |
|---|---|
| `estimateWatchAction` | `frequencyMinutes` (30, 60, 120, 240, 720 or 1440), `monthlyBudgetCredits` (1 to 10000). Returns `{ checksPerMonth, typical, max, willStopAtBudget }` |
| `createWatchAction` | `brandId`, `name`, `keywords[]`; optional `description`, `excludes[]`, `sources[]`, `rssFeeds[]`, `region`, `lookbackHours` (6 to 168), `relevanceThreshold` (0 to 100), `frequencyMinutes`, `monthlyBudgetCredits`, `status` (`active` or `paused`) |
| `updateWatchAction` | `watchId` plus any of the same fields |
| `deleteWatchAction` | `watchId` |
| `createRuleAction` | `name`, `channel` (`in_app`, `slack`, `webhook`); optional `watchId`, `minRelevance`, `minImportance` (`low`, `medium`, `high`), `sentiments[]`, `target` (public https address for slack or webhook), `digest` (`immediate`, `daily`, `weekly`), `enabled` |
| `deleteRuleAction` | `ruleId` |
| `runWatchNowAction` | `watchId`. Refusals (paused, over budget, already running) come back as readable messages |

**Research and strategy** (`apps/web/src/app/research/actions.ts`)

| Action | Input | Estimate |
|---|---|---|
| `startIntelligenceAction` | `brandId` | about 8 credits |
| `startTrendScanAction` | `brandId`; optional `sources[]` (Reddit, Instagram, YouTube, Google Search, Google Trends), `counts` | about 4 |
| `startStrategyAction` | `brandId`, `scope` (`day`, `week`, `month`); optional `platform`, `contentType`, `signalIds[]` | about 12 |
| `regenerateStrategySectionAction` | `strategyId`, `section` (`campaign_planning`, `weekly_content_strategy`, `content_pillars`, `platform_strategy`, `lead_generation_strategy`, `cta_strategy`, `content_calendar`) | about 2 |
| `approveStrategyAction` | `strategyId` | free |
| `acceptCompetitorCandidateAction` and `rejectCompetitorCandidateAction` | `candidateId` | free |

Data shapes: `import type { IntelligenceReport, TrendRun, TrendSignal, Strategy, CompetitorCandidate, TrendWatch, TrendWatchRun, TrendEvent, TrendRule, CreditLedgerEntry } from "@growth-os/db"`. The estimate numbers above are labels only; the real number comes back in `estimatedCredits`, and the final cost is recorded on the job.

## Part 4d. Server actions for T20 (AI Studio)

In `apps/web/src/app/studio/actions.ts`. Same return shape as Part 4b. Access: `view` sees studio jobs and prices, `edit` changes copy and prompts and saves to content, `full` spends credits.

| Action | Input | Returns |
|---|---|---|
| `estimateStudioAction` | `model`, `aspectRatio`, `count` (1 to 8) | `{ credits, usd }`: show credits |
| `startStudioBriefAction` | `brandId`, `topic`, `platform`, `styleId`; optional `aspectRatio`, `model`, `postType` (`single` or `carousel`), `variantCount` (1 to 4), `slideCount` (3 to 8), `sourceKind` (`topic`, `trend`, `strategy`), `signalId` (for a trend), `strategyId` and `calendarIndex` (for a strategy item) | `{ jobId, studioJobId, estimatedCredits, imageEstimate: { credits, usd } }` |
| `updateStudioDraftAction` | `studioJobId`; any of `imagePrompt` (single post), `copy` (`hook`, `body`, `hashtags` each starting with #, `cta`), `slides` (`[{ idx, title?, caption?, imagePrompt? }]`) | `{ studioJobId }` |
| `generateStudioAction` | `studioJobId`; optional `slide` (redo one carousel slide) | `{ jobId, studioJobId, estimate: { credits, usd } }` |
| `saveStudioToContentAction` | `studioJobId`; `variant` (which version, single post only, default 0) | `{ contentItemId }` |

Readable refusals come back as messages, for example "This is still being worked on. Wait for it to finish.", "That trend does not belong to this brand." or "You do not have enough credits for this." Show them as they are.

Data: read `studio_jobs` (filter by `org_id` and `brand_id`, newest first) with the user's Supabase client. Each row has `status`, `copy`, `image_prompt`, `slides[]` (each with `status`, `error`, `output`) and `outputs[]` (each with `path`, `thumb_path`, `width`, `height`, `stamped`). `stamped: false` means the brand has no logo uploaded yet: show a hint "Upload a logo in the brand kit to brand your images".

**Content batch** (`apps/web/src/app/content/actions.ts`, for T21). Access: `view` sees the preview, `full` starts a batch.

| Action | Input | Returns |
|---|---|---|
| `previewContentBatchAction` | `brandId`, `styleId`; optional `mode` (`images` or `caption`), `model`, `indexes` (calendar rows to make; without it, the next 7 days), `today` (YYYY-MM-DD) | `{ strategyId, items: [{ calendarIndex, title, date, platform, postType, aspectRatio, credits }], skipped: [{ calendarIndex, title, reason }], totalCredits }` |
| `startContentBatchAction` | same as the preview | `{ batchId, posts, queued, skipped, estimatedCredits }` |

One batch makes at most 14 posts. Each post's progress is on its studio job (`studio_jobs` where `batch_id` is the batch); a finished post has `content_item_id` set.

**Carousel Studio** (`apps/web/src/app/carousel-studio/actions.ts`, for T22). Access: `view` sees carousels, `edit` changes slides, renders and saves, `full` writes the outline with AI.

| Action | Input | Returns |
|---|---|---|
| `startCarouselOutlineAction` | `brandId`, `topic`, `platform`; optional `aspectRatio` (`4:5` or `1:1`), `slideCount` (3 to 10), `sourceKind`, `signalId`, `strategyId`, `calendarIndex` | `{ jobId, carouselJobId, estimatedCredits }` |
| `updateCarouselOutlineAction` | `carouselJobId`; any of `outline` (the slides array), `copy` (`body`, `hashtags`), `aspectRatio` | `{ carouselJobId }` |
| `renderCarouselAction` | `carouselJobId`; optional `exports` (any of `png`, `pdf`, `mp4`; PNG is always made) | `{ jobId, carouselJobId }` |
| `saveCarouselToContentAction` | `carouselJobId` | `{ contentItemId }` |

Data: read `carousel_jobs` with the user's Supabase client (type `CarouselJob` from `@growth-os/db`; slide types `CarouselSlide` from `@growth-os/shared`).

## Part 4e. Server actions for T28 (Video Studio)

> **Update 2026-12-02:** Claude connected your Video Studio screen to the real actions (`VideoStudioView.tsx`, new `VideoWorkPanel.tsx`, new `VideoCostModal.tsx`; `pending-actions.ts` is gone). Two things changed from your draft: Google shut down the Veo models, so there is now ONE engine (Gemini Omni) and you choose only the quality (720p, 1080p, 4K); and shots are made one after another with each finished shot kept, so the "shot by shot / all at once" choice was removed. Please keep your styling when you edit these files and do not re-add `pending-actions.ts`.

The Video Studio server side is built and tested. Your `components/video/pending-actions.ts` placeholders map onto these real actions in `apps/web/src/app/video-studio/actions.ts`. **Claude swaps them in**; you do not need to change your screen. The shapes below are what your screen can rely on (same return shape as Part 4b).

| Your placeholder | Real action | Input |
|---|---|---|
| `startStoryboard` | `startVideoStoryboardAction` | `brandId`, `topic`, `platform`, `videoType` (an id from `VIDEO_TYPES`); optional `aspectRatio` (`9:16` or `16:9`), `engine`, `resolution`, `shotCount` (1 to 6), `seconds` (4, 6 or 8), `voiceover`, `voiceId`, `music`. Returns `{ jobId, videoJobId, storyboardCredits, videoEstimate }` |
| `updateStoryboard` | `updateVideoStoryboardAction` | `videoJobId`; any of `shots` (`[{ idx, seconds?, scene?, onScreenText? }]`), `copy`, `voiceover`, `voiceId`, `voiceScript`, `music`, `musicPrompt`, `engine`, `resolution`, `aspectRatio` |
| `estimateVideo` | `estimateVideoAction` | `engine`, `resolution`, `shots` (`[{ seconds, status? }]`), `voiceover`, `music`, optional `videoJobId` (so finished shots are free and the $5 limit counts what is already spent). Returns `{ estimate, ceilingUsd, alreadySpentUsd }` |
| `generateVideo` | `generateVideoAction` | `videoJobId`. Returns `{ jobId, videoJobId, estimate }` |
| (motion graphics) | `startMotionVideoAction` | `carouselJobId`; optional `voiceover`, `voiceId`, `music` (a voiceover or music costs a few cents, so it needs Full access) |
| `saveVideoToContent` | `saveVideoToContentAction` | `videoJobId`. Returns `{ contentItemId }` |

`estimate` is `{ secondsToMake, clipsUsd, audioUsd, totalUsd, credits, inr, overCeiling, minutes }`. Show credits, USD and INR, and the minutes. When `overCeiling` is true, disable the button and say "over the $5 limit for one video".

**Imports for your screen** (from `@growth-os/shared`): `VIDEO_TYPES`, `VIDEO_ENGINES`, `ENGINE_LABEL`, `ENGINE_BLURB`, `VIDEO_RESOLUTIONS`, `VIDEO_PRICE_PER_SECOND`, `VOICES`, `DEFAULT_VOICE`, `SHOT_SECONDS`, `MAX_SHOTS`, `ON_SCREEN_TEXT_MAX`, `VIDEO_CEILING_USD`, `shotProblem` (use it to warn while typing a scene), `storyboardProblem`.

**Data:** read `video_jobs` with the user's client (type `VideoJob` from `@growth-os/db`). A video is `drafting` (storyboard being written), `draft_ready`, `generating` (see `progress`: `done` of `total` shots, `stage` is `voiceover`, `music`, `clips` or `joining`; each shot has its own `status`), `done` (`outputs.video_path`, `outputs.thumb_path`, `outputs.seconds`; sign with `signMediaPaths`) or `failed` (show `error_message`; the shots that were finished are kept, pressing Make the video again only makes what is missing and the price shown already reflects that). `cost_usd` is what the video has really cost so far.

**Rules the server already enforces:** a scene cannot ask for words, logos or speech (put words in `onScreenText`); at most 6 shots of 4, 6 or 8 seconds; at most $5 of AI spend per video, counting every run; at most two videos being made at once per workspace.

## Part 5. If you get stuck

- **"Page not found" or login loop:** check Docker is running, then `pnpm db:start` again.
- **Sign-in says verification check:** wait a few seconds and press again.
- **Data looks wrong:** `cd packages/db && pnpm seed:dev` resets it.
- **A check fails and you do not understand why:** paste the error to Antigravity with *"Fix this without changing files outside the allowed folders for my task"*, or ask Hrishikesh.
- **You need a new server action, database column or API:** do not build it. Leave a stub, and write what you need in the PR description. Claude builds it.
- **Never** run `pnpm db:reset` on a database you did not create yourself, and never edit files in `packages/db/supabase/migrations`.
