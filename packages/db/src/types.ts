export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[];

export type OrgRole = "owner" | "admin" | "editor" | "reviewer" | "viewer";
export type FeatureLevel = "none" | "view" | "edit" | "full";
export type OrgStatus = "active" | "suspended" | "deleted";
export type MembershipStatus = "invited" | "active" | "suspended";

export type OnboardingState = {
  step: number;
  completed: boolean;
  workspace_name?: string;
  role?: string;
  industry?: string;
  brand_id?: string;
  brand_name?: string;
  website_url?: string;
};

export type Organization = {
  id: string;
  name: string;
  slug: string;
  plan_id: string;
  status: OrgStatus;
  trial_ends_at: string | null;
  created_by: string;
  onboarding_state: OnboardingState | Json;
  created_at: string;
  updated_at: string;
  /** Why a suspended workspace is locked. The deletion dates are changed only by database functions. */
  suspended_reason?: "deletion" | null;
  deletion_scheduled_for?: string | null;
  /** Set once the files are being deleted: from then on the deletion cannot be cancelled. */
  deletion_started_at?: string | null;
};

export type Profile = {
  id: string;
  full_name: string | null;
  avatar_url: string | null;
  email: string | null;
  email_notifications: boolean;
  created_at: string;
  updated_at: string;
};

export type Membership = {
  org_id: string;
  user_id: string;
  role: OrgRole;
  status: MembershipStatus;
  monthly_credit_cap: number | null;
  created_at: string;
  updated_at: string;
};

export type FeatureAccess = {
  org_id: string;
  user_id: string;
  feature: string;
  level: FeatureLevel;
  created_at: string;
  updated_at: string;
};

export type Brand = {
  id: string;
  org_id: string;
  name: string;
  status: "active" | "archived";
  created_at: string;
  updated_at: string;
};

export type BrandProfile = {
  id: string;
  org_id: string;
  brand_id: string;
  tagline: string | null;
  industry: string | null;
  description: string | null;
  products_services: string | null;
  target_audience: string | null;
  goals: string | null;
  website_url: string | null;
  contact_email: string | null;
  contact_phone: string | null;
  social_urls: Record<string, string>;
  service_areas: string[];
  only_cite_approved_facts: boolean;
  brand_guidelines: string | null;
  brand_voice_summary: string | null;
  target_platforms: string[];
  contact_address: string | null;
  operating_hours: string | null;
  additional_notes: string | null;
  created_at: string;
  updated_at: string;
};

export type BrandKit = {
  id: string;
  org_id: string;
  brand_id: string;
  logo_url: string | null;
  logo_dark_url: string | null;
  cover_url: string | null;
  colors: {
    primary: string;
    secondary: string;
    accent: string;
    background: string;
    text: string;
    [key: string]: string;
  };
  fonts: {
    heading: string;
    body: string;
    [key: string]: string;
  };
  image_style_notes: string | null;
  created_at: string;
  updated_at: string;
};

export type BrandVoice = {
  id: string;
  org_id: string;
  brand_id: string;
  tone_words: string[];
  do_examples: string | null;
  dont_examples: string | null;
  banned_words: string[];
  approved_ctas: string[];
  preferred_hashtags: string[];
  created_at: string;
  updated_at: string;
};

export type BrandFact = {
  id: string;
  org_id: string;
  brand_id: string;
  statement: string;
  source: string | null;
  approved: boolean;
  created_at: string;
  updated_at: string;
};

export type BrandPillar = {
  id: string;
  org_id: string;
  brand_id: string;
  name: string;
  description: string | null;
  target_share_pct: number;
  created_at: string;
  updated_at: string;
};

export type Competitor = {
  id: string;
  org_id: string;
  brand_id: string;
  name: string;
  website_url: string | null;
  social_handles: Record<string, string>;
  notes: string | null;
  created_at: string;
  updated_at: string;
};

export type Invitation = {
  id: string;
  org_id: string;
  email: string;
  role: OrgRole;
  token_hash: string;
  invited_by: string;
  expires_at: string;
  accepted_at: string | null;
  created_at: string;
};

export type AuditLog = {
  id: string;
  org_id: string | null;
  org_slug: string;
  actor_id: string | null;
  action: string;
  target_type: string | null;
  target_id: string | null;
  metadata: Json;
  ip: string | null;
  created_at: string;
};

export type JobStatus = "queued" | "running" | "done" | "failed" | "canceled";
export type Job = {
  id: string;
  org_id: string;
  brand_id: string | null;
  kind: string;
  status: JobStatus;
  progress: { percent?: number; label?: string } & Record<string, Json | undefined>;
  input_ref: Json | null;
  output_ref: Json | null;
  error_code: string | null;
  error_message: string | null;
  cost_credits: number;
  created_by: string | null;
  heartbeat_at: string | null;
  created_at: string;
  started_at: string | null;
  finished_at: string | null;
};

export type Plan = {
  id: string;
  name: string;
  tagline: string | null;
  sort_order: number;
  currency: string;
  monthly_price_minor: number;
  yearly_price_minor: number;
  provider_plan_monthly: string | null;
  provider_plan_yearly: string | null;
  purchasable: boolean;
  features: string[];
};

export type SubscriptionStatus = "created" | "active" | "past_due" | "halted" | "paused" | "cancelled" | "completed";

export type Subscription = {
  id: string;
  org_id: string;
  provider: "razorpay" | "stripe" | "manual";
  provider_subscription_id: string | null;
  plan_id: string;
  billing_interval: "monthly" | "yearly";
  status: SubscriptionStatus;
  current_period_start: string | null;
  current_period_end: string | null;
  grace_ends_at: string | null;
  cancel_requested: boolean;
  /** A plan chosen to start when the present one ends (for people who do not pay by card). */
  next_provider_subscription_id: string | null;
  next_plan_id: string | null;
  next_billing_interval: "monthly" | "yearly" | null;
  next_confirmed: boolean;
  last_event_at: string | null;
  created_at: string;
  updated_at: string;
};

export type Invoice = {
  id: string;
  org_id: string;
  provider: string;
  provider_invoice_id: string;
  provider_payment_id: string | null;
  provider_subscription_id: string | null;
  amount_minor: number;
  currency: string;
  status: "issued" | "paid" | "failed" | "void";
  hosted_url: string | null;
  period_start: string | null;
  period_end: string | null;
  paid_at: string | null;
  created_at: string;
};

export type PlanLimit = { plan_id: string; key: string; value: number };

export type CreditLedgerEntry = {
  id: string;
  org_id: string;
  user_id: string | null;
  job_id: string | null;
  kind: "grant" | "reserve" | "adjust" | "release" | "expire";
  amount: number;
  ref: string | null;
  created_at: string;
};

export type AiUsage = {
  id: string;
  org_id: string;
  user_id: string | null;
  job_id: string | null;
  model: string;
  units: number;
  cost_usd: number;
  credits: number;
  created_at: string;
};

export type MediaKind = "logo" | "post-image" | "post-video" | "pdf" | "reference-image" | "brand-cover" | "brand-asset" | "blog-image" | "ticket-file" | "ticket-video";
export type MediaAsset = {
  id: string;
  /** The file name the person chose, for display only. */
  original_name?: string | null;
  org_id: string;
  brand_id: string | null;
  path: string;
  kind: MediaKind;
  content_type: string;
  size_bytes: number;
  width: number | null;
  height: number | null;
  sha256: string | null;
  created_by: string | null;
  created_at: string;
};

export type SocialPlatform = "instagram" | "facebook" | "linkedin" | "linkedin_page" | "youtube" | "x" | "tiktok" | "threads" | "pinterest";
export type SocialAccountStatus = "active" | "needs_reconnect" | "disconnected";
export type SocialAccount = {
  id: string;
  org_id: string;
  brand_id: string;
  provider: string;
  provider_account_id: string;
  platform: SocialPlatform;
  display_name: string;
  avatar_url: string | null;
  status: SocialAccountStatus;
  last_checked_at: string | null;
  connected_by: string | null;
  created_at: string;
  updated_at: string;
};

export type PostStatus = "draft" | "scheduled" | "publishing" | "published" | "failed" | "canceled";
export type ScheduledPost = {
  id: string;
  org_id: string;
  /** Set when the post was made from content: its text and files are copied from there by the database. */
  content_item_id: string | null;
  brand_id: string;
  social_account_id: string;
  caption: string;
  media: Json[];
  platform_options: Record<string, Json | undefined>;
  status: PostStatus;
  scheduled_for: string | null;
  locked_at: string | null;
  attempts: number;
  provider_post_id: string | null;
  post_url: string | null;
  published_at: string | null;
  last_error_code: string | null;
  last_error_message: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
};

/** Written by the server only. null = the platform did not report that number. */
export type PostAnalytics = {
  id: string;
  org_id: string;
  brand_id: string;
  social_account_id: string;
  scheduled_post_id: string;
  provider_post_id: string;
  platform: string;
  published_at: string;
  impressions: number | null;
  reach: number | null;
  likes: number | null;
  comments: number | null;
  shares: number | null;
  saves: number | null;
  video_views: number | null;
  clicks: number | null;
  engagement: number;
  engagement_rate: number | null;
  fetched_at: string;
  created_at: string;
  updated_at: string;
};

export type AnalyticsSyncState = {
  social_account_id: string;
  org_id: string;
  brand_id: string;
  status: "idle" | "running" | "ok" | "failed";
  last_started_at: string | null;
  last_synced_at: string | null;
  next_sync_at: string;
  requested_at: string | null;
  posts_synced: number;
  last_error: string | null;
  created_at: string;
  updated_at: string;
};

/** "none": listed because they commented; no keyword matched, so nothing is sent. */
export type LeadDmStatus = "none" | "pending" | "sending" | "sent" | "failed" | "expired";

export type CommentAutomation = {
  id: string;
  org_id: string;
  brand_id: string;
  social_account_id: string;
  /** null for a post that was added by its link rather than published from here. */
  scheduled_post_id: string | null;
  provider_post_id: string;
  post_url: string | null;
  post_caption: string | null;
  keywords: string[];
  close_matches: boolean;
  message: string;
  link_url: string | null;
  public_reply: string | null;
  enabled: boolean;
  paused_reason: string | null;
  sync_requested_at: string | null;
  sync_started_at: string | null;
  synced_at: string | null;
  sync_tried_at: string | null;
  sync_error: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
};

export type Lead = {
  id: string;
  org_id: string;
  brand_id: string;
  social_account_id: string;
  automation_id: string | null;
  scheduled_post_id: string | null;
  provider_post_id: string;
  provider_comment_id: string;
  commenter_id: string;
  commenter_username: string;
  comment_text: string;
  matched_keyword: string | null;
  commented_at: string;
  dm_status: LeadDmStatus;
  dm_error: string | null;
  dm_sent_at: string | null;
  dm_message_id: string | null;
  public_reply_status: "none" | "sent" | "failed";
  public_reply_id: string | null;
  attempts: number;
  next_attempt_at: string;
  claimed_at: string | null;
  created_at: string;
  updated_at: string;
};

