import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import type { ThreadId } from "@t3tools/contracts/baseSchemas";
import {
  MatterBotReactions,
  MatterRoomReactions,
  type MatterBotReactionRequest,
  type MatterRoomReactionRequest,
} from "@t3tools/contracts/matterBotReactions";
import type { OrchestrationV2ProjectedTurnItem } from "@t3tools/contracts/orchestrationV2";
import type * as AtomRegistry from "effect/reactivity/AtomRegistry";
import * as Schema from "effect/Schema";

import { matterApiConfigFor, matterApiFetch } from "../../../addons/matterApi";
import { environmentSession, sessionHasScope } from "../../../state/session";
import { currentBotDayHost, type BotDayHost } from "./useBotDayHosts";

export function directReactionId(threadId: ThreadId, row: OrchestrationV2ProjectedTurnItem) {
  const { item } = row;
  if (
    row.visibility !== "local" ||
    row.sourceThreadId !== threadId ||
    item.threadId !== threadId ||
    item.status !== "completed" ||
    item.runId === null ||
    item.parentItemId !== null ||
    row.memoryUpkeep
  )
    return null;
  if (item.type === "user_message") {
    if (
      item.createdBy !== "user" ||
      item.context?.guest ||
      item.scheduledTaskId ||
      item.senderThreadId ||
      item.linkedSender ||
      item.idleCompaction ||
      item.workflowScript
    )
      return null;
  } else if (
    item.type !== "assistant_message" ||
    item.streaming ||
    (item.phase !== undefined && item.phase !== "final_answer")
  ) {
    return null;
  }
  return item.text.trim() || item.attachments?.length ? item.messageId : null;
}

export type ReactionTarget = { botId: string; threadId: ThreadId } | { roomId: string };
type Change = Pick<MatterBotReactionRequest, "messageId" | "emoji" | "on">;
const isDirect = Schema.is(MatterBotReactions);
const isRoom = Schema.is(MatterRoomReactions);

export async function requestReactions(
  registry: AtomRegistry.AtomRegistry,
  host: BotDayHost,
  target: ReactionTarget,
  signal: AbortSignal,
  change?: Change,
) {
  const { environmentId } = host;
  const current = () =>
    !signal.aborted &&
    currentBotDayHost(registry, host) &&
    (!change ||
      sessionHasScope(
        registry.get(environmentSession.sessionStateAtom(environmentId)),
        AuthOrchestrationOperateScope,
      ));
  if (!current() || (!change && "roomId" in target)) return null;
  const config = matterApiConfigFor(host.prepared);
  const path =
    "roomId" in target
      ? `/api/mattr/native-bot-rooms/${encodeURIComponent(target.roomId)}/reactions`
      : `/api/mattr/native-bots/${encodeURIComponent(target.botId)}/reactions${change ? "" : "?threadId=" + encodeURIComponent(target.threadId)}`;
  const response = await matterApiFetch(
    config,
    path,
    change
      ? {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(
            "roomId" in target
              ? ({
                  environmentId,
                  roomId: target.roomId,
                  ...change,
                } satisfies MatterRoomReactionRequest)
              : ({
                  environmentId,
                  threadId: target.threadId,
                  ...change,
                } satisfies MatterBotReactionRequest),
          ),
          signal,
        }
      : { signal },
  );
  if (
    !response.ok ||
    response.redirected ||
    !response.url ||
    new URL(response.url).origin !== new URL(config.baseUrl).origin
  )
    return null;
  const result: unknown = await response.json();
  if (!current()) return null;
  if ("roomId" in target) {
    if (!isRoom(result) || result.roomId !== target.roomId) return null;
  } else if (
    !isDirect(result) ||
    (change && !result.writable) ||
    result.botId !== target.botId ||
    result.threadId !== target.threadId
  )
    return null;
  if (result.environmentId !== environmentId) return null;
  if (change) {
    const row = result.reactions.find(
      (r) => r.messageId === change.messageId && r.emoji === change.emoji,
    );
    if ((row?.mine ?? false) !== change.on) return null;
  }
  return result;
}
