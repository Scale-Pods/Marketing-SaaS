import assert from "node:assert/strict";
import {
  VIDEO_TYPES,
  VIDEO_ENGINES,
  VIDEO_CEILING_USD,
  VOICES,
  buildShotPrompt,
  colorName,
  estimateVideo,
  getVideoType,
  gradeLine,
  isVoice,
  ratePerSecond,
  shotProblem,
  storyboardProblem,
  totalSeconds,
  videoCostModel,
  MUSIC_COST_USD, VOICEOVER_ALLOWANCE_USD, arrangeShots, runNeeds, allShotsMade,
} from "../src";

// ---- prices and the estimate shown before spending --------------------------------------------------------------
assert.equal(VIDEO_CEILING_USD, 5, "one video can never cost more than USD 5");
assert.equal(ratePerSecond("gemini-omni-1.2-flash", "720p"), 0.07);
assert.equal(ratePerSecond("gemini-omni-1.2-flash", "4k"), 0.21);
assert.equal(videoCostModel("gemini-omni-1.2-flash", "1080p"), "gemini-omni-1.2-flash@1080p");
{
  const shots = [4, 4, 4].map((seconds) => ({ seconds, status: "pending" }));
  const e = estimateVideo({ engine: "gemini-omni-1.2-flash", resolution: "720p", shots, voiceover: false, music: false });
  assert.equal(e.secondsToMake, 12);
  assert.equal(e.clipsUsd, 0.84, "3 shots of 4 s at 720p");
  assert.equal(e.totalUsd, 0.84);
  assert.equal(e.credits, 84);
  assert.equal(e.overCeiling, false);
  const withAudio = estimateVideo({ engine: "gemini-omni-1.2-flash", resolution: "720p", shots, voiceover: true, music: true });
  assert.equal(withAudio.audioUsd, MUSIC_COST_USD + VOICEOVER_ALLOWANCE_USD);
  assert.ok(withAudio.totalUsd > e.totalUsd);

  // finished shots are free
  const partly = estimateVideo({ engine: "gemini-omni-1.2-flash", resolution: "720p", shots: [{ seconds: 4, status: "done" }, { seconds: 4, status: "done" }, { seconds: 4, status: "failed" }], voiceover: false, music: false });
  assert.equal(partly.secondsToMake, 4);
  assert.equal(partly.totalUsd, 0.28, "only the shot that is missing is charged");

  // the ceiling counts what the video has already cost
  const big = estimateVideo({ engine: "gemini-omni-1.2-flash", resolution: "4k", shots: [8, 8, 8, 8, 8, 8].map((seconds) => ({ seconds })), voiceover: false, music: false });
  assert.equal(big.totalUsd, 10.08);
  assert.equal(big.overCeiling, true, "48 s at 4K is far over the limit");
  const nearly = estimateVideo({ engine: "gemini-omni-1.2-flash", resolution: "720p", shots: [{ seconds: 8 }], voiceover: false, music: false, alreadySpentUsd: 4.5 });
  assert.equal(nearly.totalUsd, 0.56);
  assert.equal(nearly.overCeiling, true, "0.56 more on top of 4.5 already spent crosses 5");
  assert.equal(estimateVideo({ engine: "gemini-omni-1.2-flash", resolution: "720p", shots: [{ seconds: 8 }], voiceover: false, music: false, alreadySpentUsd: 4.2 }).overCeiling, false);
}

// ---- voices -----------------------------------------------------------------------------------------------------
assert.equal(VOICES.length, 30);
assert.equal(new Set(VOICES.map((v) => v.id)).size, 30);
assert.ok(isVoice("Charon") && !isVoice("Not-A-Voice"));

