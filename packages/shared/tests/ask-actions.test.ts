import assert from "node:assert/strict";
import { ASK_ACTION_BUTTONS, ASK_ACTION_KINDS, askActionSchema, askCardNote, askCardNotes, askCardText, stripAskCardNotes } from "../src";

for (const kind of ASK_ACTION_KINDS) assert.ok(ASK_ACTION_BUTTONS[kind]);
assert.ok(!ASK_ACTION_KINDS.some((k) => /publish|approve|delete|done/.test(k)), "a card never finishes, approves, publishes or deletes");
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
console.log("ask actions: all checks passed");
