import assert from "node:assert/strict";
import { approveBlocker, inReviewTab, mediaPickProblem, reviewActions, type ReviewItemState, type ReviewViewer } from "../src";

const item = (over: Partial<ReviewItemState> = {}): ReviewItemState => ({ status: "ready", submittedBy: null, createdBy: "writer", editedBy: null, ...over });
const approver: ReviewViewer = { userId: "boss", level: 3, twoPerson: true };
const editor: ReviewViewer = { userId: "ed", level: 2, twoPerson: true };

// who may approve from the queue: the same rules the database applies (decide_one)
assert.equal(approveBlocker(item(), approver), null, "a ready post by someone else");
assert.equal(approveBlocker(item({ status: "in_review", submittedBy: "writer" }), approver), null);
assert.equal(approveBlocker(item({ createdBy: "boss" }), approver), "own");
assert.equal(approveBlocker(item({ editedBy: "boss" }), approver), "own");
assert.equal(approveBlocker(item({ status: "in_review", submittedBy: "boss" }), approver), "own");
assert.equal(approveBlocker(item({ createdBy: "boss" }), { ...approver, twoPerson: false }), null, "alone, or a one-person plan");
assert.equal(approveBlocker(item(), editor), "level");
for (const status of ["draft", "rejected", "approved", "scheduled", "published", "archived"]) {
  assert.equal(approveBlocker(item({ status }), approver), "status", status);
}

// what the preview offers
assert.deepEqual(reviewActions(item(), approver), { approve: true, sendBack: true, send: true, revise: true, replace: true, withdraw: false });
assert.deepEqual(reviewActions(item({ createdBy: "boss" }), approver), { approve: false, sendBack: true, send: true, revise: true, replace: true, withdraw: false });
assert.deepEqual(reviewActions(item({ status: "in_review", submittedBy: "ed" }), editor), { approve: false, sendBack: false, send: false, revise: false, replace: true, withdraw: true });
assert.deepEqual(reviewActions(item({ status: "published" }), approver), { approve: false, sendBack: false, send: false, revise: false, replace: false, withdraw: false });
assert.deepEqual(reviewActions(item(), { ...approver, level: 1 }), { approve: false, sendBack: false, send: false, revise: false, replace: false, withdraw: false });

// the status tabs
assert.ok(inReviewTab("ready", "waiting") && inReviewTab("draft", "waiting") && inReviewTab("in_review", "waiting"));
assert.ok(!inReviewTab("rejected", "waiting") && !inReviewTab("approved", "waiting"));
assert.ok(inReviewTab("rejected", "sent_back") && !inReviewTab("ready", "sent_back"));
assert.ok(inReviewTab("approved", "approved") && inReviewTab("scheduled", "approved") && inReviewTab("published", "approved"));
assert.ok(inReviewTab("published", "all") && !inReviewTab("archived", "all"));

// what may be uploaded as one post: up to 10 pictures, or one video, or one PDF
assert.equal(mediaPickProblem(["image/png"]), null);
assert.equal(mediaPickProblem(Array(10).fill("image/jpeg")), null);
assert.equal(mediaPickProblem(["video/mp4"]), null);
assert.equal(mediaPickProblem(["application/pdf"]), null);
assert.ok(mediaPickProblem([]));
assert.ok(mediaPickProblem(Array(11).fill("image/png")));
assert.ok(mediaPickProblem(["video/mp4", "image/png"]));
assert.ok(mediaPickProblem(["application/pdf", "application/pdf"]));
assert.ok(mediaPickProblem(["text/plain"]));

// Approval steps: the database says who the step is for, and the buttons follow.
assert.equal(approveBlocker(item({ stepCanApprove: false, stepCanSendBack: false }), approver), "step");
assert.equal(reviewActions(item({ stepCanApprove: false, stepCanSendBack: false }), approver).sendBack, false);
assert.equal(reviewActions(item({ stepCanApprove: false, stepCanSendBack: true }), approver).sendBack, true, "an earlier step's approver may still send it back");
assert.equal(approveBlocker(item({ createdBy: "boss", stepCanApprove: true }), approver), "own", "a step never lets the writer approve");
assert.equal(approveBlocker(item({ stepCanApprove: true }), approver), null);

console.log("review-queue tests passed");
