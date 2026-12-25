import assert from "node:assert/strict";
import { postActions, preselectedChannels } from "../src";

// what a post offers, by where it is (the database has the last word on every change)
const none = { retry: false, reschedule: false, postNow: false, cancel: null };
assert.deepEqual(postActions("scheduled", true), { retry: false, reschedule: true, postNow: true, cancel: "schedule" });
assert.deepEqual(postActions("draft", true), { retry: false, reschedule: true, postNow: true, cancel: "post" });
assert.deepEqual(postActions("canceled", true), { retry: false, reschedule: true, postNow: true, cancel: null });
assert.deepEqual(postActions("failed", true), { retry: true, reschedule: true, postNow: false, cancel: null });
// on its way, or out: nothing to change
assert.deepEqual(postActions("publishing", true), none);
assert.deepEqual(postActions("published", true), none);
// view-only people get no actions anywhere
for (const status of ["draft", "scheduled", "publishing", "published", "failed", "canceled"]) assert.deepEqual(postActions(status, false), none, status);

// which channel is ticked for a ready post: never a platform it was not written for, never two at once
const accounts = [
  { id: "ig", platform: "instagram", status: "active" },
  { id: "li", platform: "linkedin", status: "active" },
  { id: "lip", platform: "linkedin_page", status: "active" },
  { id: "x-off", platform: "x", status: "expired" },
];
assert.deepEqual(preselectedChannels(accounts, "instagram"), ["ig"]);
assert.deepEqual(preselectedChannels(accounts, "linkedin"), ["li"], "one of the two, not both");
assert.deepEqual(preselectedChannels(accounts.filter((a) => a.id !== "li"), "linkedin"), ["lip"], "a company page is LinkedIn too");
assert.deepEqual(preselectedChannels(accounts, "x"), [], "its channel needs reconnecting: the person chooses");
assert.deepEqual(preselectedChannels(accounts, "facebook"), []);
assert.deepEqual(preselectedChannels(accounts, null), [], "no platform and several channels: the person chooses");
assert.deepEqual(preselectedChannels([accounts[0]!], null), ["ig"], "only one channel there is");

console.log("✓ post action tests passed");
