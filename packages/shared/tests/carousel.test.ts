import assert from "node:assert/strict";
import { CAROUSEL_SIZE, carouselOutlineSchema, outlineProblem, slideSeconds } from "../src";

const cover = { type: "cover", headline: "Brew better" };
const step = { type: "step", heading: "Grind fresh", items: [{ heading: "Burr grinder" }] };
const stat = { type: "stat", value: "5 hours", label: "saved per week" };
const cta = { type: "cta", headline: "Try it", action: "Book a tasting" };

assert.equal(outlineProblem([cover, step, cta]), null, "a minimal valid outline");
assert.equal(carouselOutlineSchema.parse([cover, step, cta])[0]!.type, "cover");
assert.match(outlineProblem([step, step, cta])!, /first slide must be the cover/);
assert.match(outlineProblem([cover, step, step])!, /last slide must be the call to action/);
assert.match(outlineProblem([cover, stat, stat, cta])!, /at most one big-number/);
assert.match(outlineProblem([cover, cta, step, cta])!, /Only the first slide is a cover/);
assert.match(outlineProblem([cover, cta])!, /3/, "at least 3 slides");
assert.ok(outlineProblem(Array.from({ length: 11 }, (_, i) => (i === 0 ? cover : i === 10 ? cta : step))), "at most 10 slides");
assert.match(outlineProblem([{ ...cover, headline: "a\nb\nc\nd" }, step, cta])!, /three lines/);
assert.match(outlineProblem([cover, { ...step, items: [] }, cta])!, /Slide 2/, "problems name the slide");
assert.ok(outlineProblem([cover, { ...step, extra: "x" }, cta]), "unknown fields are refused");
assert.ok(outlineProblem([cover, { ...step, heading: "x".repeat(81) }, cta]), "long text is refused");
assert.deepEqual(CAROUSEL_SIZE["4:5"], { width: 1080, height: 1350 });
assert.ok(slideSeconds({ type: "cta", eyebrow: "", headline: "x", action: "y" }) > 3);

process.stdout.write("✓ carousel shared tests PASSED\n");
