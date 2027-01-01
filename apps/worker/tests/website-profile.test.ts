import assert from "node:assert/strict";
import { AppError, websiteDetailsFrom } from "@growth-os/shared";
import type { GatewayDeps } from "@growth-os/ai";
import { websiteProfileHandler } from "../src/website-profile";
import { fetchPage, parsePage, type FetchDeps } from "../src/web-text";
import type { HandlerContext } from "../src/runner";

const HOME = `<html><head><title>Acme &amp; Co</title><meta content='Robots for bakeries' name="description"><style>a{}</style></head><body>
<a href="/about">About</a> <a class=x href='services'>Services</a> <a href="https://instagram.com/acme">Insta</a> <a href="https://www.facebook.com/sharer/sharer.php?u=x">Share</a>
<a href="mailto:hi@acme.com">Mail</a> <a href="tel:+911234567890">Call</a> <a href="javascript:alert(1)">x</a> <a href="#top">Top</a> <a href="https://evil.example/about">Partner</a> <a name="no-link">n</a>
<p>${"We build robots that knead bread for bakeries. ".repeat(5)}</p></body></html>`;

// ---- a page with its links ----
const parsed = parsePage(HOME, "https://acme.com/");
assert.equal(parsed.title, "Acme & Co");
assert.equal(parsed.description, "Robots for bakeries");
assert.deepEqual(parsed.links, ["https://acme.com/about", "https://acme.com/services", "https://instagram.com/acme", "https://www.facebook.com/sharer/sharer.php?u=x", "mailto:hi@acme.com", "tel:+911234567890", "https://evil.example/about"]);
assert.ok(parsed.text.includes("knead bread") && !parsed.text.includes("a{}"));
const began = Date.now();
for (const broken of ["<a ".repeat(100_000), "<a href=x ".repeat(30_000), "<meta ".repeat(50_000), "<title>".repeat(40_000), '<a href="'.repeat(30_000), "<script>".repeat(37_000), "<!--".repeat(75_000), "<".repeat(300_000)]) parsePage(broken, "https://acme.com/");
assert.ok(Date.now() - began < 2_000, `a broken page does not keep the server busy (${Date.now() - began} ms)`);

const ORG = "11111111-1111-1111-1111-111111111111";
const BRAND = "22222222-2222-2222-2222-222222222222";
const words = { tagline: "Robots for bakeries", industry: "Robotics", description: "Builds robots that knead bread.", products_services: "Kneading robot", target_audience: "Bakeries", brand_voice_summary: null };

function run(pages: Record<string, string | number>, o: { input?: unknown; answer?: unknown; name?: string | null; resolve?: FetchDeps["resolve"] } = {}) {
  const money: string[] = [];
  const asked: string[] = [];
  const read: string[] = [];
  const gateway: GatewayDeps = {
    ledger: { async reserve() { money.push("reserve"); }, async settle() { money.push("settle"); }, async release() { money.push("release"); } },
    usage: { record: async () => {} },
    costs: { get: async (model) => ({ model, unit: "per_1k_tokens", usdPerUnit: 0.0005 }) },
    providerFor: () => ({ generate: async (r) => { asked.push(r.user); return { text: JSON.stringify(o.answer ?? words), inputTokens: 2000, outputTokens: 300 }; } }),
    sleep: async () => {},
  };
  const web: FetchDeps = {
    resolve: o.resolve ?? (async () => ["93.184.216.34"]),
    fetch: async (url) => {
      read.push(url);
      const page = pages[url];
      if (page === undefined) throw new Error("no such page");
      return typeof page === "number" ? new Response("", { status: page }) : new Response(page, { status: 200, headers: { "content-type": "text/html" } });
    },
  };
  const handler = websiteProfileHandler({ brandName: async (org, brand) => (org === ORG && brand === BRAND ? (o.name === undefined ? "Acme" : o.name) : null), gateway, model: "fake", fetchPage: (u) => fetchPage(u, web), log: { info() {}, warn() {}, error() {} } });
  const job = { id: "99999999-9999-4999-8999-999999999999", org_id: ORG, brand_id: BRAND, created_by: null, input_ref: o.input ?? { website: "acme.com" } };
  return { money, asked, read, result: handler({ job, heartbeat: async () => {} } as unknown as HandlerContext) };
}
const refused = (e: unknown, like: RegExp) => e instanceof AppError && like.test(e.message);

async function main() {
  // the whole way: three pages of this website, words from the AI, links from the page
  const a = run({ "https://acme.com/": HOME, "https://acme.com/about": "<p>Two bakers began it.</p>", "https://acme.com/services": "<a href='https://x.com/acme'>X</a>" });
  const res = await a.result;
  assert.deepEqual(a.read, ["https://acme.com/", "https://acme.com/about", "https://acme.com/services"], "never another website");
  assert.deepEqual(a.money, ["reserve", "settle"]);
  assert.ok(res.costCredits! >= 1);
  const d = websiteDetailsFrom(res.output)!;
  assert.equal(d.description, words.description);
  assert.deepEqual(d.social_urls, { instagram: "https://www.instagram.com/acme", twitter: "https://x.com/acme" });
  assert.deepEqual([d.contact_email, d.contact_phone, d.website], ["hi@acme.com", "+911234567890", "https://acme.com"]);
  assert.ok(a.asked[0]!.includes("Two bakers began it."));

  // a further page that fails is left out
  const b = await run({ "https://acme.com/": HOME, "https://acme.com/about": 500 }).result;
  assert.deepEqual(websiteDetailsFrom(b.output)!.pages, ["https://acme.com/"]);

  // everything that stops it before the AI costs nothing and says what to do
  for (const [name, r, like] of [
    ["down", run({}), /could not reach.*yourself.*Nothing was charged/i],
    ["missing", run({ "https://acme.com/": 404 }), /answered 404.*Nothing was charged/],
    ["empty", run({ "https://acme.com/": "<div id=root></div>" }), /not enough words.*Nothing was charged/],
    ["bad address", run({}, { input: { website: "file:///etc/passwd" } }), /does not look right/],
    ["no address", run({}, { input: {} }), /does not look right/],
    ["our own network", run({ "https://acme.com/": HOME }, { resolve: async () => ["169.254.169.254"] }), /not allowed.*Nothing was charged/],
    ["another workspace's brand", run({ "https://acme.com/": HOME }, { name: null }), /could not be found/],
  ] as const) {
    await assert.rejects(r.result, (e: unknown) => refused(e, like), name);
    assert.deepEqual([r.money, r.asked], [[], []], `${name}: no AI, no charge`);
  }

  // an answer that says nothing is asked for once more, then refused without a charge
  const c = run({ "https://acme.com/": HOME, "https://acme.com/about": 500 }, { answer: { tagline: "Hi" } });
  await assert.rejects(c.result, (e: unknown) => refused(e, /Nothing was charged/));
  assert.equal(c.asked.length, 2);
  assert.deepEqual(c.money, ["reserve", "release"]);

  console.log("✓ website profile tests passed");
}
void main();
