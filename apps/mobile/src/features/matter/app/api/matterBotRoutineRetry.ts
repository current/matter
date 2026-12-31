import type { RunId } from "@t3tools/contracts/baseSchemas";
import { matterBotMainThreadId } from "@t3tools/contracts/matterNativeBots";
import {
  type MatterRoutineRetryRequest,
  MatterRoutineRetryResponse,
} from "@t3tools/contracts/matterRoutineTriggers";
import * as Schema from "effect/Schema";

import { isMatterBotsRequestError, matterBotsRequest } from "./matterBots";

const isReply = Schema.is(MatterRoutineRetryResponse);

export async function requestRoutineRetry(
  body: MatterRoutineRetryRequest,
  runId: RunId | null,
  signal: AbortSignal,
  allowed: () => boolean,
) {
  if (!runId || signal.aborted || !allowed()) throw new Error("Routine unavailable");
  let reply: unknown;
  try {
    reply = await matterBotsRequest<unknown>(body.environmentId, {
      method: "POST",
      path: `/api/mattr/native-bots/${encodeURIComponent(body.botId)}/routines/retry`,
      body,
      signal,
      allowed,
    });
  } catch (error) {
    if (isMatterBotsRequestError(error) && error.status === 409)
      return { status: "unavailable" } as const;
    throw error;
  }
  if (
    !isReply(reply) ||
    reply.environmentId !== body.environmentId ||
    reply.botId !== body.botId ||
    reply.taskId !== body.taskId ||
    reply.messageId !== body.messageId ||
    (reply.status === "ready" && (body.action !== "review" || !reply.text.trim())) ||
    (reply.status === "recorded" &&
      (reply.turn.threadId !== matterBotMainThreadId(body.botId) ||
        reply.turn.messageId === body.messageId ||
        reply.turn.runId === runId ||
        !Number.isFinite(Date.parse(reply.turn.startedAt))))
  )
    throw new Error("Unexpected retry response");
  return reply;
}
