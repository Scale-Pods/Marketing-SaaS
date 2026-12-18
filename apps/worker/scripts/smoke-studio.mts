// End-to-end smoke test for AI Studio (P07a): a REAL brief (cheapest text model) and ONE REAL image (cheapest image
// model, medium quality), through the real queue and worker, stored in R2 and stamped with the test brand's logo.
//   (worker running)    pnpm --filter @growth-os/worker smoke:studio [output-folder]
// Costs about 2 US cents. Creates two disposable workspaces and removes them (and the files) afterwards.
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
if (!R2_ACCOUNT_ID || !R2_ACCESS_KEY_ID || !R2_SECRET_ACCESS_KEY || !R2_BUCKET_NAME) throw new Error("R2 settings are required (images are stored there).");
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

const written: string[] = [];
async function makeOrg(name: string, brandName: string, colors: Record<string, string>) {
  const slug = `std-${randomUUID().slice(0, 8)}`;
  const user = (await db.auth.admin.createUser({ email: `${slug}@smoke.test`, password: randomUUID(), email_confirm: true })).data.user!;
  const org = (await db.from("organizations").insert({ name, slug, created_by: user.id }).select("id").single()).data!;
  await db.from("memberships").insert({ org_id: org.id, user_id: user.id, role: "owner" });
  const brand = (await db.from("brands").insert({ org_id: org.id, name: brandName }).select("id").single()).data!;
  await db.from("brand_kits").upsert({ org_id: org.id, brand_id: brand.id, colors }, { onConflict: "brand_id" });
  await db.rpc("credits_grant", { p_org: org.id, p_amount: 100, p_ref: "smoke" });
  return { user, org, brand };
}

const A = await makeOrg("Studio smoke A", "Northwind Coffee", { primary: "#C8102E", secondary: "#F2A900", accent: "#F2A900", background: "#1B1B1B", text: "#FFFFFF" });
const B = await makeOrg("Studio smoke B", "Globex Turbines", { primary: "#0055FF", secondary: "#00CC88", accent: "#00CC88", background: "#FFFFFF", text: "#000000" });
await db.from("brand_profiles").upsert({ org_id: A.org.id, brand_id: A.brand.id, description: "A neighbourhood coffee roaster.", industry: "Coffee" }, { onConflict: "brand_id" });
await db.from("brand_profiles").upsert({ org_id: B.org.id, brand_id: B.brand.id, description: "Wind turbine maintenance for utilities.", industry: "Energy" }, { onConflict: "brand_id" });

// A test logo for brand A (a white mark), uploaded to R2 and registered like a real upload
const logoKey = `org/${A.org.id}/brand/${A.brand.id}/logo/smoke-logo.png`;
const logo = await sharp({ create: { width: 400, height: 160, channels: 4, background: { r: 255, g: 255, b: 255, alpha: 0.95 } } }).png().toBuffer();
await s3.send(new PutObjectCommand({ Bucket: R2_BUCKET_NAME, Key: logoKey, Body: logo, ContentType: "image/png" }));
written.push(logoKey);
await db.from("media_assets").insert({ org_id: A.org.id, brand_id: A.brand.id, path: logoKey, kind: "logo", content_type: "image/png", size_bytes: logo.length, width: 400, height: 160 });

async function start(kind: string, org: string, brand: string, user: string, input: Record<string, unknown>) {
  const { data, error } = await db.rpc("start_studio_job", { p_kind: kind, p_org: org, p_brand: brand, p_user: user, p_input: input });
  if (error || !data?.[0]) throw new Error(`start_studio_job: ${error?.message}`);
  await boss.send(kind === "studio.brief" ? "ai.text" : "ai.image", { jobId: data[0].job_id }, { retryLimit: 3, retryDelay: 15, retryBackoff: true });
  return data[0] as { job_id: string; row_id: string };
}
async function waitJob(id: string, ms = 240_000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    const { data } = await db.from("jobs").select("status, error_message, cost_credits").eq("id", id).single();
    if (data && (data.status === "done" || data.status === "failed")) return data;
    await new Promise((r) => setTimeout(r, 2000));
  }
  return null;
}
const balance = async (org: string) => (await db.from("credit_balance").select("balance").eq("org_id", org).maybeSingle()).data?.balance ?? 0;
const studio = async (id: string) => (await db.from("studio_jobs").select("*").eq("id", id).single()).data!;

