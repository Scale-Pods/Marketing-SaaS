import assert from "node:assert/strict";
import { isEmailLinkSession, loginCodeFrom, loginCodeSendResult, mfaRequiredFor, passwordProblem } from "../src/auth-rules";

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

// The emailed sign-in code: digits only, spaces from copying are forgiven.
assert.equal(loginCodeFrom("123456"), "123456");
assert.equal(loginCodeFrom(" 123 456 "), "123456");
assert.equal(loginCodeFrom("12345678"), "12345678");
for (const bad of ["", "12345", "123456789", "12345a", "123456; drop", null, undefined]) assert.equal(loginCodeFrom(bad), null, String(bad));

// Asking for a code must not say whether an account exists.
assert.equal(loginCodeSendResult(null), "sent");
assert.equal(loginCodeSendResult({ code: "otp_disabled", status: 422 }), "sent", "no account: the same answer as for one");
assert.equal(loginCodeSendResult({ code: "over_email_send_rate_limit", status: 429 }), "wait");
assert.equal(loginCodeSendResult({ status: 429 }), "wait");
assert.equal(loginCodeSendResult({ code: "captcha_failed", status: 400 }), "captcha");
// anything else is a failure: nothing may claim a code was sent
assert.equal(loginCodeSendResult({ code: "unexpected_failure", status: 500 }), "failed");
assert.equal(loginCodeSendResult({ status: 422 }), "failed");

console.info("✓ auth rules tests PASSED");
