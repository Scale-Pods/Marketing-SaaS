import assert from "node:assert/strict";
import { CLIENT_STAGES, CLIENT_STAGE_ORDER, clientBriefSchema, clientCommentSchema, clientDecideSchema, clientInviteSchema, clientProjectsSchema } from "../src";

const id = "7f80f598-2f65-43ab-babd-7b62bc7912fa";

// the words a client sees, and nothing about the team's own columns
assert.deepEqual(CLIENT_STAGE_ORDER, ["review", "changes", "production", "approved", "delivered", "on_hold"]);
assert.deepEqual(CLIENT_STAGE_ORDER.map((s) => CLIENT_STAGES[s]), ["Awaiting your review", "Changes in progress", "In production", "Approved", "Delivered", "On hold"]);

assert.equal(clientInviteSchema.parse({ email: " Ann@Client.COM ", name: " Ann ", projectIds: [id] }).email, "ann@client.com");
assert.ok(!clientInviteSchema.safeParse({ email: "ann", name: "Ann", projectIds: [id] }).success);
assert.ok(!clientInviteSchema.safeParse({ email: "a@b.co", name: "  ", projectIds: [id] }).success);
assert.ok(!clientInviteSchema.safeParse({ email: "a@b.co", name: "Ann", projectIds: [] }).success);
assert.ok(!clientInviteSchema.safeParse({ email: "a@b.co", name: "Ann", projectIds: [id], orgId: id }).success, "the workspace never comes from the browser");
assert.ok(clientProjectsSchema.safeParse({ clientId: id, projectIds: [] }).success, "a client can be shown nothing for a while");

assert.ok(clientDecideSchema.safeParse({ ticketId: id, versionId: id, approve: true, note: "" }).success);
assert.ok(clientDecideSchema.safeParse({ ticketId: id, versionId: id, approve: false, note: "Bigger logo" }).success);
assert.ok(!clientDecideSchema.safeParse({ ticketId: id, versionId: id, approve: false, note: "   " }).success, "asking for changes needs words");
assert.ok(!clientDecideSchema.safeParse({ ticketId: id, versionId: id, approve: false, note: "x".repeat(1001) }).success);

assert.ok(!clientCommentSchema.safeParse({ ticketId: id, body: " " }).success);
assert.ok(!clientCommentSchema.safeParse({ ticketId: id, body: "x".repeat(2001) }).success);
assert.ok(clientBriefSchema.safeParse({ projectId: id, title: "A new flyer", details: "", dueDate: "" }).success);
assert.ok(!clientBriefSchema.safeParse({ projectId: id, title: " ", details: "", dueDate: "" }).success);
assert.ok(!clientBriefSchema.safeParse({ projectId: id, title: "Flyer", details: "", dueDate: "soon" }).success);
assert.ok(!clientBriefSchema.safeParse({ projectId: id, title: "Flyer", details: "", dueDate: "", orgId: id }).success);

console.log("client view: all checks passed");
