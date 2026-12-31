import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import {
  isMatterReminderTime,
  matterBotMainThreadId,
  MatterBotReminders,
  type MatterBot,
  type MatterBotReminderRequest,
} from "@t3tools/contracts/matterNativeBots";
import * as Schema from "effect/Schema";

import { matterBotsRequest } from "./matterBots";

type Owner = {
  readonly environmentId: EnvironmentId;
  readonly bot: Pick<MatterBot, "id" | "mainThreadId" | "enabled" | "archivedAt">;
};

const isList = Schema.is(MatterBotReminders);

export async function requestBotReminders(
  { environmentId, bot }: Owner,
  signal: AbortSignal,
  body?: MatterBotReminderRequest,
) {
  if (
    signal.aborted ||
    bot.archivedAt !== null ||
    bot.mainThreadId !== matterBotMainThreadId(bot.id) ||
    (body && body.environmentId !== environmentId) ||
    (body?.action === "save" &&
      (!bot.enabled || !isMatterReminderTime(body.dueAt) || Date.parse(body.dueAt) <= Date.now()))
  )
    throw new Error("Invalid reminder destination or time");

  const reply = await matterBotsRequest<unknown>(environmentId, {
    method: body ? "POST" : "GET",
    path: `/api/mattr/native-bots/${encodeURIComponent(bot.id)}/reminders`,
    signal,
    ...(body ? { body } : {}),
  });
  // Older hosts can answer an unknown GET with their web shell or the bot record.
  if (!isList(reply)) {
    if (!body) return null;
    throw new Error("Missing reminder receipt");
  }
  if (
    signal.aborted ||
    reply.environmentId !== environmentId ||
    reply.botId !== bot.id ||
    reply.mainThreadId !== bot.mainThreadId ||
    reply.pending.some((item) => !isMatterReminderTime(item.dueAt)) ||
    new Set(reply.pending.map((item) => item.id)).size !== reply.pending.length
  )
    throw new Error("Unexpected reminder list");
  if (body) {
    const saved = reply.pending.find((item) => item.id === body.id);
    if (
      body.action === "cancel"
        ? saved !== undefined
        : saved?.revision !== body.expectedRevision + 1 ||
          saved.text !== body.text ||
          saved.dueAt !== body.dueAt
    )
      throw new Error("Unexpected reminder receipt");
  }
  return reply.pending;
}
