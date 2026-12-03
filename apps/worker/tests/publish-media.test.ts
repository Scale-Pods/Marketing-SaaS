import assert from "node:assert/strict";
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
          eq: async (_col: string, org: string) => ({ data: assets.filter((a) => ids.includes(a.id) && a.org_id === org), error: null }),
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
  process.stdout.write("publish media tests passed\n");
}

main().catch((e) => {
  process.stderr.write(`${e instanceof Error ? e.stack : String(e)}\n`);
  process.exit(1);
});
