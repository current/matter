import { claudeCloudInstanceId } from "@t3tools/contracts/matterClaudeCloudInstances";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";

import { shareClaudeCheck } from "./claudeCloudHealth.ts";

const health = {
  status: "ready",
  auth: { status: "authenticated" },
  version: "2.1.332",
  installed: true,
} as const;

it.effect("starts the CLI once for an account and its Claude Cloud instance", () =>
  Effect.gen(function* () {
    const account = ProviderInstanceId.make("claude-shared");
    const answer = yield* Deferred.make<typeof health>();
    let started = 0;
    const check = Effect.suspend(() => {
      started += 1;
      return Deferred.await(answer);
    });
    // At startup the cloud instance can be first to ask.
    const cloud = yield* check.pipe(
      shareClaudeCheck(claudeCloudInstanceId(account)),
      Effect.forkChild({ startImmediately: true }),
    );
    const own = yield* check.pipe(
      shareClaudeCheck(account),
      Effect.forkChild({ startImmediately: true }),
    );
    yield* Deferred.succeed(answer, health);
    expect(yield* Fiber.join(own)).toBe(health);
    expect(yield* Fiber.join(cloud)).toBe(health);
    expect(started).toBe(1);
  }),
);
