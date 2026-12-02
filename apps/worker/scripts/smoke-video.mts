// End-to-end smoke test for Video Studio through the REAL queue and worker:
//   1. a real AI storyboard (cheapest text model, a fraction of a cent)
//   2. AI clips made by the FREE fake provider (test-pattern footage), with a voiceover, music, logo and on-screen words,
//      joined and stored in R2, with real credit settlement
//   3. a motion video from a carousel's slides (real headless browser + ffmpeg, no AI)
//   4. saved to content as the owner
// The worker must be running with VIDEO_PROVIDER=fake (the real Veo is never called by this script).
//   pnpm --filter @growth-os/worker smoke:video [output-folder]
// Creates a disposable workspace and removes it (and its files) afterwards.
import { spawnSync } from "node:child_process";
import { createHmac, randomUUID } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createClient } from "@supabase/supabase-js";
import { PgBoss } from "pg-boss";
import { DeleteObjectCommand, GetObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import sharp from "sharp";

const url = process.env.SUPABASE_URL!;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY!;
const dbUrl = process.env.DATABASE_URL!;
if (!url || !key || !dbUrl) throw new Error("SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY and DATABASE_URL are required");
if (!/^https?:\/\/(127\.0\.0\.1|localhost)/.test(url)) throw new Error("Local database only.");
const { R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_BUCKET_NAME } = process.env;
if (!R2_ACCOUNT_ID || !R2_ACCESS_KEY_ID || !R2_SECRET_ACCESS_KEY || !R2_BUCKET_NAME) throw new Error("R2 settings are required.");
const outDir = process.argv[2] ?? ".";
const jwtSecret = process.env.LOCAL_JWT_SECRET ?? "super-secret-jwt-token-with-at-least-32-characters-long";
const container = process.env.LOCAL_DB_CONTAINER ?? "supabase_db_growth-os-saas";

const db = createClient(url, key, { auth: { persistSession: false } });
const s3 = new S3Client({ region: "auto", endpoint: `https://${R2_ACCOUNT_ID}.r2.cloudflarestorage.com`, credentials: { accessKeyId: R2_ACCESS_KEY_ID, secretAccessKey: R2_SECRET_ACCESS_KEY } });
const boss = new PgBoss({ connectionString: dbUrl, max: 2, schedule: false, supervise: false, migrate: false });
await boss.start();

let failed = 0;
const check = (name: string, ok: boolean, detail = "") => {
  if (!ok) failed++;
  process.stdout.write(`${ok ? "PASS" : "FAIL"}  ${name}${detail && (!ok || name.startsWith("info")) ? `  (${detail})` : ""}\n`);
};

/** Setup SQL for the pieces only the auth service normally creates (a user). Local database only. */
function sql(q: string) {
  const r = spawnSync("docker", ["exec", "-i", container, "psql", "-U", "postgres", "-v", "ON_ERROR_STOP=1", "-At", "-q"], { input: q, encoding: "utf8" });
  if (r.status !== 0) throw new Error(`setup sql failed: ${r.stderr}`);
  return r.stdout.trim();
}
function userJwt(sub: string) {
  const b = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
  const head = b({ alg: "HS256", typ: "JWT" });
  const body = b({ sub, role: "authenticated", aud: "authenticated", exp: Math.floor(Date.now() / 1000) + 3600 });
  return `${head}.${body}.${createHmac("sha256", jwtSecret).update(`${head}.${body}`).digest("base64url")}`;
}

const slug = `vid-${randomUUID().slice(0, 8)}`;
const userId = randomUUID();
sql(`insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at, raw_app_meta_data, raw_user_meta_data) values ('${userId}', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', '${slug}@smoke.test', '', now(), now(), now(), '{}', '{}');`);
const org = (await db.from("organizations").insert({ name: "Video smoke", slug, created_by: userId }).select("id").single()).data!;
await db.from("memberships").insert({ org_id: org.id, user_id: userId, role: "owner" });
const brand = (await db.from("brands").insert({ org_id: org.id, name: "Northwind Coffee" }).select("id").single()).data!;
await db.from("brand_kits").upsert({ org_id: org.id, brand_id: brand.id, colors: { primary: "#C8102E", secondary: "#F2A900", accent: "#F2A900", background: "#1B1B1B", text: "#FFFFFF" } }, { onConflict: "brand_id" });
await db.from("brand_profiles").upsert({ org_id: org.id, brand_id: brand.id, description: "A neighbourhood coffee roaster.", industry: "Coffee" }, { onConflict: "brand_id" });
await db.rpc("credits_grant", { p_org: org.id, p_amount: 300, p_ref: "smoke" });

const written: string[] = [];
const logoKey = `org/${org.id}/brand/${brand.id}/logo/smoke-logo.png`;
const logo = await sharp({ create: { width: 420, height: 120, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
  .composite([{ input: Buffer.from(`<svg width="420" height="120"><rect x="0" y="20" width="80" height="80" rx="18" fill="#C8102E"/><rect x="100" y="42" width="300" height="36" rx="8" fill="#FFFFFF"/></svg>`), top: 0, left: 0 }])
  .png()
  .toBuffer();
await s3.send(new PutObjectCommand({ Bucket: R2_BUCKET_NAME, Key: logoKey, Body: logo, ContentType: "image/png" }));
written.push(logoKey);
await db.from("media_assets").insert({ org_id: org.id, brand_id: brand.id, path: logoKey, kind: "logo", content_type: "image/png", size_bytes: logo.length });

async function start(kind: string, input: Record<string, unknown>) {
  const { data, error } = await db.rpc("start_video_job", { p_kind: kind, p_org: org.id, p_brand: brand.id, p_user: userId, p_input: input });
  if (error || !data?.[0]) throw new Error(`start_video_job: ${error?.message}`);
  const queue = kind === "video.storyboard" ? "ai.text" : kind === "video.generate" ? "ai.video" : "render.video";
  await boss.send(queue, { jobId: data[0].job_id }, { retryLimit: 3, retryDelay: 15, retryBackoff: true });
  return data[0] as { job_id: string; row_id: string };
}
async function waitJob(id: string, ms = 420_000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    const { data } = await db.from("jobs").select("status, error_message, cost_credits").eq("id", id).single();
    if (data && (data.status === "done" || data.status === "failed")) return data;
    await new Promise((r) => setTimeout(r, 2000));
  }
  return null;
}
const video = async (id: string) => (await db.from("video_jobs").select("*").eq("id", id).single()).data!;
const balance = async () => (await db.from("credit_balance").select("balance").eq("org_id", org.id).maybeSingle()).data?.balance ?? 0;
async function getObject(k: string) {
  const o = await s3.send(new GetObjectCommand({ Bucket: R2_BUCKET_NAME, Key: k }));
  return Buffer.from(await o.Body!.transformToByteArray());
}

try {
  // 1. Storyboard
  const bal0 = await balance();
  const sb = await start("video.storyboard", { topic: "Why fresh roasted coffee tastes better", platform: "instagram", video_type: "problem-fix", aspect_ratio: "9:16", engine: "gemini-omni-1.2-flash", resolution: "720p", shot_count: 3, seconds: 4, voiceover: true, voice_id: "Charon", music: true, estimate_usd: 0.65 });
  const js = await waitJob(sb.job_id);
  const v1 = await video(sb.row_id);
  check("storyboard finishes and is ready for review", js?.status === "done" && v1.status === "draft_ready", js?.error_message ?? v1.error_message ?? "timed out: is the worker running with VIDEO_PROVIDER=fake?");
  const shots = v1.shots as { seconds: number; scene: string; prompt: string; on_screen_text: string; status: string }[];
  check("3 shots of 4 seconds", shots.length === 3 && shots.every((s) => s.seconds === 4 && s.status === "pending"), JSON.stringify(shots.map((s) => s.seconds)));
  check("info storyboard", true, shots.map((s) => `"${s.on_screen_text}": ${s.scene.slice(0, 70)}…`).join(" | "));
  check("the camera direction and the brand's colour grade were added by code", shots.every((s) => /Cinematography:/.test(s.prompt) && /Colour grade: near-black shadows/.test(s.prompt) && !/#[0-9a-f]{6}/i.test(s.prompt)));
  check("no scene asks for words or a logo in the picture", shots.every((s) => !/["“”]|\b(logo|caption|subtitle|lettering)\b/i.test(s.scene)));
  check("a voiceover script and a caption were written", Boolean(v1.voice_script) && Boolean((v1.copy as { body?: string }).body), `script="${String(v1.voice_script).slice(0, 60)}"`);
  const sbSpent = bal0 - (await balance());
  check("info storyboard cost", true, `${sbSpent} credit(s)`);

  // 2. AI clips (free fake provider), voiceover + music, joined with logo and words
  const bal1 = await balance();
  const gen = await start("video.generate", { video_job_id: sb.row_id, estimate_usd: 0.65 });
  const jg = await waitJob(gen.job_id);
  const v2 = await video(sb.row_id);
  check("the video is made", jg?.status === "done" && v2.status === "done", jg?.error_message ?? v2.error_message ?? "timed out");
  const out = v2.outputs as { video_path: string; thumb_path: string; seconds: number; width: number; height: number };
  const sh2 = v2.shots as { status: string; clip_path: string; cost_usd: number }[];
  check("every shot was made and saved under the brand's folder", sh2.every((s) => s.status === "done" && s.clip_path?.startsWith(`org/${org.id}/brand/${brand.id}/video/`)));
  check("voiceover and music were made", Boolean((v2.audio as { voice_path?: string }).voice_path) && Boolean((v2.audio as { music_path?: string }).music_path));
  check("a 12 second 720 x 1280 video", Math.abs(out.seconds - 12) < 0.5 && out.width === 720 && out.height === 1280, `${out.seconds}s ${out.width}x${out.height}`);
  for (const s of sh2) written.push(s.clip_path);
  written.push(out.video_path, out.thumb_path, (v2.audio as { voice_path: string }).voice_path, (v2.audio as { music_path: string }).music_path);
  mkdirSync(outDir, { recursive: true });
  writeFileSync(join(outDir, "video-smoke.mp4"), await getObject(out.video_path));
  check("info the finished video was saved for a look", true, join(outDir, "video-smoke.mp4"));
  const ledger = (await db.from("credit_ledger").select("kind, amount").eq("org_id", org.id).eq("job_id", gen.job_id)).data ?? [];
  const reserved = -(ledger.find((l) => l.kind === "reserve")?.amount ?? 0);
  const spent = bal1 - (await balance());
  check("info video cost", true, `reserved ${reserved} credit(s), charged ${spent}, shots cost $${sh2.reduce((n, s) => n + Number(s.cost_usd), 0).toFixed(2)}`);
  check("one reservation, settled at about the estimate, and the video records its cost", ledger.filter((l) => l.kind === "reserve").length === 1 && ledger.some((l) => l.kind === "adjust") && spent > 0 && spent <= reserved && Number(v2.cost_usd) > 0.6 && Number(v2.cost_usd) < 0.7, `cost_usd=${v2.cost_usd}`);
  const usage = (await db.from("ai_usage").select("model").eq("job_id", gen.job_id)).data ?? [];
  check("usage was recorded per service (clips, voice, music)", usage.length === 3, usage.map((u) => u.model).join(", "));

  // a second run of the finished video makes nothing and charges nothing
  const bal2 = await balance();
  await db.from("video_jobs").update({ status: "failed" }).eq("id", sb.row_id);
  const again = await start("video.generate", { video_job_id: sb.row_id, estimate_usd: 0 });
  const ja = await waitJob(again.job_id);
  check("making it again only joins the finished shots and charges nothing", ja?.status === "done" && bal2 === (await balance()) && Number((await video(sb.row_id)).cost_usd) === Number(v2.cost_usd), `balance ${bal2} -> ${await balance()}`);
  const v3 = await video(sb.row_id);
  written.push((v3.outputs as { video_path: string }).video_path, (v3.outputs as { thumb_path: string }).thumb_path);

  // 3. Motion video from a carousel's slides (no AI)
  const outline = [
    { type: "cover", eyebrow: "Winter roast", headline: "Brew it\nbetter", subhead: "A short guide." },
    { type: "step", label: "STEP 1", heading: "Grind fresh", items: [{ heading: "Burr grinder", body: "Even grounds, even taste." }] },
    { type: "cta", eyebrow: "Try it", headline: "Visit the shop", action: "Book a tasting" },
  ];
  const car = (await db.from("carousel_jobs").insert({ org_id: org.id, brand_id: brand.id, status: "draft_ready", topic: "Brewing guide", platform: "instagram", aspect_ratio: "4:5", slide_count: 3, outline }).select("id").single()).data!;
  const bal3 = await balance();
  const mo = await start("video.motion", { carousel_job_id: car.id, voiceover: false, music: false });
  const jm = await waitJob(mo.job_id, 600_000);
  const m = await video(mo.row_id);
  check("the motion video is made", jm?.status === "done" && m.status === "done", jm?.error_message ?? m.error_message ?? "timed out");
  const mout = m.outputs as { video_path: string; thumb_path: string; seconds: number; width: number; height: number };
  check("slides joined, 1080 x 1350, about 10 seconds", Math.abs(mout.seconds - 10.2) < 0.7 && mout.width === 1080 && mout.height === 1350, `${mout.seconds}s ${mout.width}x${mout.height}`);
  check("a motion video with no voice or music cost nothing", bal3 === (await balance()) && Number(m.cost_usd) === 0, `balance ${bal3} -> ${await balance()}`);
  written.push(mout.video_path, mout.thumb_path);
  writeFileSync(join(outDir, "video-smoke-motion.mp4"), await getObject(mout.video_path));

  // 4. Save to content as the owner (a signed-in session; the function checks access itself)
  const owner = createClient(url, key, { auth: { persistSession: false }, global: { headers: { Authorization: `Bearer ${userJwt(userId)}` } } });
  const { data: item, error } = await owner.rpc("save_video_to_content", { p_video: sb.row_id });
  const media = (await db.from("content_item_media").select("kind").eq("content_item_id", item ?? "00000000-0000-0000-0000-000000000000")).data ?? [];
  check("the owner saves it as a ready video post", !error && media.length === 1 && media[0]!.kind === "video", error?.message ?? `media=${media.length}`);

  const l = (await db.from("credit_ledger").select("job_id, kind").eq("org_id", org.id).in("kind", ["reserve", "adjust", "release"])).data ?? [];
  const res = new Set(l.filter((x) => x.kind === "reserve").map((x) => x.job_id));
  const set = new Set(l.filter((x) => x.kind !== "reserve").map((x) => x.job_id));
  check("every reservation was settled or released", [...res].every((j) => set.has(j)), `reserved=${res.size} settled=${set.size}`);
  check("the balance never went negative", (await balance()) >= 0, `balance=${await balance()}`);
} finally {
  for (const k of written) await s3.send(new DeleteObjectCommand({ Bucket: R2_BUCKET_NAME, Key: k })).catch(() => {});
  await db.from("organizations").delete().eq("id", org.id);
  try {
    sql(`delete from auth.users where id = '${userId}';`);
  } catch {
    /* best effort */
  }
  await boss.stop({ graceful: false });
}
process.stdout.write(failed ? `\n${failed} check(s) FAILED\n` : "\nAll video smoke checks passed\n");
process.exit(failed ? 1 : 0);