export type PublishAttempt = {
  id: string;
  org_id: string;
  post_id: string;
  attempt_no: number;
  started_at: string;
  finished_at: string | null;
  outcome: "success" | "retryable_error" | "failed";
  error_code: string | null;
  error_message: string | null;
  provider_response: Json | null;
  created_at: string;
};

export type PostEdit = {
  id: string;
  org_id: string;
  post_id: string;
  edited_by: string | null;
  old_caption: string;
  new_caption: string;
  status: "applied" | "failed";
  created_at: string;
};

export type IntelligenceSectionKey = "website" | "instagram" | "facebook" | "linkedin" | "youtube" | "twitter" | "competitors" | "seo" | "audience";
export type IntelligenceReport = {
  id: string;
  org_id: string;
  brand_id: string;
  job_id: string | null;
  status: "pending" | "processing" | "completed" | "failed";
  sections: Partial<Record<IntelligenceSectionKey, string>>;
  full_report: string | null;
  /** What a trend scan should search for, written with the report. */
  search_topics: string[];
  /** The model that wrote it; null before people could choose. */
  ai_model: string | null;
  error_message: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
};

export type TrendRun = {
  id: string;
  org_id: string;
  brand_id: string;
  job_id: string | null;
  status: "pending" | "running" | "completed" | "partial" | "failed";
  sources_requested: string[];
  sources_completed: string[];
  source_status: Record<string, { ok: boolean; items?: number; reason?: string }>;
  /** The topics this scan searched for (from the intelligence report), and which report they came from. */
  search_topics: string[];
  intelligence_report_id: string | null;
  ai_summary: string | null;
  error_message: string | null;
  created_by: string | null;
  created_at: string;
  finished_at: string | null;
};

export type TrendSignal = {
  id: string;
  org_id: string;
  brand_id: string;
  run_id: string;
  source: string;
  topic: string;
  relevance_score: number;
  relevance_reason: string | null;
  url: string | null;
  meta: Record<string, Json | undefined>;
  created_at: string;
};

export type StrategyScope = "day" | "week" | "month";
export type StrategySectionKey =
  | "goal_plan"
  | "campaign_planning"
  | "weekly_content_strategy"
  | "content_pillars"
  | "platform_strategy"
  | "lead_generation_strategy"
  | "cta_strategy";
/** One post of a plan, as the plan lists it. The same post is a row of plan_posts, with the same id. */
export type CalendarItem = {
  id: string;
  scheduled_date: string | null;
  platform: string;
  content_type: string;
  title: string;
  hook?: string;
  pillar?: string;
  /** discover, consider or act. */
  stage?: string;
};
export type Strategy = {
  id: string;
  org_id: string;
  brand_id: string;
  job_id: string | null;
  status: "processing" | "completed" | "approved" | "failed";
  scope: StrategyScope;
  platform: string;
  content_type: string;
  /** What the person chose; empty when they left it to the AI. */
  goal: "" | "awareness" | "engagement" | "leads" | "sales";
  goal_target: number | null;
  /** The first day of the plan. Null for plans made before it was kept. */
  starts_on: string | null;
  source_signal_ids: string[];
  source_signals_snapshot: { id: string; source: string; topic: string }[];
  ai_summary: string | null;
  sections: Partial<Record<StrategySectionKey, Json>>;
  content_calendar: CalendarItem[];
  header_insights: Json | null;
  pillar_balance: Json | null;
  /** The model that wrote it; null before people could choose. */
  ai_model: string | null;
  error_detail: string | null;
  created_by: string | null;
  approved_at: string | null;
  created_at: string;
  updated_at: string;
};

/** One planned post. How far it is comes from the posts made for it (packages/shared/src/plan.ts). */
/** Making a plan's posts with one click: one row per plan. Written by the server only. */
export type PlanRun = {
  id: string;
  org_id: string;
  brand_id: string;
  strategy_id: string;
  status: "running" | "stopped" | "done";
  style_id: string;
  model: string;
  /** Why it stopped by itself. Null when a person stopped it. */
  stop_reason: string | null;
  told_at: string;
  created_by: string | null;
  created_at: string;
  updated_at: string;
};
/** The next plan made by itself: one row per brand. Written by the server only. */
export type PlanRepeat = {
  id: string;
  org_id: string;
  brand_id: string;
  status: "on" | "off";
  /** Why it turned itself off. Null when a person did. */
  stop_reason: string | null;
  scope: "week" | "month";
  next_start: string;
  start_day: number;
  goal: "" | "awareness" | "engagement" | "leads" | "sales";
  goal_target: number | null;
  ai: "fast" | "claude" | "gemini" | "openai";
  fresh_trends: boolean;
  trend_sources: string[];
  plan_credits: number;
  trend_credits: number;
  monthly_limit: number;
  make_now: boolean;
  on_since: string;
  created_by: string | null;
  created_at: string;
  updated_at: string;
};
/** What a person lets a connected AI app do. */
export type AiAppRights = "look" | "prepare" | "act";
/** The kinds of card Ask AI can show. */
type AskActionKind = "create_task" | "change_task" | "send_for_check" | "save_business" | "build_plan" | "make_posts" | "schedule_posts" | "repeat_plans";

/** A report, a trend scan and a plan made in one go. Written by the server only. */
/** A request on the Create screen: what was asked, the ideas, and the post made from one of them. */
export type CreateDraft = {
  id: string;
  org_id: string;
  brand_id: string;
  status: "thinking" | "ready" | "making" | "done" | "failed";
  ask: string;
  notes: string[];
  source_kind: "topic" | "trend" | "strategy" | "post";
  signal_id: string | null;
  plan_post_id: string | null;
  source_post_id: string | null;
  platforms: StudioPlatform[];
  formats: ("picture" | "slides" | "video" | "motion")[];
  /** "brand", "own", or a look from the gallery or a saved one. */
  style_id: string;
  look_text: string | null;
  file_path: string | null;
  file_name: string | null;
  file_kind: "picture" | "pdf" | null;
  file_use: "look" | "show";
  ideas: { format: "picture" | "slides" | "video" | "motion"; videoType?: string; title: string; what: string; opening: string; look: string; slides: number | null }[];
  question: { text: string; answers: string[] } | null;
  material: string | null;
  /** The conversation it belongs to (the first draft's id), who was talked to, and how it was asked for. */
  thread_id: string | null;
  agent: "post" | "picture" | "carousel" | "video";
  skill: string | null;
  ai: "fast" | "claude" | "gemini" | "openai";
  title: string | null;
  pinned: boolean;
  picked: number | null;
  settings: { model?: string; aspect_ratio?: StudioAspectRatio; variant_count?: number; slide_count?: number; also?: Json; scenes?: number; seconds?: number; voiceover?: boolean; music?: boolean; estimate_usd?: number; design?: "headline" | "picture" | "list" };
  studio_job_id: string | null;
  carousel_job_id: string | null;
  video_job_id: string | null;
  job_id: string | null;
  sent_at: string | null;
  tries: number;
  error_message: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
};

export type PlanBuild = {
  id: string;
  org_id: string;
  brand_id: string;
  want_report: boolean;
  want_trends: boolean;
  want_plan: boolean;
  scope: "day" | "week" | "month";
  starts_on: string;
  goal: "" | "awareness" | "engagement" | "leads" | "sales";
  goal_target: number | null;
  ai: "fast" | "claude" | "gemini" | "openai";
  trend_sources: string[];
  state: "report" | "trends" | "writing" | "done" | "failed";
  message: string | null;
  report_job_id: string | null;
  trend_job_id: string | null;
  plan_job_id: string | null;
  strategy_id: string | null;
  sent_at: string | null;
  created_by: string | null;
  created_at: string;
  finished_at: string | null;
};
/** One time it was made, skipped or failed. */
export type PlanRepeatRun = {
  id: string;
  org_id: string;
  repeat_id: string;
  starts_on: string;
  state: "trends" | "writing" | "done" | "failed" | "skipped";
  message: string | null;
  trend_job_id: string | null;
  plan_job_id: string | null;
  strategy_id: string | null;
  sent_at: string | null;
  tries: number;
  created_at: string;
  finished_at: string | null;
};
export type PlanRunPostRow = {
  id: string;
  org_id: string;
  run_id: string;
  plan_post_id: string;
  kind: "picture" | "carousel" | "video";
  platform: StudioPlatform;
  aspect_ratio: StudioAspectRatio;
  make_on: string;
  credits: number;
  state: "waiting" | "making" | "done" | "failed";
  error_message: string | null;
  studio_job_id: string | null;
  carousel_job_id: string | null;
  video_job_id: string | null;
  job_id: string | null;
  sent_at: string | null;
  tries: number;
  finished_at: string | null;
  created_at: string;
};
export type PlanPost = {
  id: string;
  org_id: string;
  brand_id: string;
  strategy_id: string;
  position: number;
  title: string;
  platform: string;
  content_type: string;
  scheduled_date: string | null;
  hook: string | null;
  pillar: string | null;
  stage: string | null;
  created_at: string;
  updated_at: string;
};

export type CompetitorCandidate = {
  id: string;
  org_id: string;
  brand_id: string;
  job_id: string | null;
  name: string;
  website_url: string | null;
  reason: string | null;
  evidence_url: string | null;
  status: "suggested" | "accepted" | "rejected";
  decided_at: string | null;
  created_at: string;
};

// ---- P07a: content studio ----------------------------------------------------------------------
export type StudioPlatform = "instagram" | "linkedin" | "facebook" | "x" | "youtube";
export type StudioAspectRatio = "1:1" | "4:5" | "9:16" | "16:9" | "3:2" | "2:3";
export type StudioJobStatus = "drafting" | "draft_ready" | "generating" | "done" | "failed";

/** One stored image: the branded copy (`path`), the original (`raw_path`) and a small preview (`thumb_path`). */
export type StudioOutput = {
  path: string;
  raw_path: string;
  thumb_path: string;
  width: number;
  height: number;
  stamped: boolean;
  /** The same picture cut to the shapes of the other platforms. */
  fits?: Partial<Record<StudioAspectRatio, { path: string; thumb_path: string; width: number; height: number }>>;
};

/** A post's words for another platform (same shape as PlatformVersion in packages/shared). */
export type PostVersion = {
  platform: StudioPlatform;
  aspect_ratio?: StudioAspectRatio;
  hook?: string;
  body?: string;
  hashtags?: string[];
  cta?: string;
  content_item_id?: string | null;
};

/** One earlier version of a post's words (same shape as EarlierWords in packages/shared). */
export type EarlierPostWords = { copy: StudioCopy; versions: PostVersion[]; outline?: Json[]; note: string; at: string };

export type StudioCopy = { hook?: string; body?: string; hashtags?: string[]; cta?: string };

export type StudioSlide = {
  idx: number;
  title: string;
  caption: string;
  subject: string;
  image_prompt: string;
  status: "pending" | "generating" | "done" | "failed";
  error?: string | null;
  output?: StudioOutput | null;
};

