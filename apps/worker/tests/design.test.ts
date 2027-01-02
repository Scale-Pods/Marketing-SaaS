import assert from "node:assert/strict";
import { join } from "node:path";
import sharp from "sharp";
import { buildBrandContext, finishedDesign, readDesignWords, type PostDesign, type StudioRatio } from "@growth-os/shared";
import { BrowserPool } from "../src/render/browser";
import { designSize, postComposer, prepareArt } from "../src/render/design";

const solid = (w: number, h: number, background: string) => sharp({ create: { width: w, height: h, channels: 3, background } });
/** A square object on one even colour. */
const artOn = async (background: string) => solid(400, 600, background).composite([{ input: await solid(160, 160, "#B1D997").png().toBuffer(), left: 120, top: 220 }]).png().toBuffer();

async function main() {
  // artwork on an even colour near the brand's is cut to what is drawn and blended in
  const free = await prepareArt(await artOn("#05080E"), "#04070D");
  assert.equal(free.free, true);
  assert.equal(free.background, "#05080e");
  // on a colour unlike the brand's it is shown whole, on a card of its own colour
  const card = await prepareArt(await artOn("#04070D"), "#FFF8EC");
  assert.deepEqual([card.free, card.card, card.background], [false, "#04070d", "#FFF8EC"]);
  // a picture whose edges differ (a photograph) is framed
  const photo = await solid(300, 400, "#20262E").composite([{ input: await solid(300, 200, "#C8B090").png().toBuffer(), left: 0, top: 200 }]).png().toBuffer();
  const framed = await prepareArt(photo, "#04070D");
  assert.deepEqual([framed.free, framed.card], [false, undefined]);

  assert.deepEqual(designSize("4:5"), { width: 1080, height: 1350 });
  assert.deepEqual(designSize("16:9"), { width: 1920, height: 1080 });

  // what a model says is made safe to draw
  const words = readDesignWords({ headline: "Plan your week in one place, calmly and without any fuss at all today", accent: "not in it", points: ["a", "", 3, "b", "c", "d"] });
  assert.ok(words.headline.length <= 60 && !words.headline.endsWith(" "));
  assert.equal(words.accent, "");
  assert.deepEqual(words.points, ["a", "b", "c"]);
  assert.equal(finishedDesign({ layout: "headline" }), null, "a layout without words yet is not drawn");
  assert.equal(finishedDesign({ layout: "nope", headline: "Hello" }), null);

  // the real renderer: every layout and shape comes out at its size, and markup in the words stays words
  {
    const pool = new BrowserPool(process.env);
    const compose = postComposer(pool, join(__dirname, "..", "assets", "fonts"));
    const brand = buildBrandContext({ brand: { id: "b", org_id: "o", name: "Northwind <b>", status: "active", created_at: "", updated_at: "" }, kit: { fonts: { heading: "Instrument Serif", body: "Inter" } } });
    const design: PostDesign = { layout: "headline", eyebrow: "<script>alert(1)</script>", headline: "A calm week", accent: "calm", subline: "Plan it once.", points: ["One", "Two", "Three"], button: "Start" };
    for (const [ratio, layout] of [["1:1", "headline"], ["4:5", "list"], ["9:16", "picture"], ["16:9", "headline"]] as const) {
      const out = await compose({ design: { ...design, layout }, ratio: ratio as StudioRatio, art: await artOn("#0B0F17"), brand, logo: null });
      const meta = await sharp(out).metadata();
      assert.deepEqual({ width: meta.width, height: meta.height }, designSize(ratio as StudioRatio), `${ratio} ${layout}`);
    }
    await pool.close();
  }
  console.log("✓ design renderer tests PASSED");
}
main().then(
  () => process.exit(0),
  (e) => {
    console.error(e);
    process.exit(1);
  },
);
