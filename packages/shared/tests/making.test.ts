import assert from "node:assert/strict";
import { aboutTime, filmingSteps, jobPercent, makingSteps, progressText, secondsLeft, stepOf, totalSecondsOf } from "../src/making";

// what someone is shown before they say yes
const motion = makingSteps("motion", { slides: 5 });
assert.deepEqual(motion.map((s) => [s.id, s.cost]), [["outline", "1 credit"], ["animate", "free"], ["join", "free"]]);
assert.equal(aboutTime(totalSecondsOf(motion)), "about 5 min", "five moving slides are minutes, not seconds");
assert.deepEqual(makingSteps("picture", { pictureCredits: 9 }).map((s) => s.cost), ["1 credit", "9 credits"]);
assert.deepEqual(makingSteps("video").map((s) => s.id), ["scenes"], "filming is a separate yes");
assert.deepEqual(filmingSteps({ scenes: 3, credits: 86, voiceover: true, music: false }).map((s) => s.id), ["voice", "film", "join"]);
assert.equal(aboutTime(20), "about 20 seconds");

// what a running job says becomes a bar and words
assert.equal(jobPercent({ done: 2, total: 5, stage: "slides" }), 40);
assert.equal(jobPercent({ done: 2, total: 5, part: 0.5 }), 50, "part of the next slide counts too");
assert.equal(jobPercent({ percent: 45 }), 45);
assert.equal(jobPercent(null), 0);
assert.equal(progressText("video.motion", { done: 2, total: 5, stage: "slides" }), "Slide 3 of 5");
assert.equal(progressText("video.generate", { done: 0, total: 3, stage: "clips" }), "Scene 1 of 3");
assert.equal(progressText("video.motion", { done: 5, total: 5, stage: "joining" }), "Joining everything into one video");
assert.equal(progressText("create.ideas", { percent: 20, label: "Reading what you wrote" }), "Reading what you wrote");
assert.equal(progressText("studio.brief", null), null);
assert.equal(stepOf("video.motion", "slides"), "animate");
assert.equal(stepOf("video.motion", "joining"), "join");
assert.equal(stepOf("video.generate", "voiceover"), "voice");
assert.equal(stepOf("media.normalize", undefined), null);

// the time left follows how fast it really goes
assert.equal(secondsLeft(100, 50, 30), 100);
assert.equal(secondsLeft(5, 0, 270), 265);

console.log("making: ok");