// ---- video types are brand-neutral; the brand's colour is added by code ---------------------------------------------
{
  assert.equal(VIDEO_TYPES.length, 8);
  assert.equal(new Set(VIDEO_TYPES.map((t) => t.id)).size, 8);
  for (const t of VIDEO_TYPES) {
    const text = `${t.label} ${t.bestFor} ${t.arc} ${t.direction} ${t.avoid}`;
    assert.ok(!/scale ?pods|cyber-navy|\bpod\b/i.test(text), `${t.id} names no brand or fixed palette`);
    assert.ok(!/#[0-9a-f]{3,8}\b/i.test(text), `${t.id} has no hard-coded colour`);
    assert.ok(/on-screen text/.test(t.avoid), `${t.id} forbids words in frame`);
    assert.ok((VIDEO_ENGINES as readonly string[]).includes(t.defaultEngine));
    assert.ok(t.defaultShots >= 1 && t.defaultShots <= 6);
    assert.match(t.id, /^[a-z0-9-]{1,60}$/, "ids match the database check");
  }
  assert.equal(getVideoType("macro-detail")?.label, "Macro detail");
  assert.equal(getVideoType("nope"), null);
  assert.equal(colorName("#C8102E"), "red");
  assert.equal(colorName("#1B1B1B"), "near-black");
  assert.equal(colorName("#555555"), "charcoal grey");
  assert.equal(colorName("#0055FF"), "blue");
  assert.equal(colorName("red;}"), null);
  const g = gradeLine({ background: "#1B1B1B", primary: "#C8102E", secondary: "#F2A900" });
  assert.match(g, /near-black shadows/);
  assert.match(g, /red as the one accent colour/);
  assert.ok(!/#/.test(g), "words, not hex codes");
  assert.match(gradeLine({}), /^Colour grade: restrained/, "a brand with no colours gets a neutral grade, never another brand's");
}

// ---- shots: what the writer may ask the video model for ----------------------------------------------------------------------
{
  const good = "A barista pours milk into a ceramic cup on a wooden counter, steam rising through soft morning light from the window.";
  assert.equal(shotProblem(good), null);
  assert.match(shotProblem("Too short")!, /at least 60/);
  assert.match(shotProblem(good.repeat(10))!, /at most 700/);
  assert.match(shotProblem(`${good} The sign reads "Open".`)!, /cannot ask for words/);
  assert.match(shotProblem(`${good} Add our logo in the corner of the frame.`)!, /cannot ask for words/);
  assert.match(shotProblem(`${good} A caption appears at the bottom of the screen.`)!, /cannot ask for words/);
  assert.match(shotProblem(`${good} [insert product here]`)!, /placeholder/);
  assert.match(shotProblem(`${good} {brand}`)!, /placeholder/);
  assert.match(shotProblem(`{"scene": "${good}"}`)!, /placeholder|plain paragraph/);

  const shot = { seconds: 4, prompt: good, on_screen_text: "Fresh every morning" };
  assert.equal(storyboardProblem([shot, shot, shot]), null);
  assert.match(storyboardProblem([])!, /1 to 6/);
  assert.match(storyboardProblem(Array(7).fill(shot))!, /1 to 6/);
  assert.match(storyboardProblem([{ ...shot, seconds: 5 }])!, /Shot 1: the length must be 4, 6 or 8/);
  assert.match(storyboardProblem([shot, { ...shot, prompt: "short" }])!, /Shot 2/);
  assert.match(storyboardProblem([{ ...shot, on_screen_text: "x".repeat(61) }])!, /on-screen text/);
  assert.equal(totalSeconds([{ seconds: 4 }, { seconds: 6 }, { seconds: 8 }]), 18);

  const type = getVideoType("problem-fix")!;
  const p = buildShotPrompt({ scene: good, type, colors: { background: "#1B1B1B", primary: "#C8102E" } });
  assert.ok(p.prompt.startsWith(good), "the scene comes first");
  assert.ok(p.prompt.includes(type.direction), "the type's direction is added word for word");
  assert.ok(p.prompt.includes("Colour grade:"), "the brand's grade is added");
  assert.equal(p.negative, type.avoid);
}

// reordering and removing shots: the order given is the order kept, and each shot keeps its own number
{
  const shots = [{ idx: 0, scene: "a" }, { idx: 1, scene: "b" }, { idx: 2, scene: "c" }];
  assert.deepEqual(arrangeShots(shots, undefined), shots);
  assert.deepEqual(arrangeShots(shots, [2, 0, 1]).map((s) => s.scene), ["c", "a", "b"]);
  assert.deepEqual(arrangeShots(shots, [2, 0]).map((s) => s.idx), [2, 0], "a shot left out is removed, the others are not renumbered");
  assert.throws(() => arrangeShots(shots, []), /at least one shot/);
  assert.throws(() => arrangeShots(shots, [0, 0]), /does not exist/);
  assert.throws(() => arrangeShots(shots, [0, 7]), /does not exist/);
}

// ---- what one run will make, and so what it will cost --------------------------------------------------------------
{
  const made = {
    shots: [{ idx: 0, seconds: 4, status: "done" }, { idx: 1, seconds: 6, status: "done" }],
    voiceover: true, voice_script: "Hello", music: true, audio: { voice_path: "v", music_path: "m" },
  };
  assert.equal(allShotsMade(made), true);
  const again = runNeeds(made);
  assert.deepEqual([again.shots.map((s) => s.status), again.voiceover, again.music], [["done", "done"], false, false], "a finished video only needs joining");
  const shot = runNeeds(made, { shot: 1 });
  assert.deepEqual([shot.shots.map((s) => s.status), shot.voiceover, shot.music], [["done", "pending"], false, false], "only the chosen shot");
  const voice = runNeeds(made, { audio: "voice" });
  assert.deepEqual([voice.shots.map((s) => s.status), voice.voiceover, voice.music], [["done", "done"], true, false]);
  const music = runNeeds(made, { audio: "music" });
  assert.deepEqual([music.voiceover, music.music], [false, true]);
  const fresh = runNeeds({ ...made, audio: {} });
  assert.deepEqual([fresh.voiceover, fresh.music], [true, true], "what was never recorded is still to be made");
  assert.equal(runNeeds({ ...made, voice_script: null, audio: {} }).voiceover, false, "no script, no voiceover to pay for");
  assert.equal(allShotsMade({ shots: [] }), false);
  assert.equal(allShotsMade({ shots: [{ idx: 0, seconds: 4, status: "failed" }] }), false);
}

process.stdout.write("✓ video shared tests PASSED\n");
