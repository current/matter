import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";

import { makeMatterClaudeProbeCwd } from "./MatterClaudeProbeCwd.ts";

const STATE_DIR = "/state";
const PROJECT = "/project";

const ready = { enabled: true, installed: true, status: "ready", version: "2.1.219" };
const failedToRun = { enabled: true, installed: true, status: "error", version: null };
const signedOut = { enabled: true, installed: true, status: "error", version: "2.1.219" };

/** A `claude` wrapper that runs only in the given folders. */
const wrapperRunningIn = (folders: ReadonlyArray<string>) => {
  const cwds: Array<string> = [];
  const run = (cwd: string) =>
    Effect.sync(() => {
      cwds.push(cwd);
      return folders.includes(cwd) ? ready : failedToRun;
    });
  return { cwds, run };
};

describe("makeMatterClaudeProbeCwd", () => {
  it.effect("checks where a session started when the CLI refuses the state dir", () =>
    Effect.gen(function* () {
      const probeCwd = yield* makeMatterClaudeProbeCwd(STATE_DIR);
      const wrapper = wrapperRunningIn([PROJECT]);

      assert.deepStrictEqual(yield* probeCwd.check(wrapper.run), failedToRun);
      assert.strictEqual(yield* probeCwd.usageCwd, STATE_DIR);

      const refreshes = yield* Queue.unbounded<void>();
      yield* probeCwd.noteSessionCwd(
        PROJECT,
        Effect.succeed(failedToRun),
        Queue.offer(refreshes, undefined),
      );
      yield* Queue.take(refreshes);

      assert.deepStrictEqual(yield* probeCwd.check(wrapper.run), ready);
      assert.deepStrictEqual(wrapper.cwds, [STATE_DIR, STATE_DIR, PROJECT]);
      assert.strictEqual(yield* probeCwd.usageCwd, PROJECT);
    }).pipe(Effect.scoped),
  );

  it.effect("keeps the state dir while the CLI runs there or answers with a version", () =>
    Effect.gen(function* () {
      const probeCwd = yield* makeMatterClaudeProbeCwd(STATE_DIR);
      const refreshes = yield* Queue.unbounded<void>();
      const refresh = Queue.offer(refreshes, undefined);
      yield* probeCwd.noteSessionCwd(PROJECT, Effect.succeed(ready), refresh);
      yield* probeCwd.noteSessionCwd(PROJECT, Effect.succeed(signedOut), refresh);

      const healthy = wrapperRunningIn([STATE_DIR, PROJECT]);
      assert.deepStrictEqual(yield* probeCwd.check(healthy.run), ready);
      const signedOutRun = (cwd: string) =>
        Effect.sync(() => {
          healthy.cwds.push(cwd);
          return signedOut;
        });
      assert.deepStrictEqual(yield* probeCwd.check(signedOutRun), signedOut);
      assert.deepStrictEqual(healthy.cwds, [STATE_DIR, STATE_DIR]);
      assert.strictEqual(yield* probeCwd.usageCwd, STATE_DIR);
      assert.strictEqual(yield* Queue.size(refreshes), 0);
    }).pipe(Effect.scoped),
  );

  it.effect("falls back to the state dir once the session's folder stops working", () =>
    Effect.gen(function* () {
      const probeCwd = yield* makeMatterClaudeProbeCwd(STATE_DIR);
      yield* probeCwd.noteSessionCwd(PROJECT, Effect.undefined, Effect.void);
      yield* probeCwd.check(wrapperRunningIn([PROJECT]).run);
      assert.strictEqual(yield* probeCwd.usageCwd, PROJECT);

      assert.deepStrictEqual(yield* probeCwd.check(wrapperRunningIn([]).run), failedToRun);
      assert.strictEqual(yield* probeCwd.usageCwd, STATE_DIR);
    }).pipe(Effect.scoped),
  );
});
