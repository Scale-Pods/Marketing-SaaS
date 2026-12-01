import assert from "node:assert/strict";
import { BATCH_MAX_ITEMS, batchImageCount, normalizePlatform, selectBatchItems } from "../src";

const today = "2026-12-01";
const cal = [
  { scheduled_date: "2026-11-30", platform: "linkedin", content_type: "post", title: "Yesterday" },
  { scheduled_date: "2026-12-01", platform: "LinkedIn", content_type: "post", title: "Today" },
  { scheduled_date: "2026-12-03", platform: "instagram", content_type: "carousel", title: "Carousel" },
  { scheduled_date: "2026-12-04", platform: "instagram", content_type: "reel", title: "A reel" },
  { scheduled_date: "2026-12-05", platform: "tiktok", content_type: "post", title: "TikTok post" },
  { scheduled_date: "2026-12-07", platform: "twitter", content_type: "post", title: "Last day" },
  { scheduled_date: "2026-12-08", platform: "facebook", content_type: "post", title: "Next week" },
  { scheduled_date: null, platform: "facebook", content_type: "post", title: "Undated" },
];

// ---- default: this week only ---------------------------------------------------------------
{
  const r = selectBatchItems(cal, { today });
  assert.deepEqual(r.items.map((i) => i.title), ["Today", "Carousel", "Last day"]);
  assert.equal(r.items[1]!.postType, "carousel");
  assert.equal(r.items[1]!.aspectRatio, "4:5", "Instagram defaults to 4:5");
  assert.equal(r.items[2]!.platform, "x", "twitter is X");
  assert.deepEqual(r.skipped.map((s) => s.title), ["A reel", "TikTok post"]);
  assert.match(r.skipped[0]!.reason, /never made automatically/, "video is never auto-made");
  assert.match(r.skipped[1]!.reason, /not supported/);
}

// ---- ticked items: exactly those, dates ignored -----------------------------------------------
{
  const r = selectBatchItems(cal, { today, indexes: [7, 6, 6, 99] });
  assert.deepEqual(r.items.map((i) => i.calendarIndex), [6, 7], "unique, in order, unknown indexes ignored");
}

// ---- never more than the cap in one batch -----------------------------------------------------
{
  const many = Array.from({ length: 20 }, (_, i) => ({ scheduled_date: today, platform: "linkedin", content_type: "post", title: `P${i}` }));
  const r = selectBatchItems(many, { today });
  assert.equal(r.items.length, BATCH_MAX_ITEMS);
  assert.equal(r.skipped.length, 20 - BATCH_MAX_ITEMS);
}

// ---- pictures counted for the price -----------------------------------------------------------
{
  const r = selectBatchItems(cal, { today });
  assert.deepEqual(batchImageCount(r.items, "images"), { singles: 2, carouselSlides: 5 });
  assert.deepEqual(batchImageCount(r.items, "caption"), { singles: 0, carouselSlides: 0 });
}
assert.equal(normalizePlatform("LinkedIn Page"), "linkedin");
assert.equal(normalizePlatform("myspace"), null);

process.stdout.write("✓ content batch tests PASSED\n");
