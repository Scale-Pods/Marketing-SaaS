import assert from "node:assert/strict";
import { AI_APP_RIGHTS, backTo, connectSchema, isDocumentId, readClientDocument, readRegistration, redirectAllowed, stepNeedsButton, usableRedirect, withFullLinks } from "../src";
import { fetchPublicJson } from "../src/web-text";

async function main() {
  // where a person may be sent back to
  for (const ok of ["https://claude.ai/api/mcp/auth_callback", "http://localhost:3118/callback", "http://127.0.0.1/callback"]) assert.ok(usableRedirect(ok), ok);
  for (const bad of ["http://claude.ai/x", "javascript:alert(1)", "data:text/html,x", "https://a:b@claude.ai/x", "https://claude.ai/x#y", "myapp://callback", "", "http://localhost.evil.com/x", "//evil.com"]) assert.ok(!usableRedirect(bad), bad);
  const reg = ["https://claude.ai/api/mcp/auth_callback", "http://localhost/callback"];
  assert.ok(redirectAllowed(reg, reg[0]!) && redirectAllowed(reg, "http://localhost:53111/callback"));
  for (const bad of ["https://claude.ai/api/mcp/auth_callback/", "https://claude.ai:444/api/mcp/auth_callback", "https://claude.ai/api/mcp/auth_callback?x=1", "http://localhost:5/other", "http://127.0.0.1:5/callback", "https://evil.com/callback"]) assert.ok(!redirectAllowed(reg, bad), bad);

  // registering: a name is only what the app says, so nothing in it can pass for our own words
  assert.deepEqual(readRegistration({ client_name: " Claude\u202e<b> ", redirect_uris: [reg[0]] }), { name: "Claudeb", host: "claude.ai", redirects: [reg[0]] });
  assert.equal(readRegistration({ redirect_uris: ["http://localhost:1/cb"] })!.host, "a program on this computer");
  for (const bad of [null, {}, { redirect_uris: [] }, { redirect_uris: ["https://ok.com/x", "http://evil.com/x"] }, { redirect_uris: "https://ok.com" }]) assert.equal(readRegistration(bad), null);

  // an app known by its own document
  const id = "https://claude.ai/oauth/client.json";
  assert.ok(isDocumentId(id) && !isDocumentId("https://claude.ai") && !isDocumentId("http://claude.ai/x") && !isDocumentId("dcr_x"));
  assert.equal(readClientDocument(id, { client_id: id, client_name: "Claude", redirect_uris: ["https://other.com/cb"] })!.host, "claude.ai");
  assert.equal(readClientDocument(id, { client_id: "https://claude.ai/oauth/other.json", client_name: "Claude", redirect_uris: [reg[0]] }), null);

  // that document is fetched from public addresses only, over https, without following redirects
  const answer = (init: ResponseInit, body = "{}") => ({ fetch: async () => new Response(init.status === 302 ? null : body, init), resolve: async (h: string) => (h === "inside.com" ? ["10.0.0.1"] : ["93.184.216.34"]) });
  const json = { headers: { "content-type": "application/json" } };
  assert.deepEqual(await fetchPublicJson("https://ok.com/a", answer(json, '{"a":1}')), { a: 1 });
  await assert.rejects(fetchPublicJson("http://ok.com/a", answer(json)));
  await assert.rejects(fetchPublicJson("https://inside.com/a", answer(json)));
  await assert.rejects(fetchPublicJson("https://169.254.169.254/a", answer(json)));
  await assert.rejects(fetchPublicJson("https://ok.com/a", answer({ status: 302, headers: { location: "https://ok.com/b" } })));
  await assert.rejects(fetchPublicJson("https://ok.com/a", answer({ headers: { "content-type": "text/html" } })));

  // connecting needs the modern proof, never the plain one
  const good = { response_type: "code", client_id: id, redirect_uri: reg[0], code_challenge: "a".repeat(43), code_challenge_method: "S256", state: "s" };
  assert.ok(connectSchema.safeParse(good).success);
  for (const bad of [{ code_challenge_method: "plain" }, { code_challenge_method: undefined }, { code_challenge: "short" }, { response_type: "token" }]) assert.ok(!connectSchema.safeParse({ ...good, ...bad }).success);
  assert.equal(backTo("https://a.com/cb?x=1", { code: "c d", state: undefined, iss: "https://g.com" }), "https://a.com/cb?x=1&code=c+d&iss=https%3A%2F%2Fg.com");

  // what always needs the person's own button
  assert.ok(stepNeedsButton("schedule_posts", {}) && stepNeedsButton("repeat_plans", {}) && stepNeedsButton("make_posts", { approve: true }) && stepNeedsButton("make_posts", {}));
  assert.ok(!stepNeedsButton("make_posts", { approve: false }) && !stepNeedsButton("build_plan", {}) && !stepNeedsButton("create_task", {}));
  assert.deepEqual(AI_APP_RIGHTS.map((r) => r.id), ["look", "prepare", "act"]);

  // links work from outside
  assert.deepEqual(withFullLinks({ link: "/review", list: ["/board?ticket=1", "and/or"], n: 1, t: "Posts are approved in Creative Review (/review).", none: null }, "https://g.com/"), { link: "https://g.com/review", list: ["https://g.com/board?ticket=1", "and/or"], n: 1, t: "Posts are approved in Creative Review (https://g.com/review).", none: null });
  console.log("ai-apps: all checks passed");
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
