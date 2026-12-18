import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { SOCIAL_PLATFORMS, directAdapters } from "../src/index";

describe("X (Twitter) direct adapter registration", () => {
  it("includes x in SOCIAL_PLATFORMS", () => {
    assert.ok(SOCIAL_PLATFORMS.includes("x"));
  });

  it("registers x adapter when X_CLIENT_ID and X_CLIENT_SECRET are set", () => {
    const adapters = directAdapters({
      X_CLIENT_ID: "x-id",
      X_CLIENT_SECRET: "x-secret",
    });
    assert.ok(adapters.some((a) => a.platform === "x"));
  });
});
