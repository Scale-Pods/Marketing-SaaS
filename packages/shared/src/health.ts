/**
 * The Platform screen: turns what a workspace's records say into plain checks. Pure, so every rule is tested here.
 */
export type CheckState = "ok" | "attention" | "problem" | "off";

export interface HealthCheck {
  key: "background" | "publishing" | "channels" | "websites" | "messages" | "ai" | "email";
  label: string;
  state: CheckState;
  detail: string;
  /** Where to go to put it right. */
  href?: string;
  link?: string;
}

export interface HealthFacts {
  now: Date;
  /** When the background worker last reported. */
  workerSeenAt: string | null;
  waitingJobs: number;
  publishingPaused: boolean;
  aiPaused: boolean;
  posts: { scheduled: number; overdue: number; failed: number };
  channels: { total: number; broken: number };
  websites: { total: number; broken: number };
  messages: { automations: number; paused: number; failed: number };
  ai: { credits: number; trialEnded: boolean; failed: number };
  /** The newest email we tried to send this person. */
  email: { state: "sent" | "skipped" | "failed"; detail: string | null } | null;
}

/** The worker reports every minute; this long without a word means it is not running. */
export const WORKER_SILENT_MINUTES = 5;

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export function assessHealth(f: HealthFacts): HealthCheck[] {
  const checks: HealthCheck[] = [];
  const add = (c: HealthCheck) => checks.push(c);

  const silentFor = f.workerSeenAt ? (f.now.getTime() - Date.parse(f.workerSeenAt)) / 60_000 : null;
  add(
    silentFor === null
      ? { key: "background", label: "Background processing", state: "attention", detail: "It has not reported yet." }
      : silentFor > WORKER_SILENT_MINUTES
        ? { key: "background", label: "Background processing", state: "problem", detail: `It has not reported for ${plural(Math.round(silentFor), "minute")}. Scheduled posts and new work will wait.` }
        : f.waitingJobs > 0
          ? { key: "background", label: "Background processing", state: "attention", detail: `Running, but ${plural(f.waitingJobs, "job has", "jobs have")} waited more than 15 minutes.` }
          : { key: "background", label: "Background processing", state: "ok", detail: "Running." },
  );

  const publish = { key: "publishing", label: "Publishing", href: "/publishing", link: "Open Publishing" } as const;
  add(
    f.publishingPaused
      ? { ...publish, state: "off", detail: "Paused for this workspace. Nothing goes out.", href: "/settings", link: "Open Settings" }
      : f.posts.overdue > 0
        ? { ...publish, state: "problem", detail: `${plural(f.posts.overdue, "post is", "posts are")} past its time and not sent.` }
        : f.posts.failed > 0
          ? { ...publish, state: "attention", detail: `${plural(f.posts.failed, "post")} did not go out in the last 7 days.` }
          : { ...publish, state: "ok", detail: f.posts.scheduled > 0 ? `${plural(f.posts.scheduled, "post")} scheduled.` : "Nothing is waiting to go out." },
  );

  const channels = { key: "channels", label: "Social channels", href: "/settings/channels", link: "Open Channels" } as const;
  add(
    f.channels.broken > 0
      ? { ...channels, state: "problem", detail: `${plural(f.channels.broken, "channel needs", "channels need")} reconnecting.` }
      : f.channels.total === 0
        ? { ...channels, state: "attention", detail: "No channel is connected yet." }
        : { ...channels, state: "ok", detail: `${plural(f.channels.total, "channel")} connected.` },
  );

  if (f.websites.total > 0) {
    const websites = { key: "websites", label: "Websites", href: "/settings/channels", link: "Open Channels" } as const;
    add(
      f.websites.broken > 0
        ? { ...websites, state: "problem", detail: `${plural(f.websites.broken, "website needs", "websites need")} connecting again.` }
        : { ...websites, state: "ok", detail: `${plural(f.websites.total, "website")} connected.` },
    );
  }

  if (f.messages.automations > 0 || f.messages.failed > 0) {
    const messages = { key: "messages", label: "Comment messages", href: "/leads", link: "Open Leads" } as const;
    add(
      f.messages.paused > 0
        ? { ...messages, state: "problem", detail: `${plural(f.messages.paused, "automation is", "automations are")} paused because a channel needs reconnecting.`, href: "/automations", link: "Open Automations" }
        : f.publishingPaused
          ? { ...messages, state: "off", detail: "Waiting: publishing and auto-messages are paused." }
          : f.messages.failed > 0
            ? { ...messages, state: "attention", detail: `${plural(f.messages.failed, "message")} could not be sent in the last 7 days.` }
            : { ...messages, state: "ok", detail: `${plural(f.messages.automations, "automation")} switched on.` },
    );
  }

  const ai = { key: "ai", label: "AI and credits", href: "/settings/billing", link: "Open Billing" } as const;
  add(
    f.aiPaused
      ? { ...ai, state: "off", detail: "AI spending is paused for this workspace.", href: "/settings", link: "Open Settings" }
      : f.ai.trialEnded
        ? { ...ai, state: "problem", detail: "Your trial has ended. Choose a plan to keep using AI." }
        : f.ai.credits <= 0
          ? { ...ai, state: "problem", detail: "No credits left." }
          : f.ai.failed > 0
            ? { ...ai, state: "attention", detail: `${plural(f.ai.failed, "job")} failed in the last 7 days. ${plural(f.ai.credits, "credit")} left.` }
            : { ...ai, state: "ok", detail: `${plural(f.ai.credits, "credit")} left.` },
  );

  if (f.email) {
    add(
      f.email.state === "sent"
        ? { key: "email", label: "Email", state: "ok", detail: "Notification emails are being sent." }
        : { key: "email", label: "Email", state: "attention", detail: `Your last notification email was not sent. ${f.email.detail ?? ""}`.trim() },
    );
  }

  return checks;
}

