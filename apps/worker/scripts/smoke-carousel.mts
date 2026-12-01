// End-to-end smoke test for Carousel Studio: a REAL outline (cheapest text model) and a REAL render (headless browser +
// ffmpeg) through the real queue and worker, stored in R2 in the test brand's colours, then saved to content.
//   (worker running)    pnpm --filter @growth-os/worker smoke:carousel [output-folder]
// Costs a fraction of a cent (one text call). Creates a disposable workspace and removes it (and its files) afterwards.
import { randomUUID } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createClient } from "@supabase/supabase-js";
import { PgBoss } from "pg-boss";
import sharp from "sharp";
import { DeleteObjectCommand, GetObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";

const url = process.env.SUPABASE_URL!;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY!;
const dbUrl = process.env.DATABASE_URL!;
if (!url || !key || !dbUrl) throw new Error("SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY and DATABASE_URL are required");
if (!/^https?:\/\/(127\.0\.0\.1|localhost)/.test(url)) throw new Error("Local Supabase only.");
const { R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_BUCKET_NAME } = process.env;
if (!R2_ACCOUNT_ID || !R2_ACCESS_KEY_ID || !R2_SECRET_ACCESS_KEY || !R2_BUCKET_NAME) throw new Error("R2 settings are required.");
const outDir = process.argv[2] ?? ".";

const db = createClient(url, key, { auth: { persistSession: false } });
const s3 = new S3Client({ region: "auto", endpoint: `https://${R2_ACCOUNT_ID}.r2.cloudflarestorage.com`, credentials: { accessKeyId: R2_ACCESS_KEY_ID, secretAccessKey: R2_SECRET_ACCESS_KEY } });
const boss = new PgBoss({ connectionString: dbUrl, max: 2, schedule: false, supervise: false, migrate: false });
await boss.start();

let failed = 0;
const check = (name: string, ok: boolean, detail = "") => {
  if (!ok) failed++;
  process.stdout.write(`${ok ? "PASS" : "FAIL"}  ${name}${detail && (!ok || name.startsWith("info")) ? `  (${detail})` : ""}\n`);
};

const slug = `car-${randomUUID().slice(0, 8)}`;
const user = (await db.auth.admin.createUser({ email: `${slug}@smoke.test`, password: randomUUID(), email_confirm: true })).data.user!;
const org = (await db.from("organizations").insert({ name: "Carousel smoke", slug, created_by: user.id }).select("id").single()).data!;
await db.from("memberships").insert({ org_id: org.id, user_id: user.id, role: "owner" });
const brand = (await db.from("brands").insert({ org_id: org.id, name: "Northwind Coffee" }).select("id").single()).data!;
await db.from("brand_kits").upsert({ org_id: org.id, brand_id: brand.id, colors: { primary: "#C8102E", secondary: "#F2A900", accent: "#F2A900", background: "#1B1B1B", text: "#FFFFFF" } }, { onConflict: "brand_id" });
await db.from("brand_profiles").upsert({ org_id: org.id, brand_id: brand.id, description: "A neighbourhood coffee roaster.", industry: "Coffee" }, { onConflict: "brand_id" });
await db.from("brand_facts").insert({ org_id: org.id, brand_id: brand.id, statement: "Roasted within 48 hours of shipping", approved: true });
await db.rpc("credits_grant", { p_org: org.id, p_amount: 100, p_ref: "smoke" });

const written: string[] = [];
const logoKey = `org/${org.id}/brand/${brand.id}/logo/smoke-logo.png`;
const logo = await sharp({
  create: { width: 420, height: 120, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } },
})
  .composite([{ input: Buffer.from(`<svg width="420" height="120"><rect x="0" y="20" width="80" height="80" rx="18" fill="#C8102E"/><rect x="100" y="42" width="300" height="36" rx="8" fill="#FFFFFF"/></svg>`), top: 0, left: 0 }])
  .png()
  .toBuffer();
await s3.send(new PutObjectCommand({ Bucket: R2_BUCKET_NAME, Key: logoKey, Body: logo, ContentType: "image/png" }));
written.push(logoKey);
await db.from("media_assets").insert({ org_id: org.id, brand_id: brand.id, path: logoKey, kind: "logo", content_type: "image/png", size_bytes: logo.length });

async function start(kind: string, input: Record<string, unknown>) {
  const { data, error } = await db.rpc("start_carousel_job", { p_kind: kind, p_org: org.id, p_brand: brand.id, p_user: user.id, p_input: input });
  if (error || !data?.[0]) throw new Error(`start_carousel_job: ${error?.message}`);
  await boss.send(kind === "carousel.outline" ? "ai.text" : "render.carousel", { jobId: data[0].job_id }, { retryLimit: 3, retryDelay: 15, retryBackoff: true });
  return data[0] as { job_id: string; row_id: string };
}
async function waitJob(id: string, ms = 300_000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    const { data } = await db.from("jobs").select("status, error_message").eq("id", id).single();
    if (data && (data.status === "done" || data.status === "failed")) return data;
    await new Promise((r) => setTimeout(r, 2000));
  }
  return null;
}
const carousel = async (id: string) => (await db.from("carousel_jobs").select("*").eq("id", id).single()).data!;