export type StudioJob = {
  /** Earlier versions of the words, the newest last. */
  history?: EarlierPostWords[];
  /** Changed since it was last saved to Creative Review. */
  unsaved?: boolean;
  id: string;
  org_id: string;
  brand_id: string;
  job_id: string | null;
  status: StudioJobStatus;
  post_type: "single" | "carousel";
  source_kind: "topic" | "trend" | "strategy";
  source_ref: { signal_id?: string; strategy_id?: string; calendar_index?: number };
  topic: string;
  platform: StudioPlatform;
  aspect_ratio: StudioAspectRatio;
  style_id: string;
  model: string;
  variant_count: number;
  slide_count: number | null;
  reference_media_path: string | null;
  /** What that picture is: the look to copy, or the thing to show. */
  reference_use: "look" | "show";
  copy: StudioCopy;
  /** The other platforms it is made for. */
  versions: PostVersion[];
  /** With style_id "own": what was typed about the look, and the art direction made of it. */
  look: { text?: string; direction?: string; avoid?: string; renders_text?: boolean; brand_colours?: boolean };
  /** Designed posts: the layout, and the words set on the artwork. Null: the picture has no words of ours. */
  design: { layout: string; eyebrow?: string; headline?: string; accent?: string; subline?: string; points?: string[]; button?: string } | null;
  subject: string | null;
  poster_line: string | null;
  image_prompt: string | null;
  slides: StudioSlide[];
  outputs: StudioOutput[];
  /** The planned post it is made for, if any. */
  plan_post_id: string | null;
  content_item_id: string | null;
  error_message: string | null;
  cost_credits: number;
  /** Set when the row belongs to a weekly batch. */
  batch_id: string | null;
  /** Batch items only: 'images' = brief, picture, save; 'caption' = brief, save (no picture). */
  auto_mode: "images" | "caption" | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
};

export type CarouselJob = {
  /** Earlier versions of the words, the newest last. */
  history?: EarlierPostWords[];
  /** Changed since it was last saved to Creative Review. */
  unsaved?: boolean;
  id: string;
  org_id: string;
  brand_id: string;
  job_id: string | null;
  status: "drafting" | "draft_ready" | "rendering" | "done" | "failed";
  source_kind: "topic" | "trend" | "strategy";
  source_ref: { signal_id?: string; strategy_id?: string; calendar_index?: number };
  topic: string;
  platform: StudioPlatform;
  aspect_ratio: "4:5" | "1:1";
  slide_count: number;
  /** The slides; shape in packages/shared/src/carousel.ts (CarouselSlide). */
  outline: Json[];
  copy: { body?: string; hashtags?: string[] };
  /** The other platforms it is made for. */
  versions: PostVersion[];
  exports: ("png" | "pdf" | "mp4")[];
  outputs: { slides?: { idx: number; png_path: string; thumb_path: string; mp4_path?: string }[]; pdf_path?: string };
  progress: { done?: number; total?: number; stage?: string };
  /** The planned post it is made for, if any. */
  plan_post_id: string | null;
  content_item_id: string | null;
  error_message: string | null;
  cost_credits: number;
  created_by: string | null;
  created_at: string;
  updated_at: string;
};

export type VideoShot = {
  idx: number;
  seconds: 4 | 6 | 8;
  /** What the camera sees (editable). */
  scene: string;
  prompt: string;
  negative: string;
  on_screen_text: string;
  status: "pending" | "generating" | "done" | "failed";
  clip_path?: string | null;
  previous_clip_path?: string | null;
  cost_usd?: number | null;
  error?: string | null;
  started_at?: string | null;
};

export type VideoJob = {
  id: string;
  org_id: string;
  brand_id: string;
  job_id: string | null;
  status: "drafting" | "draft_ready" | "generating" | "done" | "failed";
  mode: "motion" | "clips";
  video_type: string;
  topic: string;
  platform: StudioPlatform;
  aspect_ratio: "9:16" | "16:9" | "4:5" | "1:1";
  engine: "gemini-omni-1.2-flash" | null;
  resolution: "720p" | "1080p" | "4k" | null;
  carousel_job_id: string | null;
  shots: VideoShot[];
  copy: { title?: string; body?: string; hashtags?: string[] };
  /** The other platforms it is made for. */
  versions: PostVersion[];
  voiceover: boolean;
  voice_id: string | null;
  voice_script: string | null;
  music: boolean;
  music_prompt: string | null;
  audio: { voice_path?: string; music_path?: string; previous_voice_path?: string; previous_music_path?: string };
  outputs: { video_path?: string; thumb_path?: string; seconds?: number; width?: number; height?: number };
  progress: { done?: number; total?: number; stage?: string };
  estimated_usd: number;
  cost_usd: number;
  cost_credits: number;
  /** The planned post it is made for, if any. */
  plan_post_id: string | null;
  content_item_id: string | null;
  error_message: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
};

export type ContentBatch = {
  id: string;
  org_id: string;
  brand_id: string;
  strategy_id: string | null;
  mode: "images" | "caption";
  style_id: string;
  model: string;
  item_count: number;
  skipped: { calendar_index: number; title: string; reason: string }[];
  estimated_credits: number;
  created_by: string | null;
  created_at: string;
};

export type BlogPostStatus = "draft" | "in_review" | "approved" | "sent_back";
export type BlogPost = {
  id: string;
  org_id: string;
  brand_id: string;
  title: string;
  slug: string;
  category: string;
  author_name: string;
  excerpt: string;
  meta_title: string;
  meta_description: string;
  cover_asset_id: string | null;
  cover_alt: string;
  /** Plain blocks (packages/shared/src/blog.ts), never HTML. */
  body: Json;
  faqs: Json;
  cta: Json;
  template: "classic" | "magazine" | "minimal" | "bold";
  theme: "light" | "dark";
  status: BlogPostStatus;
  /** Goes up with every change to the writing; an approval names the version that was read. */
  version: number;
  /** The job that wrote the first draft, when the AI did. */
  draft_job_id: string | null;
  submitted_by: string | null;
  submitted_at: string | null;
  submit_note: string | null;
  decided_by: string | null;
  decided_at: string | null;
  decision_note: string | null;
  created_by: string | null;
  edited_by: string | null;
  created_at: string;
  updated_at: string;
};

/** A connected website. The login name and the password are not readable from the app. */
export type BlogSite = {
  id: string;
  org_id: string;
  brand_id: string;
  kind: "wordpress" | "webflow" | "custom";
  name: string;
  url: string;
  api_url: string;
  admin_url: string;
  account_name: string;
  status: "active" | "needs_reconnect" | "disconnected";
  /** Where posts go on that website. For Webflow: site, collection and fields (packages/shared/src/webflow-fields.ts). */
  settings: Json;
  /** A custom website: when it last asked for its posts. */
  last_read_at: string | null;
  connected_by: string | null;
  created_at: string;
  updated_at: string;
};

/** What is known to be on a website for one post. `version` is null until the website confirmed for the first time. */
export type BlogPublication = {
  id: string;
  org_id: string;
  brand_id: string;
  post_id: string;
  site_id: string;
  remote_id: string | null;
  remote_url: string | null;
  remote_status: "live" | "draft" | null;
  version: number | null;
  media: Json;
  /** A custom website only: the approved copy it reads, and that copy's address name. */
  live: Json | null;
  live_slug: string | null;
  sending_job: string | null;
  published_by: string | null;
  published_at: string | null;
  created_at: string;
  updated_at: string;
};

/** The AI's advice on a brand's recent posts. Written by the server only. */
export type AnalyticsInsight = {
  id: string;
  org_id: string;
  brand_id: string;
  job_id: string | null;
  posts_analyzed: number;
  period_from: string;
  period_to: string;
  content: Json;
  created_by: string | null;
  created_at: string;
};

/** A task on the team board. Read only for people: every change goes through a board_* function. */
export type Ticket = {
  /** Client View (migration 68). */
  client_hidden: boolean;
  client_state: "awaiting" | "changes" | "approved" | null;
  client_version_id: string | null;
  client_brief_by: string | null;
  client_brief_text: string | null;
  id: string;
  org_id: string;
  brand_id: string | null;
  number: number;
  title: string;
  description: string;
  type: "task" | "design" | "copy" | "video" | "blog" | "bug";
  priority: "highest" | "high" | "medium" | "low" | "lowest";
  status: "backlog" | "not_started" | "in_progress" | "selected" | "in_review" | "on_hold" | "done";
  position: number;
  reporter_id: string | null;
  assignee_id: string | null;
  reviewer_id: string | null;
  due_date: string | null;
  submitted_at: string | null;
  accepted_at: string | null;
  rejection_note: string | null;
  created_at: string;
  updated_at: string;
  project_id: string | null;
  format: string | null;
  size: string | null;
  source: "app" | "whatsapp" | "email" | "call" | "meeting" | "other" | null;
  parent_id: string | null;
  estimate_minutes: number | null;
  logged_minutes: number;
  progress: number;
  start_date: string | null;
  delivered_at: string | null;
  delivered_by: string | null;
  content_item_id: string | null;
};
export type Project = {
  id: string;
  org_id: string;
  brand_id: string | null;
  name: string;
  brief: string;
  goals: string;
  status: "active" | "on_hold" | "done" | "archived";
  lead_id: string | null;
  team_id: string | null;
  start_date: string | null;
  due_date: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
};
export type TicketComment = { id: string; org_id: string; ticket_id: string; author_id: string | null; body: string; mentions: string[]; created_at: string; version_id: string | null; client_visible: boolean; client_id: string | null };
export type TicketVersionRow = {
  sent_to_client_at: string | null;
  client_decision: "approved" | "changes" | null;
  client_note: string | null;
  id: string;
  org_id: string;
  ticket_id: string;
  number: number;
  note: string;
  created_by: string | null;
  created_at: string;
  decision: "accepted" | "sent_back" | null;
  decision_note: string | null;
  decided_by: string | null;
  decided_at: string | null;
};
export type ContentMediaHistory = { id: string; org_id: string; content_item_id: string; number: number; position: number; kind: "image" | "video" | "pdf"; path: string; replaced_at: string };
export type TicketActivity = { id: string; org_id: string; ticket_id: string; actor_id: string | null; action: string; detail: Json; created_at: string };
export type TicketTime = {
  id: string;
  org_id: string;
  ticket_id: string;
  user_id: string | null;
  minutes: number;
  day: string;
  note: string;
  created_at: string;
};

export type TicketAttachment = {
  id: string;
  org_id: string;
  ticket_id: string;
  path: string | null;
  link_url: string | null;
  name: string;
  content_type: string | null;
  size_bytes: number | null;
  uploaded_by: string | null;
  created_at: string;
  version_id: string | null;
};

export type ContentItemStatus = "draft" | "ready" | "in_review" | "approved" | "rejected" | "scheduled" | "published" | "archived";
export type ContentItem = {
  id: string;
  org_id: string;
  brand_id: string;
  type: "image" | "carousel" | "caption" | "video";
  status: ContentItemStatus;
  platform: StudioPlatform | null;
  title: string | null;
  body: string | null;
  hashtags: string[];
  cta: string | null;
  metadata: Record<string, unknown>;
  studio_job_id: string | null;
  carousel_job_id: string | null;
  video_job_id: string | null;
  /** The planned post it was made for, if any. */
  plan_post_id: string | null;
  /** The post this is a version of, for another platform. */
  version_of: string | null;
  submitted_by: string | null;
  reviewer_id: string | null;
  revision_count: number;
  created_by: string | null;
  /** The last person to change the post. Under maker-checker neither they nor the creator may approve it. */
  edited_by: string | null;
  created_at: string;
  updated_at: string;
  /** Set when approved; cleared by any change or by going back into drafting or review. */
  approved_at: string | null;
  /** Studio posts keep their opening line in `title`; elsewhere the title is only a label. */
  title_in_caption: boolean;
  /** Computed by the database, present only when selected: the exact text Publishing sends. */
  post_caption?: string | null;
};