/** One line for the top of the screen. */
export function healthSummary(checks: readonly HealthCheck[]): { state: CheckState; text: string } {
  const problems = checks.filter((c) => c.state === "problem").length;
  const attention = checks.filter((c) => c.state === "attention").length;
  if (problems > 0) return { state: "problem", text: `${plural(problems, "thing is", "things are")} not working.` };
  if (attention > 0) return { state: "attention", text: `Working, with ${plural(attention, "thing")} to look at.` };
  return { state: "ok", text: "Everything is working." };
}

/** What a job was, in the words on the screens. */
export const JOB_KIND_LABELS: Record<string, { label: string; href: string }> = {
  "ai.text": { label: "Writing", href: "/studio" },
  "ai.image": { label: "Picture", href: "/studio" },
  "ai.video": { label: "Video clip", href: "/video-studio" },
  "intelligence.generate": { label: "Intelligence report", href: "/intelligence" },
  "strategy.generate": { label: "Strategy", href: "/strategy" },
  "strategy.regenerate_section": { label: "Strategy section", href: "/strategy" },
  "trends.scan": { label: "Trend scan", href: "/trends" },
  "alerts.run": { label: "Trend check", href: "/trend-alerts" },
  "studio.brief": { label: "AI Studio brief", href: "/studio" },
  "studio.generate": { label: "AI Studio pictures", href: "/studio" },
  "carousel.outline": { label: "Carousel outline", href: "/carousel-studio" },
  "carousel.render": { label: "Carousel render", href: "/carousel-studio" },
  "studio.revise": { label: "Change to a post", href: "/studio" },
  "carousel.revise": { label: "Change to a carousel", href: "/carousel-studio" },
  "video.storyboard": { label: "Video storyboard", href: "/video-studio" },
  "video.generate": { label: "Video", href: "/video-studio" },
  "video.motion": { label: "Video", href: "/video-studio" },
  "render.carousel": { label: "Carousel render", href: "/carousel-studio" },
  "render.video": { label: "Video render", href: "/video-studio" },
  "content.revise": { label: "AI revision", href: "/review" },
  "blog.draft": { label: "Blog draft", href: "/blog" },
  "blog.publish": { label: "Sending a blog post", href: "/blog" },
  "create.ideas": { label: "Ideas for a post", href: "/create" },
  "brand.website": { label: "Reading your website", href: "/clients" },
  "analytics.insights": { label: "Analytics advice", href: "/analytics" },
  "comments.read": { label: "Reading comments", href: "/leads" },
  "media.normalize": { label: "File upload", href: "/dashboard" },
  "data.export": { label: "Data export", href: "/settings/data" },
};
