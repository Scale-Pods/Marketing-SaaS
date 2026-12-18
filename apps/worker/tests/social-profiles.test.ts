import assert from "node:assert/strict";
import type { ScrapeModel } from "@growth-os/shared";
import type { RunActor } from "../src/apify/client";
import { PROFILE_ACTORS, apifySocialReader, socialReaderFromEnv } from "../src/research/social-profiles";

// A fake data service: nothing here reaches the internet or costs anything. The item shapes follow each tool's published examples.
function fake(answers: Partial<Record<string, unknown[] | Error>>) {
  const calls: { actor: string; input: Record<string, unknown>; maxChargeUsd: number }[] = [];
  const run: RunActor = async (actor, input, opts) => {
    calls.push({ actor, input: input as Record<string, unknown>, maxChargeUsd: opts.maxChargeUsd });
    const a = answers[actor] ?? [];
    if (a instanceof Error) throw a;
    return a;
  };
  const charges: [ScrapeModel, number][] = [];
  const charge = async (m: ScrapeModel, u: number) => void charges.push([m, u]);
  return { reader: apifySocialReader(run), calls, charges, charge };
}

async function main() {
  {
    const f = fake({ [PROFILE_ACTORS.instagram]: [{ fullName: "Acme", biography: "Robots\nfor small factories", followersCount: 1200, postsCount: 40, latestPosts: [{ type: "Image", caption: "Hello", likesCount: 5, commentsCount: 1, timestamp: "2026-12-01T10:00:00.000Z" }] }] });
    const out = await f.reader.read("instagram", "instagram.com/acme/", f.charge);
    assert.deepEqual(f.calls[0]!.input, { resultsType: "details", directUrls: ["https://www.instagram.com/acme"], resultsLimit: 1 });
    assert.match(out, /Followers: 1200/);
    assert.match(out, /2026-12-01 \| Image \| 5 likes, 1 comments \| Hello/);
    assert.deepEqual(f.charges, [["apify/instagram", 1]]);
    assert.ok(f.calls[0]!.maxChargeUsd > 0, "every run has a spending ceiling");
  }
  {
    const f = fake({ [PROFILE_ACTORS.instagram]: [{ error: "not_found" }] });
    await assert.rejects(f.reader.read("instagram", "https://www.instagram.com/nobody", f.charge), /could not be found/);
    assert.equal(f.charges.length, 0, "nothing found, nothing billed");
  }
  {
    // the posts search failing still leaves the page details, and says so
    const f = fake({ [PROFILE_ACTORS.facebookPage]: [{ title: "Acme Page", followers: 30 }], [PROFILE_ACTORS.facebookPosts]: new Error("boom") });
    const out = await f.reader.read("facebook", "https://www.facebook.com/profile.php?id=61578870099078", f.charge);
    assert.match(out, /Page name: Acme Page/);
    assert.match(out, /posts could not be read/);
    assert.deepEqual(f.charges, [["apify/facebook-page", 1]]);
  }
  {
    const f = fake({ [PROFILE_ACTORS.linkedinCompany]: [{ name: "Acme", followerCount: 90, specialities: ["Automation", "AI"] }], [PROFILE_ACTORS.linkedinPosts]: [{ content: "We hired", postedAt: { date: "2026-11-30T00:00:00.000Z" }, engagement: { likes: 3, comments: 0, shares: 1 } }] });
    const out = await f.reader.read("linkedin", "https://www.linkedin.com/company/acme", f.charge);
    assert.match(out, /Specialities: Automation, AI/);
    assert.match(out, /2026-11-30 \| 3 likes, 0 comments, 1 shares \| We hired/);
    assert.deepEqual(f.charges, [["apify/linkedin-company", 1], ["apify/linkedin", 1]]);
    await assert.rejects(f.reader.read("linkedin", "https://www.linkedin.com/in/a-person", f.charge), /not a LinkedIn page/);
  }
  {
    const f = fake({ [PROFILE_ACTORS.youtube]: [{ title: "Demo", viewCount: 100, date: "2026-11-01", channelName: "Acme", numberOfSubscribers: 12, duration: "00:01:00" }] });
    const out = await f.reader.read("youtube", "https://www.youtube.com/@Acme", f.charge);
    assert.match(out, /Subscribers: 12/);
    assert.match(out, /100 views \| Demo/);
    assert.deepEqual(f.charges, [["apify/youtube", 1]]);
  }
  {
    const f = fake({ [PROFILE_ACTORS.x]: [{ text: "Shipping today", likeCount: 2, createdAt: "Fri Nov 27 10:00:00 +0000 2026", author: { name: "Acme", followers: 7 } }] });
    const out = await f.reader.read("twitter", "https://twitter.com/Acme_co", f.charge);
    assert.deepEqual(f.calls[0]!.input.searchTerms, ["from:Acme_co"]);
    assert.match(out, /Followers: 7/);
    assert.match(out, /2026-11-27 \| 2 likes \| Shipping today/);
    assert.deepEqual(f.charges, [["apify/x-profile", 1]]);
    const none = fake({ [PROFILE_ACTORS.x]: [{ noResults: true }] });
    await assert.rejects(none.reader.read("twitter", "https://x.com/Acme_co", none.charge), /No recent posts/);
  }
  {
    assert.equal(socialReaderFromEnv({}), null, "without a key there is no reader");
    assert.throws(() => socialReaderFromEnv({ NODE_ENV: "production", TREND_COLLECTORS: "fake" }), /not allowed/);
    assert.ok(socialReaderFromEnv({ TREND_COLLECTORS: "fake" }));
  }
  console.log("✓ social profile reader tests PASSED");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
