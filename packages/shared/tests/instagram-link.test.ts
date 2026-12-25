import assert from "node:assert/strict";
import { instagramPostLink } from "../src/instagram-link";
import { SPENDING_JOB_KINDS, JOB_KIND_TO_QUEUE } from "../src/queues";

const CODE = "C8xYz_1-Ab";
for (const link of [
  `https://www.instagram.com/p/${CODE}/`,
  `https://instagram.com/reel/${CODE}`,
  `https://www.instagram.com/reels/${CODE}/?igsh=abc123`,
  `  https://www.instagram.com/some.page_1/p/${CODE}/  `,
  `https://www.instagram.com/tv/${CODE}/`,
]) {
  assert.deepEqual(instagramPostLink(link), { shortcode: CODE, url: `https://www.instagram.com/p/${CODE}/` }, link);
}
for (const link of [
  "",
  "hello",
  `http://www.instagram.com/p/${CODE}/`,
  `https://evil.example/p/${CODE}/`,
  `https://www.instagram.com.evil.example/p/${CODE}/`,
  "https://www.instagram.com/some.page_1/",
  "https://www.instagram.com/stories/me/123456/",
  `https://www.instagram.com/p/${CODE}/extra/more`,
]) {
  assert.equal(instagramPostLink(link), null, link);
}

// every kind named as spending is a real job kind, and the free ones are not in it
for (const kind of SPENDING_JOB_KINDS) assert.ok(JOB_KIND_TO_QUEUE[kind], kind);
for (const free of ["media.normalize", "blog.publish", "comments.read", "dummy"]) assert.ok(!SPENDING_JOB_KINDS.has(free), free);

console.log("instagram link and spending job kinds: ok");
