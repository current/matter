import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import {
  type ClaudeCloudTranscriptResponse,
  MessageId,
  ProviderInstanceId,
  ThreadId,
  TurnItemId,
  type OrchestrationV2AppThread,
  type OrchestrationV2TurnItem,
} from "@t3tools/contracts";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";

import * as ClaudeCloudSessionsApi from "../../cloud/ClaudeCloudSessionsApi.ts";
import * as ServerConfig from "../../config.ts";
import * as ProjectionStore from "../../orchestration-v2/ProjectionStore.ts";
import * as MatterPredictionRunner from "../composerPredictions/MatterPredictionRunner.ts";
import * as MatterThreadRecaps from "./MatterThreadRecaps.ts";

const threadId = ThreadId.make("thread:recap");
const instanceId = ProviderInstanceId.make("claudeAgent");

const item = (
  index: number,
  type: "user_message" | "assistant_message",
  text: string,
  status: OrchestrationV2TurnItem["status"] = "completed",
) =>
  ({
    id: TurnItemId.make(`item:${index}`),
    threadId,
    type,
    text,
    status,
    streaming: false,
    messageId: MessageId.make(`message:${index}`),
  }) as unknown as OrchestrationV2TurnItem;

const ANSWER = {
  goal: "Add dark mode to settings.",
  done: ["Added a theme toggle", "Defaulted to the system theme"],
  state: "Merged; nothing is waiting.",
  next: null,
};

interface Harness {
  items: Array<OrchestrationV2TurnItem>;
  calls: number;
  gate: Deferred.Deferred<void> | null;
  routedFor?: ProviderInstanceId | null;
}

const cloudInstance = ProviderInstanceId.make("claude-cloud-account");

const layerFor = (harness: Harness) =>
  MatterThreadRecaps.layerService.pipe(
    Layer.provide(
      Layer.mergeAll(
        Layer.mock(ClaudeCloudSessionsApi.ClaudeCloudSessionsApi)({
          getTranscript: ({ sessionId }) =>
            sessionId === "cse_recap"
              ? Effect.sync(
                  () =>
                    ({
                      session: { instanceId: cloudInstance },
                      turnItems: harness.items,
                    }) as unknown as ClaudeCloudTranscriptResponse,
                )
              : Effect.die("unknown session"),
        }),
        Layer.mock(ProjectionStore.ProjectionStoreV2)({
          findThread: () =>
            Effect.succeed({
              id: threadId,
              providerInstanceId: instanceId,
              deletedAt: null,
            } as unknown as OrchestrationV2AppThread),
          getTurnStartHistory: () => Effect.sync(() => harness.items),
        }),
        Layer.succeed(MatterPredictionRunner.MatterPredictionRunner, {
          routes: ({ threadInstanceId }) =>
            Effect.sync(() => {
              harness.routedFor = threadInstanceId;
              return [{ kind: "claude", instanceId, model: "claude-sonnet-5-5" }] as const;
            }),
          run: () =>
            Effect.gen(function* () {
              harness.calls += 1;
              if (harness.gate !== null) yield* Deferred.await(harness.gate);
              return ANSWER;
            }),
        }),
      ),
    ),
    Layer.provideMerge(ServerConfig.layerTest(process.cwd(), { prefix: "t3-matter-recaps-" })),
    Layer.provideMerge(NodeServices.layer),
  );

const makeHarness = (): Harness => ({
  items: [item(1, "user_message", "add dark mode"), item(2, "assistant_message", "Done.")],
  calls: 0,
  gate: null,
});

describe("MatterThreadRecaps", () => {
  const harness = makeHarness();
  it.layer(layerFor(harness))((it) => {
    it.effect("caches a recap per thread and latest item", () =>
      Effect.gen(function* () {
        const recaps = yield* MatterThreadRecaps.MatterThreadRecaps;
        assert.deepStrictEqual(yield* recaps.get(threadId), { recap: null, current: false });

        const made = yield* recaps.generate(threadId);
        assert.strictEqual(made.current, true);
        assert.strictEqual(made.recap?.goal, ANSWER.goal);
        assert.strictEqual(made.recap?.lastItemId, "item:2");

        yield* recaps.generate(threadId);
        assert.strictEqual(harness.calls, 1);
        assert.strictEqual((yield* recaps.get(threadId)).current, true);

        harness.items = [...harness.items, item(3, "user_message", "and the mobile app?")];
        const stale = yield* recaps.get(threadId);
        assert.strictEqual(stale.current, false);
        assert.strictEqual(stale.recap?.lastItemId, "item:2");

        yield* recaps.generate(threadId);
        assert.strictEqual(harness.calls, 2);
      }),
    );
  });

  const shared = makeHarness();
  it.layer(layerFor(shared))((it) => {
    it.effect("shares one call between requests for the same thread", () =>
      Effect.gen(function* () {
        const recaps = yield* MatterThreadRecaps.MatterThreadRecaps;
        shared.gate = yield* Deferred.make<void>();
        const first = yield* Effect.forkChild(recaps.generate(threadId));
        const second = yield* Effect.forkChild(recaps.generate(threadId));
        yield* Effect.yieldNow;
        yield* Deferred.succeed(shared.gate, undefined);
        const [left, right] = [yield* Fiber.join(first), yield* Fiber.join(second)];
        assert.strictEqual(shared.calls, 1);
        assert.deepStrictEqual(left, right);
      }),
    );
  });

  const cloud = makeHarness();
  it.layer(layerFor(cloud))((it) => {
    it.effect("recaps a cloud chat from its session's transcript, on the session's account", () =>
      Effect.gen(function* () {
        const recaps = yield* MatterThreadRecaps.MatterThreadRecaps;
        const cloudThread = ThreadId.make("claude-cloud:cse_recap");
        const made = yield* recaps.generate(cloudThread);
        assert.strictEqual(made.recap?.threadId, cloudThread);
        assert.strictEqual(cloud.routedFor, cloudInstance);
        yield* recaps.generate(cloudThread);
        assert.strictEqual(cloud.calls, 1);
      }),
    );
  });

  const empty = makeHarness();
  empty.items = [item(1, "user_message", "hello")];
  it.layer(layerFor(empty))((it) => {
    it.effect("refuses a thread the agent hasn't answered", () =>
      Effect.gen(function* () {
        const recaps = yield* MatterThreadRecaps.MatterThreadRecaps;
        const error = yield* Effect.flip(recaps.generate(threadId));
        assert.strictEqual(error.reason, "nothing_to_recap");
        assert.strictEqual(empty.calls, 0);
      }),
    );
  });
});
