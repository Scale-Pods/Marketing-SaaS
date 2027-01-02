/**
 * What a workspace export contains, how long things are kept, and where a workspace's files live.
 * Shared by the worker (builds the zip, deletes files) and the web app (explains it on screen).
 */

/** An export file is kept this long, then deleted. */
export const EXPORT_RETENTION_DAYS = 7;
/** A workspace scheduled for deletion keeps this long to change its mind. The database uses the same number. */
export const DELETION_GRACE_DAYS = 30;
/** Most rows written per table. Past this the file says so (never silently cut). */
export const EXPORT_MAX_ROWS_PER_TABLE = 50_000;
/** Most files listed (with a 7-day download link each) in the file list. */
export const EXPORT_MAX_FILE_LINKS = 20_000;

/**
 * Tables written to an export, one JSON file each. `omit` names columns that must never leave the database.
 * Tables are filtered by their `org_id`; `organizations` by `id`.
 */
export const EXPORT_TABLES: readonly { table: string; omit?: readonly string[] }[] = [
  { table: "organizations" },
  { table: "memberships" },
  { table: "feature_access" },
  { table: "custom_roles" },
  { table: "teams" },
  { table: "team_members" },
  { table: "invitations", omit: ["token_hash"] },
  { table: "brands" },
  { table: "brand_profiles" },
  { table: "brand_kits" },
  { table: "brand_voice" },
  { table: "brand_facts" },
  { table: "brand_pillars" },
  { table: "competitors" },
  { table: "audit_log" },
  { table: "media_assets" },
  { table: "content_items" },
  { table: "content_item_media" },
  { table: "content_media_history" },
  { table: "content_comments" },
  { table: "content_activity" },
  { table: "content_attachments" },
  { table: "content_batches" },
  { table: "review_requests" },
  { table: "approval_steps" },
  { table: "scheduled_posts" },
  { table: "publish_attempts" },
  { table: "post_edits" },
  { table: "post_analytics" },
  { table: "analytics_insights" },
  { table: "social_accounts" },
  { table: "comment_automations" },
  { table: "automation_events" },
  { table: "leads" },
  { table: "blog_posts" },
  // key_hash lets a website read its posts; secret_id points at a stored password.
  { table: "blog_sites", omit: ["key_hash", "secret_id"] },
  { table: "blog_publications" },
  { table: "projects" },
  { table: "tickets" },
  { table: "ticket_comments" },
  { table: "ticket_activity" },
  { table: "ticket_attachments" },
  { table: "ticket_time" },
  { table: "ticket_versions" },
  { table: "task_rules" },
  { table: "task_rule_runs" },
  { table: "intelligence_reports" },
  { table: "competitor_candidates" },
  { table: "strategies" },
  { table: "plan_posts" },
  { table: "plan_runs" },
  { table: "plan_run_posts" },
  { table: "plan_repeats" },
  { table: "plan_repeat_runs" },
  { table: "plan_builds" },
  { table: "strategy_signals" },
  { table: "trend_runs" },
  { table: "trend_signals" },
  { table: "trend_watches" },
  { table: "trend_watch_runs" },
  // A Slack or webhook address works like a password: anyone who has it can post there.
  { table: "trend_rules", omit: ["target"] },
  { table: "trend_events" },
  { table: "trend_mentions" },
  { table: "trend_deliveries" },
  { table: "trend_stats_daily" },
  { table: "create_drafts" },
  { table: "brand_lessons" },
  { table: "studio_jobs" },
  { table: "carousel_jobs" },
  { table: "video_jobs" },
  { table: "style_presets" },
  { table: "jobs" },
  { table: "credit_ledger" },
  { table: "ai_usage" },
  { table: "subscriptions" },
  { table: "invoices" },
  // The help assistant's chats and messages to our team. What an answer cost us stays out.
  { table: "support_conversations" },
  { table: "support_messages", omit: ["cost_usd", "model", "input_tokens", "output_tokens"] },
  { table: "support_requests" },
  // Which Ask AI models the workspace allows. The chats themselves are private to each person (below).
  { table: "ai_chat_settings", omit: ["carry_credits"] },
  { table: "ai_chat_actions" },
  // Which other AI apps were connected, by whom and with what rights. The keys stay out.
  { table: "ai_app_connections", omit: ["client_id", "session_secret_id", "session_id"] },
  { table: "board_views" },
  { table: "client_people", omit: ["token_hash", "token_expires_at"] },
  { table: "client_projects" },
];

/**
 * Tables that are deliberately NOT exported, and why. A test fails when a table exists that is in neither list,
 * so a new table can never be forgotten.
 */
export const EXPORT_EXCLUDED: Readonly<Record<string, string>> = {
  ai_cost_table: "global price list, not the workspace's data",
  ai_chats: "Ask AI chats are private to the person who started them",
  ai_chat_messages: "Ask AI chats are private to the person who started them",
  ai_chat_files: "files attached to private Ask AI chats",
  plan_limits: "global plan settings",
  plans: "global plan catalogue",
  webhook_receipts: "global delivery receipts",
  profiles: "personal profiles; the members list carries each member's name and email instead",
  social_connect_states: "one-time secrets used while connecting a channel",
  social_account_credentials: "pointers to the stored logins of connected channels",
  oauth_pending_pages: "pointers to a login held for a few minutes while connecting a channel",
  ai_app_tokens: "hashes of the keys given to connected AI apps",
  billing_events: "raw payment-provider events; invoices and the subscription are exported",
  notifications: "each person's own inbox, not workspace data",
  notification_prefs: "each person's own settings",
  analytics_sync_state: "internal scheduling state",
  board_counters: "internal numbering of board tasks",
  data_exports: "a list of earlier exports",
  system_heartbeats: "when the background worker last reported in; belongs to no workspace",
};

/** A workspace id as it appears in a storage path. Anything else is refused before it can reach a delete call. */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuid(v: string): boolean {
  return UUID.test(v);
}

/**
 * The folder holding every file of one workspace: `org/{org_id}/`. Throws for anything that is not a real id,
 * so an empty or short prefix can never turn into "delete everything".
 */
export function orgFilesPrefix(orgId: string): string {
  if (!isUuid(orgId)) throw new Error("Not a workspace id, refusing to build a storage path from it.");
  return `org/${orgId.toLowerCase()}/`;
}

/**
 * Where an export zip is stored. Inside the workspace folder, so deleting the workspace deletes it too.
 * `token` is a fresh random id: the address must not be something a member could work out.
 */
export function exportObjectKey(orgId: string, token: string, now: Date): string {
  if (!isUuid(token)) throw new Error("Not a random id.");
  const stamp = now.toISOString().replace(/[-:]/g, "").slice(0, 15); // 20261226T093000
  return `${orgFilesPrefix(orgId)}exports/${stamp}-${token.toLowerCase()}.zip`;
}

/** The file name a person's browser saves the export as. */
export function exportDownloadName(workspaceSlug: string, now: Date): string {
  const safe = workspaceSlug.replace(/[^a-z0-9-]/gi, "").slice(0, 48) || "workspace";
  return `${safe}-export-${now.toISOString().slice(0, 10)}.zip`;
}
