import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import sharp from "sharp";
import type { SupabaseClient } from "@supabase/supabase-js";
import { SocialError } from "@growth-os/social";
import { supabasePublishStore } from "../src/publish-store";
import type { PostRecord } from "../src/publish";
import type { ObjectStore } from "../src/r2";

/** Only what mediaFor reads: media_assets rows filtered by id and workspace. */
function fakeDb(assets: { id: string; org_id: string; path: string; kind: string }[]) {
  return {
    from: () => ({
      select: () => ({
        in: (_c: string, ids: string[]) => ({
          eq: (_col: string, org: string) => {
            const data = assets.filter((a) => ids.includes(a.id) && a.org_id === org);
            // the video look-up asks for one kind more: videos made of AI clips
            return Object.assign(Promise.resolve({ data, error: null }), { eq: async (_mode: string, mode: string) => ({ data: data.filter((a) => a.kind === mode), error: null }) });
          },
        }),
      }),
    }),
  } as unknown as SupabaseClient;
}

const signed: string[] = [];
const objects = { signedGet: async (path: string) => (signed.push(path), `https://files.test/${path}`) } as unknown as ObjectStore;

function post(over: Partial<PostRecord>): PostRecord {
  return {
    id: "p1", org_id: "org-1", brand_id: "b1", social_account_id: "a1", content_item_id: null, caption: "x", media: [], platform_options: {},
    status: "publishing", attempts: 1, provider_post_id: null, ...over,
  };
}

const refused = (p: Promise<unknown>) => assert.rejects(p, (e: unknown) => e instanceof SocialError && e.code === "MEDIA_INVALID");

/** A post says it was made with AI when one of our studios made a picture for it with AI, and only then. */
async function aiLabel() {
  const store = supabasePublishStore(fakeDb([{ id: "v-clips", org_id: "org-1", path: "", kind: "clips" }, { id: "v-slides", org_id: "org-1", path: "", kind: "motion" }]), objects);
  const from = async (...paths: string[]) => (await store.mediaFor(post({ content_item_id: "c1", media: paths.map((path) => ({ path, kind: /mp4$/.test(path) ? "video" : "image" })) }))).map((m) => m.ai === true);
  const at = "org/org-1/brand/b1";
  assert.deepEqual(await from(`${at}/studio/s1/1.jpg`, `${at}/uploads/own.jpg`), [true, false], "an AI picture, next to the customer's own");
  assert.deepEqual(await from(`${at}/carousel/c1/1.png`), [false], "slides are drawn from a design");
  assert.deepEqual(await from(`${at}/video/v-clips/out.mp4`), [true]);
  assert.deepEqual(await from(`${at}/video/v-slides/out.mp4`), [false], "a video of moving slides");
}

/** Instagram takes only JPEG and X only pictures up to 5 MB: a copy is made for them, the original stays as it was. */
async function pictures() {
  const see = { width: 64, height: 64, channels: 4 as const, background: { r: 0, g: 0, b: 0, alpha: 0 } };
  const png = await sharp({ create: see }).png().toBuffer();
  const noise = await sharp(randomBytes(1600 * 1600 * 3), { raw: { width: 1600, height: 1600, channels: 3 } }).png().toBuffer();
  assert.ok(noise.length > 5 * 1024 * 1024, "the test picture really is over 5 MB");
  const files = new Map<string, Buffer>([["org/org-1/clear.png", png], ["org/org-1/huge.png", noise], ["org/org-1/broken.png", Buffer.from("not a picture")]]);
  const read: string[] = [];
  const written: { path: string; body: Buffer; type: string }[] = [];
  const store = supabasePublishStore(fakeDb([]), {
    get: async (path) => (read.push(path), files.get(path)!),
    put: async (path, body, type) => void written.push({ path, body, type }),
    signedGet: async (path) => `https://files.test/${path}`,
  });
  const from = (path: string, kind = "image") => post({ content_item_id: "c1", media: [{ path, kind }] });

  const ig = await store.mediaFor(from("org/org-1/clear.png"), "instagram");
  assert.deepEqual(ig, [{ url: "https://files.test/org/org-1/clear.png.publish.jpg", type: "image" }]);
  assert.equal(written[0]!.type, "image/jpeg");
  assert.equal((await sharp(written[0]!.body).metadata()).format, "jpeg");
  const corner = await sharp(written[0]!.body).raw().toBuffer();
  assert.ok(corner[0]! > 240, "see-through areas become white, not black");

  // nothing to do: a JPEG for Instagram, a PNG for a platform that takes it, a small PNG for X, a video
  read.length = 0;
  written.length = 0;
  await store.mediaFor(from("org/org-1/photo.jpg"), "instagram");
  await store.mediaFor(from("org/org-1/clear.png"), "facebook");
  await store.mediaFor(from("org/org-1/v.mp4", "video"), "instagram");
  assert.deepEqual(read, []);
  const small = await store.mediaFor(from("org/org-1/clear.png"), "x");
  assert.equal(small[0]!.url, "https://files.test/org/org-1/clear.png");
  assert.deepEqual(written, []);

  const big = await store.mediaFor(from("org/org-1/huge.png"), "x");
  assert.equal(big[0]!.url, "https://files.test/org/org-1/huge.png.publish.jpg");
  assert.ok(written[0]!.body.length <= 5 * 1024 * 1024);

  await refused(store.mediaFor(from("org/org-1/broken.png"), "instagram"));
  read.length = 0;
  await refused(store.mediaFor(from("org/org-2/secret.png"), "instagram"));
  assert.deepEqual(read, [], "another workspace's file is never opened");
}

async function main() {
  const store = supabasePublishStore(fakeDb([{ id: "m1", org_id: "org-1", path: "org/org-1/up.png", kind: "post-image" }]), objects);

  // a post made from content carries file paths copied from the approved item
  const items = await store.mediaFor(
    post({ content_item_id: "c1", media: [{ path: "org/org-1/a.jpg", kind: "image" }, { path: "org/org-1/v.mp4", kind: "video" }, { path: "org/org-1/d.pdf", kind: "pdf" }] }),
  );
  assert.deepEqual(items.map((i) => i.type), ["image", "video", "pdf"], "kinds are kept, in order");
  assert.equal(items[0]!.url, "https://files.test/org/org-1/a.jpg");

  // another workspace's file is never signed
  signed.length = 0;
  await refused(store.mediaFor(post({ content_item_id: "c1", media: [{ path: "org/org-2/secret.jpg", kind: "image" }] })));
  await refused(store.mediaFor(post({ content_item_id: "c1", media: [{ path: "org/org-1/../org-2/secret.jpg", kind: "image" }] })));
  assert.deepEqual(signed, [], "nothing was signed");

  // a path on a post that did not come from content is refused, not trusted
  await refused(store.mediaFor(post({ media: [{ path: "org/org-1/a.jpg", kind: "image" }] })));

  // an entry we cannot read stops the post: it must never go out without its picture
  await refused(store.mediaFor(post({ media: [{ something: "else" }] })));

  // composer uploads still resolve by asset id
  const uploaded = await store.mediaFor(post({ media: [{ asset_id: "m1" }] }));
  assert.deepEqual(uploaded, [{ url: "https://files.test/org/org-1/up.png", type: "image" }]);
  await refused(store.mediaFor(post({ media: [{ asset_id: "missing" }] })));

  assert.deepEqual(await store.mediaFor(post({})), [], "no media is fine");
  await aiLabel();
  await pictures();
  process.stdout.write("publish media tests passed\n");
}

main().catch((e) => {
  process.stderr.write(`${e instanceof Error ? e.stack : String(e)}\n`);
  process.exit(1);
});
