import assert from "node:assert/strict";
import { AppError, EMPTY_CTA, type BlogContent } from "@growth-os/shared";
import { WebsiteError, type PictureId, type SitePost, type SiteWriter } from "@growth-os/shared/src/website";
import sharp from "sharp";
import { blogPublishHandler, writerFor, type BlogPublishStore, type ClaimedPublication } from "../src/blog/publish";
import { RetryableJobError, type HandlerContext } from "../src/runner";

const log = { info() {}, warn() {}, error() {} };
const id = (n: number) => `${String(n).repeat(8)}-1111-4111-8111-111111111111`;
const [ORG, JOB, POST, SITE, COVER, PIC] = [1, 2, 3, 4, 5, 6].map(id) as [string, string, string, string, string, string];
const content: BlogContent = {
  title: "Launch", category: "News", author: "", excerpt: "", metaTitle: "", metaDescription: "", coverAssetId: COVER, coverAlt: "Cover", faqs: [], cta: EMPTY_CTA, template: "classic", theme: "light",
  body: [{ type: "paragraph", text: [{ text: "Hello" }] }, { type: "image", assetId: PIC, alt: "Pic", caption: "" }],
};

/** A website and our records of it, with a switch to break one step. */
function setup(over: Partial<ClaimedPublication> = {}) {
  const steps: string[] = [];
  const saved: { remoteId: string | null; media: Record<string, PictureId> } = { remoteId: over.remoteId ?? null, media: over.media ?? {} };
  const onSite = new Map<string, SitePost | null>(saved.remoteId ? [[saved.remoteId, null]] : []);
  const library = new Map<PictureId, string>(Object.values(saved.media).map((n) => [n, `https://s.example/${n}.png`]));
  let next = 100;
  let fail: { step: string; error: Error } | null = null;
  const step = (name: string) => {
    if (fail?.step === name) {
      const { error } = fail;
      fail = null;
      throw error;
    }
    steps.push(name);
  };
  const website: SiteWriter = {
    picturesStillThere: async (ids) => new Map(ids.filter((n) => library.has(n)).map((n) => [n, library.get(n)!])),
    async addPicture(f) {
      step(`picture:${f.name}:${f.alt}`);
      library.set(++next, `https://s.example/${next}.png`);
      return { id: next, url: library.get(next)! };
    },
    async start(mark) {
      step(`start:${mark}`);
      onSite.set(String(++next), null);
      return String(next);
    },
    async write(remote, post, live) {
      if (!onSite.has(remote)) throw new WebsiteError("gone", "gone");
      step(`write:${remote}`);
      onSite.set(remote, post);
      return { url: "https://s.example/launch/", live };
    },
  };
  const store: BlogPublishStore = {
    async claim(_job, version) {
      step(`claim:${version}`);
      return { id: "pub", orgId: ORG, siteId: SITE, slug: "launch", content, date: "2026-12-25T00:00:00.000Z", site: { kind: "wordpress", url: "https://s.example", apiUrl: "https://s.example/wp-json/", settings: {} }, ...over, remoteId: saved.remoteId, media: { ...saved.media } };
    },
    login: async () => ({ login: "maya", secret: "s" }),
    async picture(org, asset) {
      assert.equal(org, ORG);
      return { type: asset === COVER ? "image/png" : "image/jpeg", bytes: Buffer.from("x") };
    },
    async remember(_job, _pub, patch) {
      if (patch.remoteId !== undefined) steps.push(`remember:${patch.remoteId}`);
      Object.assign(saved, patch);
    },
    async complete(_job, _pub, r) {
      step(`complete:${r.version}:${r.live}`);
    },
    async needsReconnect(site) {
      steps.push(`reconnect:${site}`);
    },
  };
  const run = (live = true) =>
    blogPublishHandler({ store, log, writer: () => website })({
      job: { id: JOB, org_id: ORG, brand_id: null, kind: "blog.publish", status: "running", input_ref: { postId: POST, siteId: SITE, version: 3, live }, created_by: null },
      heartbeat: async () => {},
    } as HandlerContext);
  return { run, website, steps, saved, onSite, library, store, breakAt: (s: string, error: Error) => (fail = { step: s, error }) };
}
const down = () => new WebsiteError("down", "The website could not be reached.");