export type ContentItemMedia = {
  id: string;
  org_id: string;
  content_item_id: string;
  position: number;
  kind: "image" | "video" | "pdf";
  path: string;
  thumb_path: string | null;
  width: number | null;
  height: number | null;
  created_at: string;
};

export type StylePreset = {
  id: string;
  org_id: string;
  style_key: string;
  label: string;
  direction: string;
  avoid: string;
  default_ratio: StudioAspectRatio;
  renders_text: boolean;
  brand_colours: boolean;
  /** A small picture made with the look. */
  example_path: string | null;
  enabled: boolean;
  created_by: string | null;
  created_at: string;
  updated_at: string;
};

export type TrendWatchStatus = "active" | "paused" | "budget_paused";
export type TrendWatch = {
  id: string;
  org_id: string;
  brand_id: string;
  name: string;
  description: string | null;
  keywords: string[];
  excludes: string[];
  sources: string[];
  rss_feeds: string[];
  region: string;
  lookback_hours: number;
  relevance_threshold: number;
  frequency_minutes: 30 | 60 | 120 | 240 | 720 | 1440;
  monthly_budget_credits: number;
  status: TrendWatchStatus;
  spent_credits_month: number;
  month_key: string;
  next_run_at: string;
  last_run_at: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
};

export type TrendWatchRun = {
  id: string;
  org_id: string;
  watch_id: string;
  job_id: string | null;
  status: "running" | "done" | "failed" | "skipped";
  trigger: "schedule" | "manual";
  source_status: Record<string, { ok: boolean; items?: number; reason?: string }>;
  found: number;
  new_items: number;
  kept: number;
  alerts: number;
  credits_spent: number;
  error_message: string | null;
  started_at: string;
  finished_at: string | null;
};

export type TrendEvent = {
  id: string;
  org_id: string;
  brand_id: string;
  watch_id: string;
  kind: "story" | "spike";
  title: string;
  summary: string | null;
  primary_url: string | null;
  source_count: number;
  relevance_score: number;
  sentiment: "positive" | "negative" | "neutral" | "mixed";
  positive_aspects: string | null;
  negative_aspects: string | null;
  importance: "low" | "medium" | "high";
  topic: string | null;
  why_it_matters: string | null;
  is_alert: boolean;
  embedding: number[];
  first_seen_at: string;
  last_seen_at: string;
  created_at: string;
};

export type TrendRule = {
  id: string;
  org_id: string;
  watch_id: string | null;
  name: string;
  min_relevance: number;
  min_importance: "low" | "medium" | "high";
  sentiments: string[];
  channel: "in_app" | "slack" | "webhook";
  target: string | null;
  digest: "immediate" | "daily" | "weekly";
  enabled: boolean;
  created_by: string | null;
  created_at: string;
};

export type NotificationRow = {
  id: string;
  org_id: string;
  user_id: string;
  type: string;
  title: string;
  body: string | null;
  link: string | null;
  read_at: string | null;
  in_app: boolean;
  email_state: "none" | "pending" | "sending" | "sent" | "failed" | "skipped";
  email_detail: string | null;
  emailed_at: string | null;
  created_at: string;
};

export type ReviewRequest = {
  id: string;
  org_id: string;
  content_item_id: string;
  submitted_by: string | null;
  reviewer_id: string | null;
  status: "pending" | "approved" | "sent_back" | "cancelled";
  note: string | null;
  decision_note: string | null;
  decided_by: string | null;
  decided_at: string | null;
  created_at: string;
  step: number;
  steps: number;
  step_name: string | null;
  round_id: string;
};

export type ContentComment = {
  id: string;
  org_id: string;
  content_item_id: string;
  parent_id: string | null;
  author_id: string | null;
  body: string;
  mentions: string[];
  created_at: string;
};

export type ContentActivity = {
  id: string;
  org_id: string;
  content_item_id: string;
  actor_id: string | null;
  kind: "submitted" | "approved" | "sent_back" | "cancelled" | "comment" | "revised" | "attached" | "reopened";
  note: string | null;
  created_at: string;
};

export type ContentAttachment = {
  id: string;
  org_id: string;
  content_item_id: string;
  /** A file in our storage, or null when this attachment is a link. */
  path: string | null;
  /** An https link, or null when this attachment is a file. */
  link_url: string | null;
  name: string;
  content_type: string | null;
  size_bytes: number | null;
  uploaded_by: string | null;
  created_at: string;
};

export type NotificationPrefRow = {
  org_id: string;
  user_id: string;
  type: string;
  in_app: boolean;
  email: boolean;
  updated_at: string;
};

