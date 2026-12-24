import { EnvironmentId } from "@t3tools/contracts";
import * as Cause from "effect/Cause";
import { AsyncResult } from "effect/reactivity";
import { expect, it } from "vite-plus/test";

import { EnvironmentRpcUnavailableError } from "../rpc/client.ts";
import { createResendIds } from "./resendIds.ts";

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
