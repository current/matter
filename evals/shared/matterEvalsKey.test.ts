import { assert, describe, it } from "@effect/vitest";

import { applyMatterEvalsKey } from "./matterEvalsKey.ts";

describe("applyMatterEvalsKey", () => {
  it("hands the Matter eval key to ANTHROPIC_API_KEY inside the eval process", () => {
    const env: NodeJS.ProcessEnv = { MATTER_EVALS_ANTHROPIC_API_KEY: "eval-key" };
    applyMatterEvalsKey(env);
    assert.equal(env.ANTHROPIC_API_KEY, "eval-key");
  });

  it("wins over an inherited ANTHROPIC_API_KEY", () => {
    const env: NodeJS.ProcessEnv = {
      ANTHROPIC_API_KEY: "shell-key",
      MATTER_EVALS_ANTHROPIC_API_KEY: "eval-key",
    };
    applyMatterEvalsKey(env);
    assert.equal(env.ANTHROPIC_API_KEY, "eval-key");
  });

  it("leaves a plain ANTHROPIC_API_KEY alone when the Matter name is unset or blank", () => {
    const unset: NodeJS.ProcessEnv = { ANTHROPIC_API_KEY: "shell-key" };
    applyMatterEvalsKey(unset);
    assert.equal(unset.ANTHROPIC_API_KEY, "shell-key");

    const blank: NodeJS.ProcessEnv = { MATTER_EVALS_ANTHROPIC_API_KEY: " " };
    applyMatterEvalsKey(blank);
    assert.equal(blank.ANTHROPIC_API_KEY, undefined);
  });
});