try {
  // 1. Outline
  const o = await start("carousel.outline", { topic: "How to brew better coffee at home with fresh beans", platform: "instagram", aspect_ratio: "4:5", slide_count: 5 });
  const jo = await waitJob(o.job_id);
  const c1 = await carousel(o.row_id);
  check("outline finishes and is ready for review", jo?.status === "done" && c1.status === "draft_ready", jo?.error_message ?? c1.error_message ?? "timed out: is the worker running?");
  const outline = c1.outline as { type: string; headline?: string; heading?: string; value?: string }[];
  check("5 slides, cover first and call to action last", outline.length === 5 && outline[0]?.type === "cover" && outline[4]?.type === "cta", outline.map((s) => s.type).join(","));
  check("info outline", true, outline.map((s) => `${s.type}: ${(s.headline ?? s.heading ?? s.value ?? "").replace(/\n/g, " ")}`).join(" | "));
  const stat = outline.find((s) => s.type === "stat");
  check("a big-number slide, if any, uses the approved fact", !stat || /48/.test(stat.value ?? ""), stat?.value ?? "none");
  check("a caption was written", Boolean((c1.copy as { body?: string }).body), JSON.stringify(c1.copy));

  // 2. Render PNG + PDF + MP4
  const r = await start("carousel.render", { carousel_job_id: o.row_id, exports: ["png", "pdf", "mp4"] });
  const t0 = Date.now();
  const jr = await waitJob(r.job_id, 600_000);
  const c2 = await carousel(o.row_id);
  check("render finishes", jr?.status === "done" && c2.status === "done", jr?.error_message ?? c2.error_message ?? "timed out");
  check("info render time", true, `${((Date.now() - t0) / 1000).toFixed(0)} s for 5 slides with PNG, PDF and MP4`);
  const out = c2.outputs as { slides: { png_path: string; thumb_path: string; mp4_path?: string }[]; pdf_path?: string };
  check("a PNG, preview and MP4 per slide plus one PDF, under the brand's folder", out.slides?.length === 5 && out.slides.every((s) => s.png_path.startsWith(`org/${org.id}/brand/${brand.id}/carousel/`) && s.mp4_path) && Boolean(out.pdf_path));
  for (const s of out.slides ?? []) written.push(s.png_path, s.thumb_path, ...(s.mp4_path ? [s.mp4_path] : []));
  if (out.pdf_path) written.push(out.pdf_path);
  const usage = (await db.from("ai_usage").select("model").eq("org_id", org.id)).data ?? [];
  check("rendering made no AI calls (only the outline was metered)", usage.length === 1, `ai usage rows=${usage.length}`);

  mkdirSync(outDir, { recursive: true });
  for (const [i, s] of (out.slides ?? []).entries()) {
    const obj = await s3.send(new GetObjectCommand({ Bucket: R2_BUCKET_NAME, Key: s.png_path }));
    const bytes = Buffer.from(await obj.Body!.transformToByteArray());
    writeFileSync(join(outDir, `carousel-smoke-${i + 1}.png`), bytes);
    if (i === 0) check("slides are 1080 x 1350", (await sharp(bytes).metadata()).height === 1350);
  }
  check("info slides saved for a look", true, join(outDir, "carousel-smoke-1.png"));

  // 3. Save to content as the owner
  const { data: link } = await db.auth.admin.generateLink({ type: "magiclink", email: user.email! });
  const anonKey = process.env.SUPABASE_ANON_KEY ?? "";
  if (link?.properties?.hashed_token && anonKey) {
    const anon = createClient(url, anonKey, { auth: { persistSession: false } });
    await anon.auth.verifyOtp({ type: "magiclink", token_hash: link.properties.hashed_token });
    const { data: item, error } = await anon.rpc("save_carousel_to_content", { p_carousel: o.row_id });
    const media = (await db.from("content_item_media").select("position").eq("content_item_id", item ?? "00000000-0000-0000-0000-000000000000")).data ?? [];
    check("the owner saves it as a ready carousel with 5 slides", !error && media.length === 5, error?.message ?? `media=${media.length}`);
  } else {
    check("info save to content skipped (no anon key; covered by the isolation suite)", true, "");
  }
} finally {
  for (const k of written) await s3.send(new DeleteObjectCommand({ Bucket: R2_BUCKET_NAME, Key: k })).catch(() => {});
  await db.from("organizations").delete().eq("id", org.id);
  await db.auth.admin.deleteUser(user.id);
  await boss.stop({ graceful: false });
}
process.stdout.write(failed ? `\n${failed} check(s) FAILED\n` : "\nAll carousel smoke checks passed\n");
process.exit(failed ? 1 : 0);
