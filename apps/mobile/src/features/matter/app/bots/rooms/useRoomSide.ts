import { AuthOrchestrationReadScope } from "@t3tools/contracts/auth";
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { matterRoomThreadBinding } from "@t3tools/contracts/matterBotRooms";
import { matterBotMainThreadId } from "@t3tools/contracts/matterNativeBots";

import { useQuietThreadShell } from "../../../../../state/entities";
import { useEnvironmentScope } from "../../../../../state/session";
import { useEnvironmentShellReadiness } from "../../../../../state/shell";
import { useMachineBot, type MachineBot } from "../../api/matterBots";
import type { ChatParams } from "../../navigation/matterRoutes";
import { liveRoomThread } from "./roomDelivery";

/**
 * The room a chat is a bot's side of, and that bot, once the machine vouches for both. The page and
 * its bar both read it here, so the bot's name shows in exactly one of them.
 */
export function useRoomSide(
  chat: ChatParams | null,
): { readonly roomId: string; readonly entry: MachineBot | null } | null {
  const binding = chat === null ? null : matterRoomThreadBinding(ThreadId.make(chat.threadId));
  const environmentId =
    chat === null || binding === null ? null : EnvironmentId.make(chat.environmentId);
  const thread =
    chat === null || environmentId === null
      ? null
      : { environmentId, threadId: ThreadId.make(chat.threadId) };
  const canRead = useEnvironmentScope(environmentId, AuthOrchestrationReadScope);
  const entry = useMachineBot(environmentId ?? "", binding?.botId ?? "");
  const shell = useQuietThreadShell(thread);
  const main = useQuietThreadShell(
    environmentId === null || binding === null
      ? null
      : { environmentId, threadId: matterBotMainThreadId(binding.botId) },
  );
  const { synced, hasError } = useEnvironmentShellReadiness(environmentId);
  const bot = entry?.bot;
  return binding !== null &&
    canRead &&
    synced &&
    !hasError &&
    (!bot || bot.mainThreadId === main?.id) &&
    liveRoomThread(thread, binding.roomId, binding.botId, bot?.projectId ?? null, shell, main)
    ? { roomId: binding.roomId, entry }
    : null;
}