try {
  const brief = { topic: "Our new single-origin winter roast is in the shop this week", platform: "instagram", aspect_ratio: "4:5", style_id: "editorial-photo", model: "gpt-image-2.6-flare", variant_count: 1 };

  // 1. Brief for brand A (and one for brand B, to check that nothing leaks between brands)
  const bA = await start("studio.brief", A.org.id, A.brand.id, A.user.id, brief);
  const bB = await start("studio.brief", B.org.id, B.brand.id, B.user.id, { ...brief, topic: "Our technicians cut turbine downtime this winter" });
  const [jA, jB] = await Promise.all([waitJob(bA.job_id), waitJob(bB.job_id)]);
  check("brief finishes", jA?.status === "done" && jB?.status === "done", jA?.error_message ?? jB?.error_message ?? "timed out: is the worker running?");
  const sA = await studio(bA.row_id);
  const sB = await studio(bB.row_id);
  check("brief is ready for review", sA.status === "draft_ready" && Boolean(sA.image_prompt), sA.error_message ?? sA.status);
  check("info brief A", true, `hook="${sA.copy?.hook}" | subject="${sA.subject}"`);
  check("the look's art direction and brand A's palette are in the image prompt", /Editorial photography/.test(sA.image_prompt) && sA.image_prompt.includes("#C8102E"));
  const textA = JSON.stringify([sA.copy, sA.subject, sA.image_prompt]);
  const textB = JSON.stringify([sB.copy, sB.subject, sB.image_prompt]);
  check("brand A's post never mentions brand B (and the reverse)", !/globex|turbine/i.test(textA) && !/northwind|coffee/i.test(textB), `A has B: ${/globex|turbine/i.test(textA)}, B has A: ${/northwind|coffee/i.test(textB)}`);
  check("brand B's prompt uses brand B's palette only", sB.image_prompt.includes("#0055FF") && !sB.image_prompt.includes("#C8102E"));

  // 2. Generate one real image for brand A
  const bal0 = await balance(A.org.id);
  const g = await start("studio.generate", A.org.id, A.brand.id, A.user.id, { studio_job_id: bA.row_id });
  const jg = await waitJob(g.job_id);
  const sg = await studio(bA.row_id);
  check("image generation finishes", jg?.status === "done" && sg.status === "done", jg?.error_message ?? sg.error_message ?? "timed out");
  const out = sg.outputs?.[0];
  check("one image stored under brand A's folder", Boolean(out?.path?.startsWith(`org/${A.org.id}/brand/${A.brand.id}/studio/`)), out?.path);
  check("the logo was stamped", out?.stamped === true);
  check("cropped to exactly 4:5", out && Math.abs(out.width / out.height - 0.8) < 0.01, out && `${out.width}x${out.height}`);
  if (out) {
    for (const k of [out.path, out.raw_path, out.thumb_path]) written.push(k);
    const obj = await s3.send(new GetObjectCommand({ Bucket: R2_BUCKET_NAME, Key: out.path }));
    const bytes = Buffer.from(await obj.Body!.transformToByteArray());
    mkdirSync(outDir, { recursive: true });
    const file = join(outDir, "studio-smoke-northwind.jpg");
    writeFileSync(file, bytes);
    check("info the stamped image was saved for a look", true, file);
  }

  // 3. Money: estimate before = reserve; charged once; ledger matches the job
  const spent = bal0 - (await balance(A.org.id));
  const ledger = (await db.from("credit_ledger").select("kind, amount").eq("org_id", A.org.id).eq("job_id", g.job_id)).data ?? [];
  const reserved = -(ledger.find((l) => l.kind === "reserve")?.amount ?? 0);
  const usd = ((await db.from("ai_usage").select("cost_usd").eq("job_id", g.job_id)).data ?? []).reduce((a, u) => a + Number(u.cost_usd), 0);
  check("info image cost", true, `reserved ${reserved} credit(s), charged ${spent}, about $${usd.toFixed(4)}`);
  check("charged no more than the estimate, and what the job and studio row record", spent <= reserved && spent === jg?.cost_credits && spent === sg.cost_credits, `spent=${spent} job=${jg?.cost_credits} studio=${sg.cost_credits}`);
  check("the reservation was settled", ledger.some((l) => l.kind === "adjust"));

  // 4. Save to content (as the real owner, through their own session rules)
  const { data: link } = await db.auth.admin.generateLink({ type: "magiclink", email: A.user.email! });
  const anon = createClient(url, process.env.SUPABASE_ANON_KEY ?? process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? "", { auth: { persistSession: false } });
  if (link?.properties?.hashed_token && (process.env.SUPABASE_ANON_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY)) {
    await anon.auth.verifyOtp({ type: "magiclink", token_hash: link.properties.hashed_token });
    const { data: item, error } = await anon.rpc("save_studio_to_content", { p_studio: bA.row_id, p_variant: 0 });
    check("the owner saves it as a ready content item", !error && Boolean(item), error?.message);
  } else {
    check("info save to content skipped (no anon key in this environment; covered by the isolation suite)", true, "");
  }
} finally {
  for (const k of written) await s3.send(new DeleteObjectCommand({ Bucket: R2_BUCKET_NAME, Key: k })).catch(() => {});
  for (const x of [A, B]) {
    await db.from("organizations").delete().eq("id", x.org.id);
    await db.auth.admin.deleteUser(x.user.id);
  }
  await boss.stop({ graceful: false });
}
process.stdout.write(failed ? `\n${failed} check(s) FAILED\n` : "\nAll studio smoke checks passed\n");
process.exit(failed ? 1 : 0);
