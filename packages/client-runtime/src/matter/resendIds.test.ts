import {
  CommandId,
  EnvironmentId,
  OrchestrationV2ThreadLaunchError,
  ProjectId,
} from "@t3tools/contracts";
import * as Cause from "effect/Cause";
import { AsyncResult } from "effect/reactivity";
import { expect, it } from "vite-plus/test";

import { EnvironmentRpcUnavailableError } from "../rpc/client.ts";
import { createChatResendIds, createResendIds } from "./resendIds.ts";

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
