import assert from "node:assert/strict";
import { appBaseUrl, redirectBase } from "../src";

const code = (fn: () => unknown) => {
  try {
    fn();
  } catch (e) {
    return (e as { message: string }).message;
  }
  return null;
};

// the address is the origin: no trailing slash, no path, no query
assert.equal(appBaseUrl("https://marketing.scalepods.tech"), "https://marketing.scalepods.tech");
assert.equal(appBaseUrl("https://marketing.scalepods.tech/"), "https://marketing.scalepods.tech");
assert.equal(appBaseUrl(" https://marketing.scalepods.tech/app?x=1 "), "https://marketing.scalepods.tech");
assert.equal(appBaseUrl("http://localhost:3000"), "http://localhost:3000", "plain http is fine for local work");

// missing or unusable: say which setting and what to put there
assert.match(code(() => appBaseUrl(undefined))!, /NEXT_PUBLIC_APP_URL.*not set/i);
assert.match(code(() => appBaseUrl("   "))!, /not set/i);
assert.match(code(() => appBaseUrl("marketing.scalepods.tech"))!, /not a valid web address/i, "a bare host is not an address");
assert.match(code(() => appBaseUrl("ftp://x.example"))!, /not a valid web address/i);
assert.match(code(() => appBaseUrl("javascript:alert(1)"))!, /not a valid web address/i);

// platforms that only take https say so, naming the platform and the current value
assert.equal(appBaseUrl("https://x.example", { requireHttps: true, platformName: "Meta" }), "https://x.example");
const refused = code(() => appBaseUrl("http://localhost:3000", { requireHttps: true, platformName: "Meta" }))!;
assert.match(refused, /Meta only accepts https/i);
assert.ok(refused.includes("http://localhost:3000"), "it shows the address it found");
assert.ok(code(() => appBaseUrl(undefined, { requireHttps: true })) !== null);

// redirects after a login use the configured address; if it is missing or broken they fall back to where the request came from
assert.equal(redirectBase("https://marketing.scalepods.tech/", "http://localhost:3000"), "https://marketing.scalepods.tech");
assert.equal(redirectBase(undefined, "https://abc.tunnel.example"), "https://abc.tunnel.example");
assert.equal(redirectBase("nonsense", "https://abc.tunnel.example"), "https://abc.tunnel.example");

console.log("✓ app address tests PASSED");
