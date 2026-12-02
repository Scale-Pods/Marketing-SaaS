import assert from "node:assert/strict";
import { emailSenderFromEnv, renderNotificationEmail, type OutgoingEmail } from "../src/notify/email";
import { sweepEmails, type ClaimedEmail, type EmailStore } from "../src/notify/send";

const warnings: string[] = [];
const log = { info() {}, warn: (m: string) => void warnings.push(m), error() {} };

function row(over: Partial<ClaimedEmail> = {}): ClaimedEmail {
  return { id: "n1", org_id: "o1", user_id: "u1", type: "assigned_for_review", title: "Review requested: Spring post", body: "Please check the tone", link: "/review?item=abc", email: "pat@example.com", org_name: "Acme", ...over };
}

class MemStore implements EmailStore {
  outcomes = new Map<string, { state: string; detail: string | null }>();
  constructor(private rows: ClaimedEmail[]) {}
  async claim() {
    const r = this.rows;
    this.rows = [];
    return r;
  }
  async finish(id: string, state: "sent" | "failed" | "skipped", detail: string | null) {
    this.outcomes.set(id, { state, detail });
  }
}

async function main() {
  // ---- the email is plain, safe and links only inside our own app ----------------------------------------
  {
    const m = renderNotificationEmail({ type: "x", title: "Approved: <b>Spring</b>\nBcc: evil@example.com", body: "Looks <script>alert(1)</script> good", link: "/review?item=abc", orgName: 'Acme "Co"' }, "https://app.example.com/");
    assert.ok(!m.subject.includes("\n"), "no line break can be smuggled into the subject");
    assert.ok(!m.html.includes("<script>") && !m.html.includes("<b>Spring"), "customer text is escaped in the HTML");
    assert.ok(m.html.includes("https://app.example.com/review?item=abc"), "the link points into the app");
    assert.ok(m.text.includes("https://app.example.com/settings/notifications"), "every email says how to change the settings");
    const ext = renderNotificationEmail({ type: "x", title: "t", body: null, link: "https://evil.example/phish", orgName: "Acme" }, "https://app.example.com");
    assert.ok(!ext.html.includes("evil.example") && !ext.text.includes("evil.example"), "an outside link is never put in an email");
    const proto = renderNotificationEmail({ type: "x", title: "t", body: null, link: "//evil.example", orgName: "Acme" }, "https://app.example.com");
    assert.ok(!proto.html.includes("evil.example"), "a protocol-relative link is refused too");
    const noApp = renderNotificationEmail({ type: "x", title: "t", body: "b", link: "/review", orgName: "Acme" }, null);
    assert.ok(!noApp.text.includes("Open it"), "no app address means no link");
  }

  // ---- every claimed email ends sent, failed or skipped, with a reason --------------------------------------
  {
    const sent: OutgoingEmail[] = [];
    const store = new MemStore([row({ id: "ok" }), row({ id: "boom", email: "bad@example.com" }), row({ id: "noaddr", email: null }), row({ id: "ok2", email: "kim@example.com" })]);
    const sender = {
      async send(m: OutgoingEmail) {
        if (m.to === "bad@example.com") throw new Error("Email address is not verified");
        sent.push(m);
      },
    };
    const s = await sweepEmails({ store, sender, appUrl: "https://app.example.com", log });
    assert.deepEqual(s, { sent: 2, failed: 1, skipped: 1 });
    assert.equal(store.outcomes.get("ok")!.state, "sent");
    assert.equal(store.outcomes.get("ok2")!.state, "sent", "one failure does not stop the others");
    assert.equal(store.outcomes.get("boom")!.state, "failed");
    assert.match(store.outcomes.get("boom")!.detail ?? "", /not verified/, "the reason is written on the row");
    assert.equal(store.outcomes.get("noaddr")!.state, "skipped");
    assert.deepEqual(sent.map((m) => m.to), ["pat@example.com", "kim@example.com"]);
    assert.ok(warnings.some((w) => w.includes("failed")), "a failed email is logged");
  }

  // ---- no email provider: nothing is pretended, everything is marked skipped with the reason ----------------------
  {
    const store = new MemStore([row({ id: "a" }), row({ id: "b" })]);
    const s = await sweepEmails({ store, sender: null, appUrl: null, log });
    assert.deepEqual(s, { sent: 0, failed: 0, skipped: 2 });
    assert.match(store.outcomes.get("a")!.detail ?? "", /not set up/);
  }

  // ---- provider settings ---------------------------------------------------------------------------------------------
  {
    assert.equal(emailSenderFromEnv({}), null, "no settings, no sender");
    assert.equal(emailSenderFromEnv({ SES_FROM_ADDRESS: "a@b.co", SES_REGION: "us-east-1" }), null, "half the settings is not enough");
    assert.ok(emailSenderFromEnv({ SES_FROM_ADDRESS: "a@b.co", SES_REGION: "us-east-1", AWS_ACCESS_KEY_ID: "k", AWS_SECRET_ACCESS_KEY: "s" }), "all four settings give a sender");
    assert.ok(emailSenderFromEnv({ EMAIL_PROVIDER: "fake", NODE_ENV: "development" }), "fake works outside production");
    assert.throws(() => emailSenderFromEnv({ EMAIL_PROVIDER: "fake", NODE_ENV: "production" }), /production/);
  }

  console.log("notification email tests passed");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