export type Database = {
  public: {
    Tables: {
      custom_roles: {
        Row: { id: string; org_id: string; name: string; description: string; base_role: OrgRole; levels: Json; created_by: string | null; created_at: string; updated_at: string };
        Insert: never;
        Update: never;
        Relationships: [];
      };
      approval_steps: {
        Row: { id: string; org_id: string; position: number; name: string; user_id: string | null; team_id: string | null; custom_role_id: string | null; role: OrgRole | null; created_at: string };
        Insert: never;
        Update: never;
        Relationships: [];
      };
      teams: {
        Row: { id: string; org_id: string; name: string; description: string; created_by: string | null; created_at: string; updated_at: string };
        Insert: { org_id: string; name: string; description?: string };
        Update: { name?: string; description?: string; updated_at?: string };
        Relationships: [];
      };
      team_members: {
        Row: { id: string; org_id: string; team_id: string; user_id: string; created_at: string };
        Insert: { org_id: string; team_id: string; user_id: string };
        Update: never;
        Relationships: [];
      };
      organizations: {
        /** The two switches are changed only through set_workspace_pause. */
        Row: Organization & { ai_paused: boolean; publishing_paused: boolean; team_size: string | null; org_kind: string | null };
        Insert: {
          id?: string;
          name: string;
          slug: string;
          plan_id?: string;
          status?: OrgStatus;
          trial_ends_at?: string | null;
          created_by: string;
          onboarding_state?: Json | OnboardingState;
          team_size?: string | null;
          org_kind?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          team_size?: string | null;
          org_kind?: string | null;
          id?: string;
          name?: string;
          slug?: string;
          plan_id?: string;
          status?: OrgStatus;
          trial_ends_at?: string | null;
          created_by?: string;
          onboarding_state?: Json | OnboardingState;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      profiles: {
        Row: Profile;
        Insert: {
          id: string;
          full_name?: string | null;
          avatar_url?: string | null;
          email?: string | null;
          email_notifications?: boolean;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          full_name?: string | null;
          avatar_url?: string | null;
          email?: string | null;
          email_notifications?: boolean;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      memberships: {
        Row: Membership & { last_active_at: string | null; custom_role_id: string | null };
        Insert: {
          org_id: string;
          user_id: string;
          role: OrgRole;
          status?: MembershipStatus;
          monthly_credit_cap?: number | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          org_id?: string;
          user_id?: string;
          role?: OrgRole;
          status?: MembershipStatus;
          monthly_credit_cap?: number | null;
          custom_role_id?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      feature_access: {
        Row: FeatureAccess;
        Insert: {
          org_id: string;
          user_id: string;
          feature: string;
          level: FeatureLevel;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          org_id?: string;
          user_id?: string;
          feature?: string;
          level?: FeatureLevel;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      brands: {
        Row: Brand;
        Insert: {
          id?: string;
          org_id: string;
          name: string;
          status?: "active" | "archived";
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          org_id?: string;
          name?: string;
          status?: "active" | "archived";
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      invitations: {
        Row: Invitation & { custom_role_id: string | null };
        Insert: {
          id?: string;
          org_id: string;
          email: string;
          role: OrgRole;
          token_hash: string;
          invited_by: string;
          custom_role_id?: string | null;
          expires_at?: string;
          accepted_at?: string | null;
          created_at?: string;
        };
        Update: {
          id?: string;
          org_id?: string;
          email?: string;
          role?: OrgRole;
          token_hash?: string;
          invited_by?: string;
          expires_at?: string;
          accepted_at?: string | null;
          created_at?: string;
        };
        Relationships: [];
      };
      audit_log: {
        Row: AuditLog;
        Insert: {
          id?: string;
          org_id?: string | null;
          org_slug: string;
          actor_id?: string | null;
          action: string;
          target_type?: string | null;
          target_id?: string | null;
          metadata?: Json;
          ip?: string | null;
          created_at?: string;
        };
        Update: never;
        Relationships: [];
      };
      brand_profiles: {
        Row: BrandProfile;
        Insert: {
          id?: string;
          org_id: string;
          brand_id: string;
          tagline?: string | null;
          industry?: string | null;
          description?: string | null;
          products_services?: string | null;
          target_audience?: string | null;
          goals?: string | null;
          website_url?: string | null;
          contact_email?: string | null;
          contact_phone?: string | null;
          social_urls?: Record<string, string>;
          service_areas?: string[];
          only_cite_approved_facts?: boolean;
          brand_guidelines?: string | null;
          brand_voice_summary?: string | null;
          target_platforms?: string[];
          contact_address?: string | null;
          operating_hours?: string | null;
          additional_notes?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          org_id?: string;
          brand_id?: string;
          tagline?: string | null;
          industry?: string | null;
          description?: string | null;
          products_services?: string | null;
          target_audience?: string | null;
          goals?: string | null;
          website_url?: string | null;
          contact_email?: string | null;
          contact_phone?: string | null;
          social_urls?: Record<string, string>;
          service_areas?: string[];
          only_cite_approved_facts?: boolean;
          brand_guidelines?: string | null;
          brand_voice_summary?: string | null;
          target_platforms?: string[];
          contact_address?: string | null;
          operating_hours?: string | null;
          additional_notes?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      brand_kits: {
        Row: BrandKit;
        Insert: {
          id?: string;
          org_id: string;
          brand_id: string;
          logo_url?: string | null;
          logo_dark_url?: string | null;
          cover_url?: string | null;
          colors?: {
            primary: string;
            secondary: string;
            accent: string;
            background: string;
            text: string;
            [key: string]: string;
          };
          fonts?: {
            heading: string;
            body: string;
            [key: string]: string;
          };
          image_style_notes?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          org_id?: string;
          brand_id?: string;
          logo_url?: string | null;
          logo_dark_url?: string | null;
          cover_url?: string | null;
          colors?: {
            primary: string;
            secondary: string;
            accent: string;
            background: string;
            text: string;
            [key: string]: string;
          };
          fonts?: {
            heading: string;
            body: string;
            [key: string]: string;
          };
          image_style_notes?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      brand_voice: {
        Row: BrandVoice;
        Insert: {
          id?: string;
          org_id: string;
          brand_id: string;
          tone_words?: string[];
          do_examples?: string | null;
          dont_examples?: string | null;
          banned_words?: string[];
          approved_ctas?: string[];
          preferred_hashtags?: string[];
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          org_id?: string;
          brand_id?: string;
          tone_words?: string[];
          do_examples?: string | null;
          dont_examples?: string | null;
          banned_words?: string[];
          approved_ctas?: string[];
          preferred_hashtags?: string[];
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      brand_facts: {
        Row: BrandFact;
        Insert: {
          id?: string;
          org_id: string;
          brand_id: string;
          statement: string;
          source?: string | null;
          approved?: boolean;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          org_id?: string;
          brand_id?: string;
          statement?: string;
          source?: string | null;
          approved?: boolean;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      brand_pillars: {
        Row: BrandPillar;
        Insert: {
          id?: string;
          org_id: string;
          brand_id: string;
          name: string;
          description?: string | null;
          target_share_pct?: number;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          org_id?: string;
          brand_id?: string;
          name?: string;
          description?: string | null;
          target_share_pct?: number;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      competitors: {
        Row: Competitor;
        Insert: {
          id?: string;
          org_id: string;
          brand_id: string;
          name: string;
          website_url?: string | null;
          social_handles?: Record<string, string>;
          notes?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          org_id?: string;
          brand_id?: string;
          name?: string;
          website_url?: string | null;
          social_handles?: Record<string, string>;
          notes?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      jobs: {
        Row: Job;
        Insert: {
          id?: string;
          org_id: string;
          brand_id?: string | null;
          kind: string;
          status?: JobStatus;
          progress?: Job["progress"];
          input_ref?: Json | null;
          output_ref?: Json | null;
          error_code?: string | null;
          error_message?: string | null;
          cost_credits?: number;
          created_by?: string | null;
          heartbeat_at?: string | null;
          created_at?: string;
          started_at?: string | null;
          finished_at?: string | null;
        };
        Update: Partial<Job>;
        Relationships: [];
      };
      credit_ledger: {
        Row: CreditLedgerEntry;
        Insert: Omit<CreditLedgerEntry, "id" | "created_at"> & { id?: string; created_at?: string };
        Update: Partial<CreditLedgerEntry>;
        Relationships: [];
      };
      plans: {
        Row: Plan;
        Insert: never;
        Update: never;
        Relationships: [];
      };
      subscriptions: {
        Row: Subscription;
        Insert: never;
        Update: never;
        Relationships: [];
      };
      invoices: {
        Row: Invoice;
        Insert: never;
        Update: never;
        Relationships: [];
      };
      data_exports: {
        Row: { id: string; org_id: string; requested_by: string | null; job_id: string | null; status: "pending" | "ready" | "expired"; object_key: string | null; size_bytes: number | null; table_counts: Json; expires_at: string | null; created_at: string; finished_at: string | null };
        Insert: never;
        Update: never;
        Relationships: [];
      };
      support_conversations: {
        Row: { id: string; org_id: string; user_id: string; created_at: string; last_message_at: string };
        Insert: never;
        Update: never;
        Relationships: [];
      };
      ai_chats: {
        Row: { id: string; org_id: string; user_id: string; brand_id: string | null; project_id: string | null; title: string; model: string; level: "low" | "medium" | "high" | "xhigh"; pinned: boolean; created_at: string; last_message_at: string };
        Insert: never;
        Update: never;
        Relationships: [];
      };
      ai_chat_messages: {
        /** cost and token columns exist but only the server can read them */
        Row: { id: string; org_id: string; chat_id: string; user_id: string; seq: number; role: "user" | "assistant"; status: "pending" | "done" | "failed" | "stopped"; body: string; model: string | null; level: string | null; lookups: Json; problem: string | null; stop_requested: boolean; credits: number; created_at: string };
        Insert: never;
        Update: never;
        Relationships: [];
      };
      ai_chat_files: {
        Row: { id: string; org_id: string; chat_id: string; message_id: string; user_id: string; path: string; name: string; content_type: string; size_bytes: number; created_at: string };
        Insert: never;
        Update: never;
        Relationships: [];
      };
      task_rules: {
        Row: { org_id: string; overdue_on: boolean; overdue_repeat_days: number; overdue_tell_leads: boolean; sendback_on: boolean; sendback_due_days: number; updated_by: string | null; updated_at: string };
        Insert: never;
        Update: never;
        Relationships: [];
      };
      task_rule_runs: {
        Row: { id: string; org_id: string; rule: "overdue" | "sent_back"; ticket_id: string; day: string; due_date: string | null; person_id: string | null; made_ticket_id: string | null; created_at: string };
        Insert: never;
        Update: never;
        Relationships: [];
      };
      client_people: {
        /** token_hash is not readable by anyone signed in */
        Row: { id: string; org_id: string; email: string; name: string; user_id: string | null; invited_by: string | null; accepted_at: string | null; removed_at: string | null; token_expires_at: string | null; created_at: string };
        Insert: never;
        Update: never;
        Relationships: [];
      };
      client_projects: {
        Row: { org_id: string; client_id: string; project_id: string; created_at: string };
        Insert: never;
        Update: never;
        Relationships: [];
      };
      board_views: {
        Row: { id: string; org_id: string; user_id: string; name: string; settings: Record<string, unknown>; created_at: string; updated_at: string };
        Insert: never;
        Update: never;
        Relationships: [];
      };
      ai_chat_actions: {
        Row: { id: string; org_id: string; chat_id: string | null; message_id: string | null; user_id: string; seq: number; kind: AskActionKind; params: Record<string, unknown>; show: Record<string, unknown>; status: "pending" | "running" | "done" | "dismissed"; ticket_number: number | null; result: { text: string; href?: string; say?: string; build?: string } | null; claimed_at: string | null; created_at: string; decided_at: string | null; connection_id: string | null; app_name: string | null; by_app: boolean };
        Insert: never;
        /** server only */
        Update: { by_app?: boolean };
        Relationships: [];
      };
      ai_app_connections: {
        /** session and client columns exist but only the server can read them */
        Row: { id: string; org_id: string; user_id: string; app_name: string; app_host: string; rights: AiAppRights; connected_at: string | null; last_used_at: string | null; created_at: string };
        Insert: never;
        Update: never;
        Relationships: [];
      };
      ai_chat_settings: {
        Row: { org_id: string; models: string[] | null; apps_on: boolean; updated_at: string };
        Insert: never;
        Update: never;
        Relationships: [];
      };
      support_messages: {
        /** cost and token columns exist but only the server can read them */
        Row: { id: string; org_id: string; conversation_id: string; user_id: string; seq: number; role: "user" | "assistant"; status: "pending" | "done" | "failed"; body: string; screens: string[]; helpful: boolean | null; created_at: string };
        Insert: never;
        Update: never;
        Relationships: [];
      };
      support_requests: {
        Row: { id: string; org_id: string; user_id: string; conversation_id: string | null; kind: "contact" | "feedback"; email: string; message: string; created_at: string };
        Insert: never;
        Update: never;
        Relationships: [];
      };
      billing_events: {
        Row: { id: string; org_id: string; provider: string; event_id: string; event_type: string; provider_subscription_id: string | null; status: string | null; event_at: string; outcome: string; detail: string | null; created_at: string };
        Insert: never;
        Update: never;
        Relationships: [];
      };
      ai_usage: {
        Row: AiUsage;
        Insert: Omit<AiUsage, "id" | "created_at"> & { id?: string; created_at?: string };
        Update: Partial<AiUsage>;
        Relationships: [];
      };
      media_assets: {
        Row: MediaAsset;
        Insert: Omit<MediaAsset, "id" | "created_at" | "brand_id" | "width" | "height" | "sha256" | "created_by"> & {
          id?: string;
          created_at?: string;
          brand_id?: string | null;
          width?: number | null;
          height?: number | null;
          sha256?: string | null;
          created_by?: string | null;
        };
        Update: Partial<MediaAsset>;
        Relationships: [];
      };
      ai_cost_table: {
        Row: { model: string; provider: string; capability: string; unit: string; usd_per_unit: number; active: boolean; updated_at: string };
        Insert: { model: string; provider: string; capability: string; unit: string; usd_per_unit: number; active?: boolean };
        Update: { usd_per_unit?: number; active?: boolean };
        Relationships: [];
      };
      webhook_receipts: {
        Row: { id: string; provider: string; event_id: string; received_at: string };
        Insert: { provider: string; event_id: string };
        Update: Record<string, never>;
        Relationships: [];
      };
      social_accounts: {
        Row: SocialAccount;
        Insert: Omit<SocialAccount, "id" | "created_at" | "updated_at" | "avatar_url" | "status" | "last_checked_at" | "connected_by"> & {
          id?: string;
          avatar_url?: string | null;
          status?: SocialAccountStatus;
          last_checked_at?: string | null;
          connected_by?: string | null;
        };
        Update: Partial<SocialAccount>;
        Relationships: [];
      };
      scheduled_posts: {
        Row: ScheduledPost;
        Insert: {
          id?: string;
          org_id: string;
          brand_id: string;
          social_account_id: string;
          content_item_id?: string | null;
          caption?: string;
          media?: Json[];
          platform_options?: Record<string, Json | undefined>;
          status?: "draft" | "scheduled";
          scheduled_for?: string | null;
          created_by?: string | null;
        };
        // Wide on purpose: the service role (server code) also writes locks, attempts and provider fields.
        // A signed-in user is limited by the database guard trigger, not by this type.
        Update: Partial<ScheduledPost>;
        Relationships: [];
      };
      plan_limits: {
        Row: { plan_id: string; key: string; value: number };
        Insert: { plan_id: string; key: string; value: number };
        Update: Partial<{ plan_id: string; key: string; value: number }>;
        Relationships: [];
      };
      post_analytics: {
        Row: PostAnalytics;
        Insert: Omit<PostAnalytics, "id" | "created_at" | "updated_at"> & { id?: string };
        Update: Partial<PostAnalytics>;
        Relationships: [];
      };
      analytics_sync_state: {
        Row: AnalyticsSyncState;
        Insert: Pick<AnalyticsSyncState, "social_account_id" | "org_id" | "brand_id">;
        Update: Partial<AnalyticsSyncState>;
        Relationships: [];
      };
      comment_automations: {
        Row: CommentAutomation;
        // The database fills the brand, channel and platform post from the scheduled post.
        Insert: {
          org_id: string;
          scheduled_post_id: string;
          keywords: string[];
          close_matches?: boolean;
          message: string;
          link_url?: string | null;
          public_reply?: string | null;
          enabled?: boolean;
        };
        Update: Partial<Pick<CommentAutomation, "keywords" | "close_matches" | "message" | "link_url" | "public_reply" | "enabled">>;
        Relationships: [];
      };
      // Written by the server only.
      leads: {
        Row: Lead;
        Insert: never;
        Update: Partial<Lead>;
        Relationships: [];
      };
      publish_attempts: {
        Row: PublishAttempt;
        Insert: Omit<PublishAttempt, "id" | "created_at" | "started_at" | "finished_at" | "error_code" | "error_message" | "provider_response"> & {
          id?: string;
          started_at?: string;
          finished_at?: string | null;
          error_code?: string | null;
          error_message?: string | null;
          provider_response?: Json | null;
        };
        Update: Partial<PublishAttempt>;
        Relationships: [];
      };
      post_edits: {
        Row: PostEdit;
        Insert: Omit<PostEdit, "id" | "created_at" | "status" | "edited_by"> & { id?: string; status?: "applied" | "failed"; edited_by?: string | null };
        Update: Partial<PostEdit>;
        Relationships: [];
      };
      social_connect_states: {
        Row: { id: string; org_id: string; brand_id: string; user_id: string; state_hash: string; expires_at: string; used_at: string | null; created_at: string; platform: string | null };
        Insert: { org_id: string; brand_id: string; user_id: string; state_hash: string; expires_at: string; platform?: string | null };
        Update: { used_at?: string | null };
        Relationships: [];
      };
      /** The short-lived "pick your Page or account" step of a Meta connection. Server-only writes; the token is in Vault. */
      oauth_pending_pages: {
        Row: { id: string; org_id: string; user_id: string; brand_id: string; platform: "facebook" | "instagram"; expires_at: string; created_at: string };
        Insert: never;
        Update: never;
        Relationships: [];
      };
      /** Encrypted logins live in Vault. Browser roles may read only the columns below (never the secret ids). */
      social_account_credentials: {
        Row: { social_account_id: string; org_id: string; expires_at: string | null; scopes: string[]; created_at: string; updated_at: string };
        Insert: never;
        Update: never;
        Relationships: [];
      };
      intelligence_reports: {
        Row: IntelligenceReport;
        Insert: { org_id: string; brand_id: string; job_id?: string | null; status?: IntelligenceReport["status"]; sections?: IntelligenceReport["sections"]; created_by?: string | null };
        Update: Partial<IntelligenceReport>;
        Relationships: [];
      };
      trend_runs: {
        Row: TrendRun;
        Insert: { org_id: string; brand_id: string; job_id?: string | null; status?: TrendRun["status"]; sources_requested?: string[]; created_by?: string | null };
        Update: Partial<TrendRun>;
        Relationships: [];
      };
      trend_signals: {
        Row: TrendSignal;
        Insert: {
          org_id: string;
          brand_id: string;
          run_id: string;
          source: string;
          topic: string;
          relevance_score: number;
          relevance_reason?: string | null;
          url?: string | null;
          meta?: TrendSignal["meta"];
        };
        Update: Partial<TrendSignal>;
        Relationships: [];
      };
      strategies: {
        Row: Strategy;
        Insert: { org_id: string; brand_id: string; scope?: StrategyScope; status?: Strategy["status"]; ai_summary?: string | null };
        Update: Partial<Strategy>;
        Relationships: [];
      };
      plan_posts: {
        Row: PlanPost;
        Insert: { org_id: string; brand_id: string; strategy_id: string; position: number; title: string };
        Update: Record<string, never>;
        Relationships: [];
      };
      /** Written by the server only. */
      plan_runs: { Row: PlanRun; Insert: never; Update: never; Relationships: [] };
      plan_run_posts: { Row: PlanRunPostRow; Insert: never; Update: never; Relationships: [] };
      plan_repeats: { Row: PlanRepeat; Insert: never; Update: never; Relationships: [] };
      plan_builds: { Row: PlanBuild; Insert: never; Update: never; Relationships: [] };
      create_drafts: { Row: CreateDraft; Insert: never; Update: Partial<CreateDraft>; Relationships: [] };
      brand_lessons: { Row: { id: string; org_id: string; brand_id: string; lesson: string; source: "change" | "idea" | "review" | "added"; created_by: string | null; created_at: string; updated_at: string }; Insert: never; Update: never; Relationships: [] };
      plan_repeat_runs: { Row: PlanRepeatRun; Insert: never; Update: never; Relationships: [] };
      strategy_signals: {
        Row: { id: string; org_id: string; strategy_id: string; signal_id: string; created_at: string };
        Insert: { org_id: string; strategy_id: string; signal_id: string };
        Update: Record<string, never>;
        Relationships: [];
      };
      competitor_candidates: {
        Row: CompetitorCandidate;
        Insert: { org_id: string; brand_id: string; name: string; job_id?: string | null; website_url?: string | null; reason?: string | null; evidence_url?: string | null };
        Update: Partial<CompetitorCandidate>;
        Relationships: [];
      };
      studio_jobs: {
        Row: StudioJob;
        Insert: Partial<StudioJob> & { org_id: string; brand_id: string; topic: string; platform: StudioPlatform; aspect_ratio: StudioAspectRatio; style_id: string; model: string };
        Update: Partial<StudioJob>;
        Relationships: [];
      };
      carousel_jobs: {
        Row: CarouselJob;
        Insert: Partial<CarouselJob> & { org_id: string; brand_id: string; topic: string; platform: StudioPlatform };
        Update: Partial<CarouselJob>;
        Relationships: [];
      };
      video_jobs: {
        Row: VideoJob;
        Insert: Partial<VideoJob> & { org_id: string; brand_id: string; mode: VideoJob["mode"]; topic: string; platform: StudioPlatform };
        Update: Partial<VideoJob>;
        Relationships: [];
      };
      content_batches: {
        Row: ContentBatch;
        Insert: Partial<ContentBatch> & { org_id: string; brand_id: string; mode: ContentBatch["mode"]; style_id: string; model: string; item_count: number };
        Update: Partial<ContentBatch>;
        Relationships: [];
      };
      blog_posts: {
        Row: BlogPost;
        Insert: Partial<BlogPost> & { org_id: string; brand_id: string; title: string; slug: string };
        Update: Partial<BlogPost>;
        Relationships: [];
      };
      /** Written by the server only. */
      blog_sites: { Row: BlogSite; Insert: never; Update: never; Relationships: [] };
      blog_publications: { Row: BlogPublication; Insert: never; Update: never; Relationships: [] };
      content_items: {
        Row: ContentItem;
        Insert: Partial<ContentItem> & { org_id: string; brand_id: string; type: ContentItem["type"] };
        Update: Partial<ContentItem>;
        Relationships: [];
      };
      content_item_media: {
        Row: ContentItemMedia;
        Insert: Partial<ContentItemMedia> & { org_id: string; content_item_id: string; position: number; kind: ContentItemMedia["kind"]; path: string };
        Update: Partial<ContentItemMedia>;
        Relationships: [];
      };
      style_presets: {
        Row: StylePreset;
        Insert: Partial<StylePreset> & { org_id: string; style_key: string; label: string; direction: string };
        Update: Partial<StylePreset>;
        Relationships: [];
      };
      trend_watches: {
        Row: TrendWatch;
        Insert: {
          org_id: string;
          brand_id: string;
          name: string;
          keywords: string[];
          description?: string | null;
          excludes?: string[];
          sources?: string[];
          rss_feeds?: string[];
          region?: string;
          lookback_hours?: number;
          relevance_threshold?: number;
          frequency_minutes?: TrendWatch["frequency_minutes"];
          monthly_budget_credits?: number;
          status?: "active" | "paused";
        };
        Update: Partial<TrendWatch>;
        Relationships: [];
      };
      trend_watch_runs: {
        Row: TrendWatchRun;
        Insert: { org_id: string; watch_id: string; job_id?: string | null; status?: TrendWatchRun["status"]; trigger?: TrendWatchRun["trigger"] };
        Update: Partial<TrendWatchRun>;
        Relationships: [];
      };
      trend_events: {
        Row: TrendEvent;
        Insert: Partial<TrendEvent> & { org_id: string; brand_id: string; watch_id: string; title: string; relevance_score: number };
        Update: Partial<TrendEvent>;
        Relationships: [];
      };
      trend_mentions: {
        Row: { id: string; org_id: string; watch_id: string; run_id: string; event_id: string | null; source: string; title: string; snippet: string | null; url: string | null; url_hash: string; published_at: string | null; created_at: string };
        Insert: { org_id: string; watch_id: string; run_id: string; event_id?: string | null; source: string; title: string; snippet?: string | null; url?: string | null; url_hash: string; published_at?: string | null };
        Update: { event_id?: string | null };
        Relationships: [];
      };
      trend_stats_daily: {
        Row: { org_id: string; watch_id: string; day: string; mention_count: number; mean_7d: number | null; stddev_7d: number | null; created_at: string };
        Insert: { org_id: string; watch_id: string; day: string; mention_count?: number; mean_7d?: number | null; stddev_7d?: number | null };
        Update: { mention_count?: number; mean_7d?: number | null; stddev_7d?: number | null };
        Relationships: [];
      };
      trend_rules: {
        Row: TrendRule;
        Insert: {
          org_id: string;
          name: string;
          channel: TrendRule["channel"];
          watch_id?: string | null;
          min_relevance?: number;
          min_importance?: TrendRule["min_importance"];
          sentiments?: string[];
          target?: string | null;
          digest?: TrendRule["digest"];
          enabled?: boolean;
        };
        Update: Partial<TrendRule>;
        Relationships: [];
      };
      trend_deliveries: {
        Row: { id: string; org_id: string; event_id: string; rule_id: string; channel: string; status: "sent" | "failed" | "queued_digest"; error: string | null; sent_at: string | null; created_at: string };
        Insert: { org_id: string; event_id: string; rule_id: string; channel: string; status: "sent" | "failed" | "queued_digest"; error?: string | null; sent_at?: string | null };
        Update: { status?: "sent" | "failed" | "queued_digest"; error?: string | null; sent_at?: string | null };
        Relationships: [];
      };
      notifications: {
        Row: NotificationRow;
        Insert: { org_id: string; user_id: string; type: string; title: string; body?: string | null; link?: string | null };
        Update: { read_at?: string | null; email_state?: NotificationRow["email_state"]; email_detail?: string | null; emailed_at?: string | null };
        Relationships: [];
      };
      review_requests: {
        Row: ReviewRequest;
        Insert: Partial<ReviewRequest> & { org_id: string; content_item_id: string };
        Update: Partial<ReviewRequest>;
        Relationships: [];
      };
      content_comments: {
        Row: ContentComment;
        Insert: Partial<ContentComment> & { org_id: string; content_item_id: string; body: string };
        Update: Partial<ContentComment>;
        Relationships: [];
      };
      content_activity: {
        Row: ContentActivity;
        Insert: Partial<ContentActivity> & { org_id: string; content_item_id: string; kind: ContentActivity["kind"] };
        Update: Partial<ContentActivity>;
        Relationships: [];
      };
      analytics_insights: { Row: AnalyticsInsight; Insert: never; Update: never; Relationships: [] };
      tickets: { Row: Ticket; Insert: never; Update: never; Relationships: [] };
      projects: { Row: Project; Insert: never; Update: never; Relationships: [] };
      ticket_comments: { Row: TicketComment; Insert: never; Update: never; Relationships: [] };
      ticket_activity: { Row: TicketActivity; Insert: never; Update: never; Relationships: [] };
      ticket_attachments: { Row: TicketAttachment; Insert: never; Update: never; Relationships: [] };
      ticket_time: { Row: TicketTime; Insert: never; Update: never; Relationships: [] };
      ticket_versions: { Row: TicketVersionRow; Insert: never; Update: never; Relationships: [] };
      content_media_history: { Row: ContentMediaHistory; Insert: never; Update: never; Relationships: [] };
      content_attachments: {
        Row: ContentAttachment;
        Insert: Partial<ContentAttachment> & { org_id: string; content_item_id: string; name: string };
        Update: Partial<ContentAttachment>;
        Relationships: [];
      };
      notification_prefs: {
        Row: NotificationPrefRow;
        Insert: { org_id: string; user_id: string; type: string; in_app?: boolean; email?: boolean };
        Update: { in_app?: boolean; email?: boolean };
        Relationships: [];
      };
    };
    Views: {
      credit_balance: {
        Row: { org_id: string; balance: number };
        Relationships: [];
      };
    };
    Functions: {
      start_watch_run: {
        Args: { p_watch: string; p_trigger: string; p_user?: string | null };
        Returns: { job_id: string | null; run_id: string | null; org_id: string | null; refused: string | null }[];
      };
      claim_due_watches: {
        Args: { p_limit?: number };
        Returns: { job_id: string; run_id: string; watch_id: string; org_id: string }[];
      };
      record_watch_spend: { Args: { p_watch: string; p_credits: number }; Returns: string };
      start_content_job: {
        Args: { p_kind: string; p_org: string; p_brand: string; p_user: string | null; p_input?: Json };
        Returns: { job_id: string; row_id: string }[];
      };
      approve_strategy: { Args: { p_strategy: string }; Returns: undefined };
      start_plan_run: { Args: { p_org: string; p_strategy: string; p_user: string; p_style: string; p_model: string; p_posts: Json }; Returns: string };
      set_plan_run: { Args: { p_org: string; p_strategy: string; p_user: string; p_running: boolean }; Returns: string | null };
      start_create_ideas: { Args: { p_org: string; p_brand: string; p_user: string; p_input: Json }; Returns: { job_id: string; row_id: string }[] };
      start_studio_design: { Args: { p_org: string; p_user: string; p_row: string; p_design: Json }; Returns: string };
      start_create_post: { Args: { p_org: string; p_user: string; p_draft: string; p_idea: number; p_settings: Json }; Returns: { kind: string | null; job_id: string | null; row_id: string }[] };
      create_next: { Args: { p_job?: string }; Returns: { kind: string; job_id: string }[] };
      plan_run_next: { Args: { p_run?: string; p_job?: string }; Returns: { kind: string; job_id: string }[] };
      ai_chat_action_claim: { Args: { p_action: string; p_user: string }; Returns: { kind: AskActionKind; params: Record<string, unknown> }[] };
      ai_chat_action_settle: { Args: { p_action: string; p_user: string; p_result: Json | null }; Returns: boolean };
      ai_apps_allow: { Args: { p_org: string; p_on: boolean }; Returns: undefined };
      ai_app_connect: { Args: { p_org: string; p_user: string; p_client: string; p_name: string; p_host: string; p_rights: AiAppRights; p_two_factor: boolean; p_time_zone: string; p_code: string; p_challenge: string; p_redirect: string }; Returns: string };
      ai_app_exchange: { Args: { p_code: string; p_client: string; p_redirect: string; p_challenge: string; p_access: string; p_refresh: string }; Returns: boolean };
      ai_app_renew: { Args: { p_old: string; p_client: string; p_access: string; p_refresh: string }; Returns: boolean };
      ai_app_open: { Args: { p_access: string }; Returns: { connection_id: string; org_id: string; user_id: string; app_name: string; rights: AiAppRights; two_factor: boolean; time_zone: string; session: string | null }[] };
      ai_app_give_back: { Args: { p_key: string }; Returns: undefined };
      ai_app_session_save: { Args: { p_connection: string; p_session: string; p_session_id: string }; Returns: undefined };
      ai_app_remove: { Args: { p_connection: string }; Returns: string | null };
      ai_apps_remove_mine: { Args: Record<string, never>; Returns: number };
      ai_app_step_add: { Args: { p_connection: string; p_kind: AskActionKind; p_params: Json; p_show: Json }; Returns: string };
      ai_app_step_take: { Args: { p_connection: string; p_step: string }; Returns: AskActionKind };
      start_plan_build: { Args: { p_org: string; p_brand: string; p_user: string; p_settings: Json }; Returns: string };
      plan_build_next: { Args: { p_job?: string; p_build?: string }; Returns: { kind: string; job_id: string }[] };
      set_plan_repeat: { Args: { p_org: string; p_brand: string; p_user: string; p_settings: Json | null }; Returns: string | null };
      make_next_plan_now: { Args: { p_org: string; p_brand: string; p_user: string }; Returns: string | null };
      plan_repeat_next: { Args: { p_job?: string; p_repeat?: string }; Returns: { kind: string; job_id: string }[] };
      plan_repeat_spent: { Args: { p_repeat: string }; Returns: number | null };
      can_approve_strategy: { Args: { p_strategy: string }; Returns: boolean };
      stop_work: { Args: { p_org: string; p_draft?: string; p_video?: string }; Returns: "stopped" | "stopping" };
      remember_lesson: { Args: { p_org: string; p_brand: string; p_lesson: string; p_source: "change" | "idea" | "review" | "added"; p_user?: string | null }; Returns: string | null };
      start_post_change: { Args: { p_kind: string; p_org: string; p_user: string; p_row: string; p_note: string; p_from?: number }; Returns: string };
      start_studio_job: {
        Args: { p_kind: string; p_org: string; p_brand: string; p_user: string | null; p_input?: Json };
        Returns: { job_id: string; row_id: string }[];
      };
      save_studio_to_content: { Args: { p_studio: string; p_variant?: number }; Returns: string };
      auto_save_studio: { Args: { p_studio: string }; Returns: string };
      start_carousel_job: {
        Args: { p_kind: string; p_org: string; p_brand: string; p_user: string | null; p_input?: Json };
        Returns: { job_id: string; row_id: string }[];
      };
      save_carousel_to_content: { Args: { p_carousel: string }; Returns: string };
      start_video_job: {
        Args: { p_kind: string; p_org: string; p_brand: string; p_user: string | null; p_input?: Json };
        Returns: { job_id: string; row_id: string }[];
      };
      save_video_to_content: { Args: { p_video: string }; Returns: string };
      submit_for_review: { Args: { p_item: string; p_reviewer?: string | null; p_note?: string | null }; Returns: string };
      decide_review: { Args: { p_item: string; p_decision: "approve" | "send_back"; p_note?: string | null }; Returns: string };
      decide_reviews: {
        Args: { p_items: string[]; p_decision: "approve" | "send_back"; p_note?: string | null };
        Returns: { item_id: string; ok: boolean; error: string | null }[];
      };
      cancel_review: { Args: { p_item: string }; Returns: undefined };
      my_review_access: { Args: { p_org: string }; Returns: { level: number; maker_checker: boolean }[] };
      can_self_approve: { Args: { p_org: string }; Returns: boolean };
      create_manual_content: {
        Args: { p_brand: string; p_body: string; p_hashtags?: string[]; p_platform?: string | null; p_assets?: string[] };
        Returns: string;
      };
      replace_content_media: { Args: { p_item: string; p_assets: string[] }; Returns: undefined };
      add_comment: { Args: { p_item: string; p_body: string; p_parent?: string | null; p_mentions?: string[] }; Returns: string };
      reviewer_options: { Args: { p_org: string }; Returns: { user_id: string; full_name: string | null; role: string }[] };
      add_attachment: { Args: { p_item: string; p_name: string; p_path?: string | null; p_link?: string | null }; Returns: string };
      remove_attachment: { Args: { p_attachment: string }; Returns: undefined };
      transfer_ownership: { Args: { p_org: string; p_new_owner: string }; Returns: undefined };
      notify_many: {
        Args: { p_rows: { org_id: string; user_id: string; type: string; title: string; body?: string | null; link?: string | null }[] };
        Returns: number;
      };
      apply_content_revision: {
        Args: { p_item: string; p_actor: string | null; p_title: string | null; p_body: string | null; p_hashtags: string[] | null; p_cta: string | null; p_note: string | null };
        Returns: undefined;
      };
      start_content_batch: {
        Args: {
          p_org: string;
          p_brand: string;
          p_user: string | null;
          p_strategy: string;
          p_mode: string;
          p_style: string;
          p_model: string;
          p_items: Json;
          p_skipped?: Json;
          p_estimate?: number;
        };
        Returns: { batch_id: string; job_id: string; studio_job_id: string }[];
      };
      accept_competitor_candidate: { Args: { p_candidate: string }; Returns: string };
      reject_competitor_candidate: { Args: { p_candidate: string }; Returns: undefined };
      claim_due_analytics: { Args: { p_limit?: number }; Returns: { social_account_id: string; org_id: string; brand_id: string }[] };
      finish_analytics_sync: { Args: { p_account: string; p_ok: boolean; p_posts: number; p_error: string | null }; Returns: undefined };
      request_analytics_refresh: { Args: { p_brand: string }; Returns: number };
      retry_lead: { Args: { p_lead: string }; Returns: undefined };
      touch_membership: { Args: { p_org: string }; Returns: undefined };
      has_locked_workspace: { Args: Record<string, never>; Returns: boolean };
      request_data_export: { Args: { p_org: string }; Returns: string };
      request_workspace_deletion: { Args: { p_org: string; p_confirm_name: string }; Returns: string };
      cancel_workspace_deletion: { Args: { p_org: string }; Returns: undefined };
      worker_heartbeat: { Args: { p_ai_makers?: string[] }; Returns: undefined };
      worker_ai_makers: { Args: Record<string, never>; Returns: string[] };
      worker_last_seen: { Args: Record<string, never>; Returns: string | null };
      set_workspace_pause: { Args: { p_org: string; p_what: "ai" | "publishing"; p_paused: boolean }; Returns: undefined };
      track_instagram_post: {
        Args: { p_org: string; p_user: string; p_account: string; p_post_id: string; p_url: string; p_caption: string; p_keywords: string[]; p_close: boolean; p_message: string; p_link: string | null; p_reply: string | null };
        Returns: string;
      };
      request_comment_sync: { Args: { p_brand: string }; Returns: number };
      record_seen_comment: {
        Args: { p_account: string; p_provider_post_id: string; p_comment_id: string; p_commenter_id: string; p_username: string; p_text: string; p_commented_at: string };
        Returns: boolean;
      };
      claim_due_posts: { Args: { p_limit?: number }; Returns: { id: string; org_id: string; brand_id: string }[] };
      rescue_stuck_posts: { Args: { p_minutes?: number }; Returns: number };
      meta_pending_create: { Args: { p_org: string; p_user: string; p_brand: string; p_platform: string; p_token: string }; Returns: string };
      meta_pending_get: { Args: { p_id: string; p_org: string; p_user: string }; Returns: { brand_id: string; platform: string; user_token: string }[] };
      meta_pending_claim: { Args: { p_id: string; p_org: string; p_user: string }; Returns: boolean };
      meta_pending_purge: { Args: { p_limit?: number }; Returns: number };
      consume_connect_state: { Args: { p_hash: string }; Returns: { org_id: string; brand_id: string; user_id: string; platform: string | null }[] };
      social_credentials_save: {
        Args: { p_account: string; p_access: string; p_refresh: string | null; p_expires: string | null; p_scopes: string[] | null; p_replace: boolean };
        Returns: undefined;
      };
      social_credentials_load: {
        Args: { p_account: string };
        Returns: { access_token: string; refresh_token: string | null; expires_at: string | null; scopes: string[] }[];
      };
      credits_reserve: {
        Args: { p_org: string; p_user: string | null; p_job: string; p_amount: number; p_ref?: string };
        Returns: string;
      };
      credits_settle: { Args: { p_org: string; p_job: string; p_actual: number }; Returns: undefined };
      credits_release: { Args: { p_org: string; p_job: string }; Returns: undefined };
      credits_grant: { Args: { p_org: string; p_amount: number; p_ref: string; p_user?: string | null }; Returns: undefined };
      rescue_stuck_jobs: { Args: { p_minutes?: number }; Returns: number };
      billing_apply_event: {
        Args: {
          p_org: string;
          p_provider: string;
          p_event_id: string;
          p_event_type: string;
          p_event_at: string;
          p_provider_subscription_id?: string;
          p_provider_plan_id?: string;
          p_hint_plan?: string;
          p_hint_interval?: string;
          p_status?: string;
          p_period_start?: string;
          p_period_end?: string;
          p_invoice?: Record<string, unknown>;
        };
        Returns: string;
      };
      billing_start_checkout: {
        Args: { p_org: string; p_provider: string; p_provider_subscription_id: string; p_plan: string; p_interval: string };
        Returns: undefined;
      };
      billing_mark_cancel_requested: { Args: { p_org: string; p_requested: boolean }; Returns: undefined };
      billing_schedule_change: {
        Args: { p_org: string; p_provider: string; p_provider_subscription_id?: string; p_plan?: string; p_interval?: string };
        Returns: undefined;
      };
      billing_confirm_change: { Args: { p_org: string; p_provider_subscription_id: string }; Returns: undefined };
      billing_downgrade_blockers: {
        Args: { p_org: string; p_plan: string };
        Returns: { limit_key: string; plan_limit: number; used_count: number; over_by: number }[];
      };
      billing_enforce_expiry: { Args: Record<string, never>; Returns: number };
      billing_grant_monthly_credits: { Args: Record<string, never>; Returns: number };
      ai_chat_start: {
        Args: { p_org: string; p_user: string; p_chat: string | null; p_brand: string | null; p_project: string | null; p_model: string; p_level: string; p_body: string; p_files: Json; p_hold: number; p_daily_limit: number; p_chat_file_limit: number };
        Returns: { chat_id: string; question_id: string; answer_id: string }[];
      };
      ai_chat_finish: {
        Args: { p_answer: string; p_status: string; p_body: string; p_problem: string | null; p_lookups: Json; p_input: number; p_cached: number; p_write: number; p_output: number; p_cost: number; p_credits_per_usd: number };
        Returns: number;
      };
      ai_chat_rescue: { Args: { p_minutes: number }; Returns: number };
      ai_chat_stop: { Args: { p_answer: string }; Returns: boolean };
      ai_chat_update: { Args: { p_chat: string; p_title: string | null; p_pinned: boolean | null; p_move: boolean; p_project: string | null }; Returns: boolean };
      ai_chat_delete: { Args: { p_chat: string }; Returns: string[] };
      ai_chat_set_models: { Args: { p_org: string; p_models: string[] | null }; Returns: undefined };
      client_invite: { Args: { p_org: string; p_email: string; p_name: string; p_token_hash: string; p_projects: string[] }; Returns: unknown };
      client_set_projects: { Args: { p_client: string; p_projects: string[] }; Returns: undefined };
      client_remove: { Args: { p_client: string }; Returns: undefined };
      client_accept: { Args: { p_token: string }; Returns: string };
      is_client: { Args: Record<string, never>; Returns: boolean };
      client_home: { Args: Record<string, never>; Returns: unknown };
      client_task: { Args: { p_ticket: string }; Returns: unknown };
      client_file: { Args: { p_attachment: string }; Returns: unknown };
      client_comment: { Args: { p_ticket: string; p_body: string }; Returns: string };
      client_decide: { Args: { p_ticket: string; p_version: string; p_approve: boolean; p_note: string }; Returns: undefined };
      client_brief: { Args: { p_project: string; p_title: string; p_details: string; p_due: string | null }; Returns: string };
      ticket_client_send: { Args: { p_ticket: string }; Returns: undefined };
      ticket_client_hide: { Args: { p_ticket: string; p_hidden: boolean }; Returns: undefined };
      ticket_comment_share: { Args: { p_comment: string; p_visible: boolean }; Returns: undefined };
      board_view_save: { Args: { p_org: string; p_name: string; p_settings: unknown }; Returns: string };
      board_view_delete: { Args: { p_view: string }; Returns: boolean };
      ai_chat_actions_add: { Args: { p_answer: string; p_actions: unknown }; Returns: number };
      ai_chat_action_confirm: { Args: { p_action: string }; Returns: number };
      ai_chat_action_dismiss: { Args: { p_action: string }; Returns: boolean };
      task_rules_save: { Args: { p_org: string; p_overdue_on: boolean; p_repeat: number; p_tell_leads: boolean; p_sendback_on: boolean; p_due_days: number }; Returns: undefined };
      task_rules_remind: { Args: { p_now?: string }; Returns: number };
      support_ask: {
        Args: { p_org: string; p_user: string; p_conversation: string | null; p_body: string; p_estimate: number; p_daily_limit: number; p_month_cap: number };
        Returns: { conversation_id: string; answer_id: string }[];
      };
      support_finish: {
        Args: { p_answer: string; p_status: "done" | "failed"; p_body: string; p_screens: string[]; p_model: string; p_input_tokens: number; p_output_tokens: number; p_cost: number };
        Returns: boolean;
      };
      support_rate: { Args: { p_answer: string; p_helpful: boolean }; Returns: boolean };
      support_request: {
        Args: { p_org: string; p_user: string; p_kind: "contact" | "feedback"; p_email: string; p_message: string; p_conversation: string | null; p_daily_limit: number };
        Returns: string;
      };
      support_purge: { Args: { p_days: number }; Returns: number };
      credits_reconcile: { Args: Record<string, never>; Returns: { org_id: string; balance: number }[] };
      create_organization: {
        Args: {
          p_name: string;
          p_slug: string;
          p_team_size?: string | null;
          p_kind?: string | null;
        };
        Returns: string;
      };
      save_custom_role: { Args: { p_org: string; p_id: string | null; p_name: string; p_description: string; p_levels: Json }; Returns: string };
      delete_custom_role: { Args: { p_org: string; p_id: string }; Returns: number };
      assign_custom_role: { Args: { p_org: string; p_user: string; p_role_id: string }; Returns: undefined };
      review_steps: {
        Args: { p_org: string; p_items: string[] };
        Returns: { item_id: string; step: number; steps: number; step_name: string | null; can_approve: boolean; can_send_back: boolean; named: boolean; waiting_for: string[] }[];
      };
      save_approval_steps: { Args: { p_org: string; p_steps: Json }; Returns: undefined };
      save_team: { Args: { p_org: string; p_id: string | null; p_name: string; p_description: string; p_members: string[] }; Returns: string };
      accept_invitation: {
        Args: {
          p_token: string;
        };
        Returns: string;
      };
      submit_blog_post: { Args: { p_post: string; p_note?: string | null }; Returns: undefined };
      withdraw_blog_post: { Args: { p_post: string }; Returns: undefined };
      decide_blog_post: { Args: { p_post: string; p_version: number; p_decision: string; p_note?: string | null }; Returns: undefined };
      /** Service role only. */
      blog_site_save: {
        Args: { p_org: string; p_brand: string; p_user: string; p_kind: string; p_url: string; p_name: string; p_api_url: string; p_admin_url: string; p_account_name: string; p_login: string; p_secret: string; p_settings?: Json };
        Returns: string;
      };
      blog_site_login: { Args: { p_site: string }; Returns: { login: string; secret: string }[] };
      blog_site_disconnect: { Args: { p_site: string; p_org: string }; Returns: boolean };
      /** Service role only. A website the customer built: it reads its posts with a key. */
      blog_site_connect_custom: { Args: { p_org: string; p_brand: string; p_user: string; p_url: string; p_name: string; p_key_hash: string; p_kit: string }; Returns: string };
      blog_live_publish: { Args: { p_org: string; p_user: string; p_post: string; p_site: string; p_version: number; p_url: string; p_data: Json; p_pictures: Json }; Returns: undefined };
      blog_live_remove: { Args: { p_org: string; p_user: string; p_post: string; p_site: string }; Returns: boolean };
      blog_live_read: { Args: { p_key_hash: string; p_slug?: string }; Returns: Json };
      blog_live_picture: { Args: { p_site: string; p_asset: string }; Returns: string | null };
      board_create_ticket: {
        Args: { p_org: string; p_title: string; p_description: string; p_type: string; p_priority: string; p_status: string; p_brand: string | null; p_assignee: string | null; p_reviewer: string | null; p_due: string | null; p_project?: string | null; p_format?: string | null; p_size?: string | null; p_source?: string | null; p_parent?: string | null; p_estimate?: number | null; p_start?: string | null };
        Returns: string;
      };
      board_log_time: { Args: { p_ticket: string; p_minutes: number; p_day: string; p_note?: string }; Returns: string };
      board_delete_time: { Args: { p_entry: string }; Returns: undefined };
      board_add_version: { Args: { p_ticket: string; p_note: string; p_paths: string[]; p_names: string[]; p_send?: boolean }; Returns: string };
      board_delete_version: { Args: { p_version: string }; Returns: undefined };
      board_deliver_ticket: { Args: { p_ticket: string; p_delivered: boolean }; Returns: undefined };
      board_link_creative: { Args: { p_ticket: string; p_item: string | null }; Returns: undefined };
      save_project: {
        Args: { p_org: string; p_id: string | null; p_brand: string; p_name: string; p_brief: string; p_goals: string; p_status: string; p_lead: string | null; p_team: string | null; p_start: string | null; p_due: string | null };
        Returns: string;
      };
      delete_project: { Args: { p_org: string; p_id: string }; Returns: undefined };
      board_update_ticket: { Args: { p_ticket: string; p_changes: Json }; Returns: undefined };
      board_move_ticket: { Args: { p_ticket: string; p_status: string; p_position?: number | null; p_note?: string | null }; Returns: undefined };
      board_delete_ticket: { Args: { p_ticket: string }; Returns: undefined };
      board_add_comment: { Args: { p_ticket: string; p_body: string; p_mentions?: string[]; p_version?: string | null }; Returns: string };
      board_add_attachment: { Args: { p_ticket: string; p_name: string; p_path?: string | null; p_link?: string | null }; Returns: string };
      board_remove_attachment: { Args: { p_attachment: string }; Returns: undefined };
      board_people: { Args: { p_org: string }; Returns: { user_id: string; full_name: string; avatar_url: string | null; level: number }[] };
      my_role: {
        Args: { p_org: string };
        Returns: OrgRole | null;
      };
      my_feature_level: {
        Args: { p_org: string; p_feature: string };
        Returns: number;
      };
      my_feature_levels: {
        Args: { p_org: string };
        Returns: { feature: string; level: number }[];
      };
    };
    Enums: {
      org_role: OrgRole;
    };
    CompositeTypes: Record<string, never>;
  };
};
