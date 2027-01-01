import assert from "node:assert/strict";
import { ASK_ACTION_BUTTONS, ASK_ACTION_KINDS, askActionSchema, askCardNote, askCardNotes, askCardText, isJourneyAction, namesHost, stripAskCardNotes } from "../src";

for (const kind of ASK_ACTION_KINDS) assert.ok(ASK_ACTION_BUTTONS[kind]);
assert.ok(!ASK_ACTION_KINDS.some((k) => /publish|delete|post_now|done/.test(k)), "a card never posts at once, finishes work or deletes");
assert.ok(isJourneyAction("make_posts") && !isJourneyAction("create_task") && !isJourneyAction("anything"));
assert.match(askCardNote("done", "Make a plan", null, "Started [now]."), /so it is done\. Started now\.$/, "no brackets: they would end the note early");
assert.match(askCardNote("running", "Make a plan", null), /being done/);
assert.equal(askCardText({ title: "Create a task: Banner", rows: [["For", "Asha"]] }), "Create a task: Banner\nFor: Asha");
assert.match(askCardNote("done", "X", 4), /it is done \(T-4\)/);
assert.match(askCardNote("pending", "X", null), /nothing was done/);
assert.match(askCardNote("dismissed", "X", null), /dismissed/);
assert.ok(!askActionSchema.safeParse({ actionId: "1" }).success);
assert.ok(!askActionSchema.safeParse({ actionId: "7f80f598-2f65-43ab-babd-7b62bc7912fa", orgId: "x" }).success, "the workspace never comes from the browser");
// a model that copies the note into its answer
const note = askCardNotes([askCardNote("pending", "Create a task: [Sale] banner", null)]);
assert.equal(stripAskCardNotes(`Press the button.${note}`), "Press the button.");
assert.equal(stripAskCardNotes(`Press the button.${note}\nThanks.`), "Press the button.\nThanks.");
assert.equal(stripAskCardNotes("Press the button.\n\n[Cards shown with this answer: half a no"), "Press the button.");
assert.equal(stripAskCardNotes("A [link](/board?ticket=1) stays."), "A [link](/board?ticket=1) stays.");
assert.equal(askCardNotes([]), "");
// a website is read only when the person named it
for (const said of ["see https://www.shop.co/about", "it is shop.co.", "Shop.co", "(shop.co)"]) assert.ok(namesHost(said, "shop.co"), said);
for (const said of ["shop.com", "myshop.co", "shop.co.evil.com", "a-shop.co", "nothing"]) assert.ok(!namesHost(said, "shop.co"), said);
console.log("ask actions: all checks passed");
