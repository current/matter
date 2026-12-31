import {
  CommandId,
  EnvironmentId,
  ProjectId,
  ScheduledTaskId,
} from "@t3tools/contracts/baseSchemas";
import {
  OrchestrationV2DispatchCommandError,
  OrchestrationV2ThreadLaunchError,
} from "@t3tools/contracts/orchestrationV2";
import * as Cause from "effect/Cause";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { afterEach, expect, it, vi } from "vite-plus/test";

import { EnvironmentRpcUnavailableError } from "../rpc/client.ts";
import { createChatResendIds, createForkIds, createResendIds, createRunNow } from "./resendIds.ts";

it("sends the same ids after a lost answer, a new command after a refusal, new ids after a send", () => {
  let made = 0;
  const ids = createResendIds(() => `id-${++made}`);
  const first = ids.take("retry");
  expect(ids.take("other")).not.toEqual(first);

  const lost = new EnvironmentRpcUnavailableError({
    environmentId: EnvironmentId.make("env"),
    outcomeUnknown: true,
    message: "The host did not confirm the message within 60 seconds.",
  });
  ids.settle("retry", AsyncResult.failure(Cause.fail(lost)));
  expect(ids.take("retry")).toEqual(first);
  ids.settle("retry", AsyncResult.failure(Cause.interrupt()));
  expect(ids.take("retry")).toEqual(first);

  ids.settle("retry", AsyncResult.failure(Cause.fail(new Error("The chat is archived."))));
  const refused = ids.take("retry");
  expect(refused.messageId).toBe(first.messageId);
  expect(refused.commandId).not.toBe(first.commandId);

  ids.settle("retry", AsyncResult.success(undefined));
  expect(ids.take("retry").messageId).not.toBe(first.messageId);
});

it("takes a new command when the host says a message can't go", () => {
  let made = 0;
  const ids = createResendIds(() => `id-${++made}`);
  const first = ids.take("resume");
  const cause = new Error("This thread can no longer be resumed from that run.");
  cause.name = "OrchestratorDispatchError";
  const refusal = new OrchestrationV2DispatchCommandError({
    commandId: first.commandId,
    commandType: "message.dispatch",
    message: "Failed to dispatch orchestration command",
    cause,
  });
  ids.settle("resume", AsyncResult.failure(Cause.fail(refusal)));
  expect(ids.take("resume").commandId).not.toBe(first.commandId);
});

it("keeps a chat's id until the tap is done, and finds the chat an earlier tap made", async () => {
  let made = 0;
  const ids = createChatResendIds(() => `id-${++made}`);
  const first = ids.take("task");
  const failure = (error: unknown) => AsyncResult.failure(Cause.fail(error));
  const lost = new EnvironmentRpcUnavailableError({
    environmentId: EnvironmentId.make("env"),
    outcomeUnknown: true,
    message: "No answer.",
  });
  expect(await ids.failed("task", failure(lost), async () => true)).toBe(false);
  expect(ids.take("task")).toEqual(first);

  expect(await ids.failed("task", failure(new Error("Not now.")), async () => true)).toBe(false);
  const refused = ids.take("task");
  expect(refused).toEqual({ ...first, commandId: refused.commandId });
  expect(refused.commandId).not.toBe(first.commandId);

  const taken = failure(
    new OrchestrationV2ThreadLaunchError({
      commandId: CommandId.make("command"),
      projectId: ProjectId.make("project"),
      message: "Failed to launch thread",
      threadIdTaken: true,
    }),
  );
  expect(await ids.failed("task", taken, async (id) => id === first.threadId)).toBe(true);
  expect(ids.take("task").threadId).toBe(first.threadId);
  expect(await ids.failed("task", taken, async () => false)).toBe(false);
  const next = ids.take("task").threadId;
  expect(next).not.toBe(first.threadId);

  ids.done("task");
  expect(ids.take("task").threadId).not.toBe(next);
});

afterEach(() => void vi.useRealTimers());

it("repeats a run's id until it is answered, and for a while only", async () => {
  vi.useFakeTimers();
  let made = 0;
  const sent: Array<string | undefined> = [];
  const runNow = createRunNow(() => `id-${++made}`);
  const tap = (result: "lost" | "ok") =>
    runNow(
      async ({ input }) => {
        sent.push(input.clientRequestId);
        return result === "ok"
          ? AsyncResult.success(undefined)
          : AsyncResult.failure(Cause.fail(new Error("No answer.")));
      },
      EnvironmentId.make("env"),
      ScheduledTaskId.make("task"),
    );
  await tap("lost");
  await tap("ok");
  await tap("lost");
  vi.advanceTimersByTime(60 * 60_000);
  await tap("ok");
  expect(sent).toEqual(["id-1", "id-1", "id-2", "id-3"]);
});

it("forks the same reply again once the first try is a few minutes old", async () => {
  vi.useFakeTimers();
  let made = 0;
  const ids = createForkIds(() => `id-${++made}`);
  const first = ids.take("reply");
  vi.advanceTimersByTime(60_000);
  await ids.failed("reply", AsyncResult.failure(Cause.interrupt()), async () => false);
  vi.advanceTimersByTime(90_000);
  expect(ids.take("reply")).toEqual(first);
  vi.advanceTimersByTime(3 * 60_000);
  const later = ids.take("reply");
  expect(later.threadId).not.toBe(first.threadId);
  expect(later.commandId).not.toBe(first.commandId);
});
