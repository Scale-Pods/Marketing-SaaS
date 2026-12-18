// End-to-end smoke test for the weekly content batch: an approved calendar with 3 items (2 posts + 1 reel), made into
// ready content items by the REAL worker (real brief + real picture per post), plus a captions-only batch.
//   (worker running)    pnpm --filter @growth-os/worker smoke:batch
// Costs about 3 US cents. Creates a disposable workspace and removes it (and its files) afterwards.
import { randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { PgBoss } from "pg-boss";
import sharp from "sharp";
import { DeleteObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";

const url = process.env.SUPABASE_URL!;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY!;
const dbUrl = process.env.DATABASE_URL!;
if (!url || !key || !dbUrl) throw new Error("SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY and DATABASE_URL are required");
if (!/^https?:\/\/(127\.0\.0\.1|localhost)/.test(url)) throw new Error("Local Supabase only.");
const { R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_BUCKET_NAME } = process.env;
if (!R2_ACCOUNT_ID || !R2_ACCESS_KEY_ID || !R2_SECRET_ACCESS_KEY || !R2_BUCKET_NAME) throw new Error("R2 settings are required.");

const db = createClient(url, key, { auth: { persistSession: false } });
const s3 = new S3Client({ region: "auto", endpoint: `https://${R2_ACCOUNT_ID}.r2.cloudflarestorage.com`, credentials: { accessKeyId: R2_ACCESS_KEY_ID, secretAccessKey: R2_SECRET_ACCESS_KEY } });
const boss = new PgBoss({ connectionString: dbUrl, max: 2, schedule: false, supervise: false, migrate: false });
await boss.start();

let failed = 0;
const check = (name: string, ok: boolean, detail = "") => {
  if (!ok) failed++;
  process.stdout.write(`${ok ? "PASS" : "FAIL"}  ${name}${detail && (!ok || name.startsWith("info")) ? `  (${detail})` : ""}\n`);
};

const slug = `bat-${randomUUID().slice(0, 8)}`;
const user = (await db.auth.admin.createUser({ email: `${slug}@smoke.test`, password: randomUUID(), email_confirm: true })).data.user!;
const org = (await db.from("organizations").insert({ name: "Batch smoke", slug, created_by: user.id }).select("id").single()).data!;
await db.from("memberships").insert({ org_id: org.id, user_id: user.id, role: "owner" });
const brand = (await db.from("brands").insert({ org_id: org.id, name: "Northwind Coffee" }).select("id").single()).data!;
await db.from("brand_kits").upsert({ org_id: org.id, brand_id: brand.id, colors: { primary: "#C8102E", secondary: "#F2A900", accent: "#F2A900", background: "#1B1B1B", text: "#FFFFFF" } }, { onConflict: "brand_id" });
await db.from("brand_profiles").upsert({ org_id: org.id, brand_id: brand.id, description: "A neighbourhood coffee roaster.", industry: "Coffee" }, { onConflict: "brand_id" });
await db.rpc("credits_grant", { p_org: org.id, p_amount: 100, p_ref: "smoke" });

const written: string[] = [];
const logoKey = `org/${org.id}/brand/${brand.id}/logo/smoke-logo.png`;
const logo = await sharp({ create: { width: 400, height: 160, channels: 4, background: { r: 255, g: 255, b: 255, alpha: 0.95 } } }).png().toBuffer();
await s3.send(new PutObjectCommand({ Bucket: R2_BUCKET_NAME, Key: logoKey, Body: logo, ContentType: "image/png" }));
written.push(logoKey);
await db.from("media_assets").insert({ org_id: org.id, brand_id: brand.id, path: logoKey, kind: "logo", content_type: "image/png", size_bytes: logo.length });

const today = new Date().toISOString().slice(0, 10);
const calendar = [
  { scheduled_date: today, platform: "linkedin", content_type: "post", title: "Why we roast in small batches", hook: "Freshness you can taste" },
  { scheduled_date: today, platform: "instagram", content_type: "post", title: "Meet the winter roast", hook: "Dark chocolate and orange peel" },
  { scheduled_date: today, platform: "instagram", content_type: "reel", title: "Behind the roaster (video)" },
];
const strategy = (await db.from("strategies").insert({ org_id: org.id, brand_id: brand.id, status: "approved", scope: "week", content_calendar: calendar }).select("id").single()).data!;

async function startBatch(mode: "images" | "caption", items: { calendar_index: number; platform: string; post_type: string; aspect_ratio: string }[], estimate: number) {
  const { data, error } = await db.rpc("start_content_batch", {
    p_org: org.id, p_brand: brand.id, p_user: user.id, p_strategy: strategy.id, p_mode: mode, p_style: "editorial-photo", p_model: "gpt-image-2.6-flare",
    p_items: items, p_skipped: [{ calendar_index: 2, title: calendar[2]!.title, reason: "Video is never made automatically. Make it in Video Studio." }], p_estimate: estimate,
  });
  if (error || !data?.length) throw new Error(`start_content_batch: ${error?.message}`);
  for (const r of data) await boss.send("ai.text", { jobId: r.job_id }, { retryLimit: 3, retryDelay: 15, retryBackoff: true });
  return data[0]!.batch_id as string;
}
async function waitBatch(batchId: string, ms = 300_000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    const { data } = await db.from("studio_jobs").select("id, status, content_item_id, error_message, auto_mode").eq("batch_id", batchId);
    const rows = data ?? [];
    if (rows.length && rows.every((r) => r.content_item_id || r.status === "failed")) return rows;
    await new Promise((r) => setTimeout(r, 3000));
  }
  return (await db.from("studio_jobs").select("id, status, content_item_id, error_message, auto_mode").eq("batch_id", batchId)).data ?? [];
}
const balance = async () => (await db.from("credit_balance").select("balance").eq("org_id", org.id).maybeSingle()).data?.balance ?? 0;

try {
  // 1. Two posts with pictures (the reel is skipped by the app before this call)
  const bal0 = await balance();
  const estimate = 6; // 2 captions (about 1 each) + 1:1 picture (2) + 4:5 picture (2)
  const b1 = await startBatch("images", [
    { calendar_index: 0, platform: "linkedin", post_type: "single", aspect_ratio: "1:1" },
    { calendar_index: 1, platform: "instagram", post_type: "single", aspect_ratio: "4:5" },
  ], estimate);
  const rows = await waitBatch(b1);
  check("both posts finished and were saved to content", rows.length === 2 && rows.every((r) => r.content_item_id), JSON.stringify(rows.map((r) => [r.status, r.error_message])));
  const items = (await db.from("content_items").select("id, type, status, title, platform").in("id", rows.map((r) => r.content_item_id).filter(Boolean))).data ?? [];
  check("each is a ready image post", items.length === 2 && items.every((i) => i.type === "image" && i.status === "ready"), JSON.stringify(items));
  check("info posts", true, items.map((i) => `${i.platform}: ${i.title}`).join(" | "));
  const media = (await db.from("content_item_media").select("path").in("content_item_id", items.map((i) => i.id))).data ?? [];
  check("each post has its picture under the brand's folder", media.length === 2 && media.every((m) => m.path.startsWith(`org/${org.id}/brand/${brand.id}/`)));
  const studios = (await db.from("studio_jobs").select("outputs, cost_credits").eq("batch_id", b1)).data ?? [];
  for (const s of studios) for (const o of (s.outputs as { path: string; raw_path: string; thumb_path: string }[]) ?? []) written.push(o.path, o.raw_path, o.thumb_path);
  check("logos were stamped", studios.every((s) => (s.outputs as { stamped: boolean }[]).every((o) => o.stamped)));
  const batch = (await db.from("content_batches").select("item_count, skipped, estimated_credits").eq("id", b1).single()).data!;
  check("the batch records what it skipped and why", (batch.skipped as unknown[]).length === 1 && batch.item_count === 2);
  const spent = bal0 - (await balance());
  check("info batch cost", true, `${spent} credit(s) against an estimate of ${estimate}`);
  check("the batch cost no more than its estimate", spent > 0 && spent <= estimate, `spent=${spent}`);

  // 2. Captions only: no pictures, no picture cost
  const bal1 = await balance();
  const b2 = await startBatch("caption", [{ calendar_index: 0, platform: "linkedin", post_type: "single", aspect_ratio: "1:1" }], 1);
  const rows2 = await waitBatch(b2);
  const cap = (await db.from("content_items").select("type, status, body").eq("id", rows2[0]?.content_item_id ?? "00000000-0000-0000-0000-000000000000").maybeSingle()).data;
  check("a captions-only post is saved as a ready caption", cap?.type === "caption" && cap?.status === "ready" && Boolean(cap?.body), JSON.stringify(rows2));
  const imageUse = (await db.from("ai_usage").select("model").eq("org_id", org.id).like("model", "%image%")).data ?? [];
  check("captions-only made no pictures", imageUse.length === 2, `image usage rows=${imageUse.length} (2 from the first batch)`);
  check("info caption cost", true, `${bal1 - (await balance())} credit(s)`);

  // 3. Ledger is clean
  const l = (await db.from("credit_ledger").select("job_id, kind").eq("org_id", org.id).in("kind", ["reserve", "adjust", "release"])).data ?? [];
  const reserved = new Set(l.filter((x) => x.kind === "reserve").map((x) => x.job_id));
  const settled = new Set(l.filter((x) => x.kind !== "reserve").map((x) => x.job_id));
  check("every reservation was settled or released", [...reserved].every((j) => settled.has(j)), `reserved=${reserved.size} settled=${settled.size}`);
} finally {
  for (const k of written) await s3.send(new DeleteObjectCommand({ Bucket: R2_BUCKET_NAME, Key: k })).catch(() => {});
  await db.from("organizations").delete().eq("id", org.id);
  await db.auth.admin.deleteUser(user.id);
  await boss.stop({ graceful: false });
}
process.stdout.write(failed ? `\n${failed} check(s) FAILED\n` : "\nAll batch smoke checks passed\n");
process.exit(failed ? 1 : 0);
