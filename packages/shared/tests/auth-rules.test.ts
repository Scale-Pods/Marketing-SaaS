import assert from "node:assert/strict";
import { isEmailLinkSession, mfaRequiredFor, passwordProblem } from "../src/auth-rules";

// Two-factor: owners and admins must use it unless it is switched off with the exact word "off".
for (const role of ["owner", "admin"]) {
  assert.equal(mfaRequiredFor(role, undefined), true, `${role} with no setting`);
  assert.equal(mfaRequiredFor(role, "on"), true);
  // Anything that is not exactly "off" keeps it on: a typo must never switch security off.
  for (const almost of ["", "OFF", "Off", "false", "0", "no", " off", "off "]) {
    assert.equal(mfaRequiredFor(role, almost), true, `${role} with ${JSON.stringify(almost)}`);
  }
  assert.equal(mfaRequiredFor(role, "off"), false);
}
for (const role of ["editor", "reviewer", "viewer"]) {
  assert.equal(mfaRequiredFor(role, undefined), false, role);
  assert.equal(mfaRequiredFor(role, "off"), false);
}

// New passwords: at least 10 characters, typed the same twice.
assert.equal(passwordProblem("long-enough-1", "long-enough-1"), null);
assert.match(passwordProblem("short", "short")!, /at least 10/);
assert.match(passwordProblem("123456789", "123456789")!, /at least 10/);
assert.match(passwordProblem("long-enough-1", "long-enough-2")!, /do not match/);
assert.match(passwordProblem("", "")!, /at least 10/);
assert.match(passwordProblem("x".repeat(73), "x".repeat(73))!, /72/);

// Setting a password without the old one: only for a session opened from an emailed link within the last hour.
const now = 1_800_000_000_000;
const at = (method: string, minutesAgo: number) => ({ method, timestamp: now / 1000 - minutesAgo * 60 });
assert.equal(isEmailLinkSession([at("recovery", 1)], now), true);
assert.equal(isEmailLinkSession([at("otp", 5)], now), true);
assert.equal(isEmailLinkSession([at("totp", 0), at("otp", 5)], now), true, "still true after the authenticator code");
assert.equal(isEmailLinkSession([at("password", 1)], now), false, "an ordinary sign-in cannot skip the old password");
assert.equal(isEmailLinkSession([at("password", 1), at("totp", 0)], now), false);
assert.equal(isEmailLinkSession([at("recovery", 90)], now), false, "an old link session is not enough");
assert.equal(isEmailLinkSession([], now), false);
assert.equal(isEmailLinkSession(undefined, now), false);
assert.equal(isEmailLinkSession(["recovery"], now), false, "no time means no");

console.info("✓ auth rules tests PASSED");
