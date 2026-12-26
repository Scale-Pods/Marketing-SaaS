# ADR 0006 — Help assistant: ScalePods pays, limits in the database

- **Status:** Accepted
- **Date:** 2026-12-26
- **Decider(s):** Hrishikesh
- **Related:** `packages/ai` credit flow (03-data-model, AI gateway)

## Context
A help assistant sits on every screen. Every other AI call reserves the customer's credits. A person asking why
something failed must get an answer even with no credits, an ended trial or AI spending paused.

## Options considered
| Option | Pros | Cons | Cost |
|---|---|---|---|
| Ready-made chatbot service | No build | Cannot read the workspace safely; monthly fee | $25–49 a month or more |
| Our own, charged in customer credits | Uses the existing ledger | Help stops exactly when it is needed | Customer pays |
| Our own, ScalePods pays, capped | Always available; knows the workspace | We carry the cost and keep the limits | About $1 per 1,000 questions at OpenAI list price |

## Decision
Our own, paid by ScalePods, answered by `gpt-6-luna` ($0.10 per million tokens in, $0.50 out, against $0.25 and
$1.50 for Gemini 3.1 Flash-Lite, the first choice). It does not use the credit ledger; the order stays the same (hold estimated cost,
call, record real cost) and the database enforces 30 questions per person per day and $20 a month in total.

## Consequences
- `support_ask` / `support_finish` are the only way a question or answer is recorded.
- Answers are streamed, so there is no check of the finished text before it is shown. The assistant is read-only,
  its links come from a fixed list and its text cannot carry links or images. OpenAI's own safety filters apply.
- Customer data (workspace status, the question) goes to OpenAI: privacy and sub-processor pages say so.
- The monthly cap is counted at the single price in `ai_cost_table`, which is higher than the real bill, so it
  stops early rather than late.
- Revisit if the monthly cap is reached, or if answers need a knowledge search instead of sending everything.

## Evidence
Plan: "Growth OS help assistant: implementation plan" (2026-12-26). Prices read 2026-12-26 on
developers.openai.com/api/docs/pricing and aistudio.google.com/docs/pricing. Tests: `packages/ai/tests/support.test.ts`,
`packages/db/tests/isolation.sql` (area `support`).