async function main() {
  // pictures first, then a hidden draft we remember, then the text, and "published" only at the end
  {
    const t = setup();
    const res = await t.run();
    assert.deepEqual(t.steps, ["claim:3", "picture:launch-1.png:Cover", "picture:launch-2.jpg:Pic", "start:growth-os-pub", "remember:103", "write:103", "complete:3:true"]);
    assert.deepEqual(res.output, { publicationId: "pub", url: "https://s.example/launch/", live: true });
    assert.equal(res.costCredits, undefined, "it is free");
    const post = t.onSite.get("103")!;
    assert.deepEqual([post.slug, post.date, post.content.title], ["launch", "2026-12-25T00:00:00.000Z", "Launch"]);
    assert.deepEqual(post.picture(PIC), { id: 102, url: "https://s.example/102.png" });
    assert.equal(post.picture("other"), null);
  }

  // sending it again changes the same post and does not send the pictures twice
  {
    const t = setup();
    await t.run();
    t.steps.length = 0;
    await t.run();
    assert.deepEqual(t.steps, ["claim:3", "write:103", "complete:3:true"]);
    assert.equal(t.onSite.size, 1);
    // a picture deleted from the website's library is sent again
    t.library.delete(102);
    t.steps.length = 0;
    await t.run();
    assert.deepEqual(t.steps, ["claim:3", "picture:launch-2.jpg:Pic", "write:103", "complete:3:true"]);
  }

  // the website stops answering halfway: a retry goes on from there, with one post in the end
  for (const at of ["picture:launch-2.jpg:Pic", "start:growth-os-pub", "write:103"]) {
    const t = setup();
    t.breakAt(at, down());
    await assert.rejects(t.run(), (e) => e instanceof RetryableJobError && /tried several times/.test(e.publicMessage ?? ""), at);
    assert.ok(!t.steps.some((s) => s.startsWith("complete")), "never marked published before it is");
    await t.run();
    assert.equal(t.steps.filter((s) => s === "picture:launch-1.png:Cover").length, 1, at);
    assert.equal(t.onSite.size, 1, at);
    assert.ok(t.steps.at(-1)!.startsWith("complete"));
  }

  // deleted on the website: it is put there again
  {
    const t = setup({ remoteId: "55", media: {} });
    t.onSite.clear();
    await t.run();
    assert.ok(t.steps.includes("start:growth-os-pub") && t.steps.at(-1) === "complete:3:true");
    assert.notEqual(t.saved.remoteId, "55");
  }

  // a login that stopped working is not tried again, and the website is marked
  {
    const t = setup();
    t.breakAt("start:growth-os-pub", new WebsiteError("login", "WordPress did not accept the login."));
    await assert.rejects(t.run(), (e) => e instanceof AppError && !(e instanceof RetryableJobError) && /connect it again in Channels/.test(e.message));
    assert.ok(t.steps.includes(`reconnect:${SITE}`));
  }

  // nothing is sent when the database refuses, the login is gone, or a picture cannot be read
  {
    const t = setup();
    t.breakAt("claim:3", new AppError("VALIDATION_ERROR", "This post was changed after it was approved.", 400));
    await assert.rejects(t.run(), /changed after/);
    assert.deepEqual(t.steps, []);

    const noLogin = setup();
    noLogin.store.login = async () => null;
    await assert.rejects(noLogin.run(), /connected again/);
    assert.deepEqual(noLogin.steps, ["claim:3"]);

    const noPicture = setup();
    noPicture.store.picture = async () => null;
    await assert.rejects(noPicture.run(), /pictures could not be read/);
    assert.equal(noPicture.onSite.size, 0);
  }
  // a picture over the website's limit goes there as a smaller JPEG
  {
    const t = setup();
    const noise = await sharp({ create: { width: 700, height: 700, channels: 3, background: "#fff", noise: { type: "gaussian", mean: 128, sigma: 60 } } }).png().toBuffer();
    const sent: { name: string; type: string; size: number }[] = [];
    Object.assign(t.website, { maxPictureBytes: Math.round(noise.length / 2) });
    const add = t.website.addPicture;
    t.website.addPicture = (f) => (sent.push({ name: f.name, type: f.type, size: f.bytes.length }), add(f));
    t.store.picture = async () => ({ type: "image/png", bytes: noise });
    await t.run();
    assert.ok(sent.every((s) => s.name.endsWith(".jpg") && s.type === "image/jpeg" && s.size <= noise.length / 2), JSON.stringify(sent));
    Object.assign(t.website, { maxPictureBytes: 100 });
    t.library.clear();
    await assert.rejects(t.run(), /too large for that website/);
  }

  // each kind of website gets its own way of writing; settings that cannot be read stop it
  {
    const site = { url: "https://s.example", apiUrl: "https://s.example/wp-json/", settings: {} };
    assert.equal(writerFor({ ...site, kind: "wordpress" }, { login: "a", secret: "b" }).maxPictureBytes, undefined);
    assert.throws(() => writerFor({ ...site, kind: "webflow" }, { login: "", secret: "b" }), /settings of that website/);
    const settings = { siteId: "a".repeat(24), collectionId: "b".repeat(24), collectionSlug: "blog", collectionName: "Blog", fields: { body: "post-body" } };
    assert.equal(writerFor({ ...site, kind: "webflow", settings }, { login: "", secret: "b" }).maxPictureBytes, 4 * 1024 * 1024);
  }
  console.info("✓ blog publish tests passed");
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
