import { toDateTimeLocalValue } from "@t3tools/client-runtime/scheduled-task-time-zone";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import {
  isMatterReminderTime,
  matterBotMainThreadId,
  MatterBotReminders,
  type MatterBot,
  type MatterBotReminderRequest,
} from "@t3tools/contracts/matterNativeBots";
import type * as AtomRegistry from "effect/reactivity/AtomRegistry";
import * as Schema from "effect/Schema";

import { matterApiConfigFor, matterApiFetch } from "../../../addons/matterApi";
import { environmentSession, sessionHasScope } from "../../../state/session";
import { currentBotDayHost, type BotDayHost } from "./useBotDayHosts";

export const MAX_PENDING_REMINDERS = 32;
const decodeReminders = Schema.decodeUnknownSync(MatterBotReminders);
export type ReminderProblem = "missing" | "conflict" | "failed" | "unavailable" | "limit" | "time";

export function reminderDueAt(local: string, original?: string) {
  // Editing only the text must preserve seconds and the exact instant in a repeated hour.
  if (original && toDateTimeLocalValue(new Date(original)) === local) return original;
  const time = new Date(local);
  if (!Number.isFinite(time.getTime()) || toDateTimeLocalValue(time) !== local) return null;
  const iso = time.toISOString();
  return iso.length === 24 ? iso : null;
}

export async function requestBotReminders(
  registry: AtomRegistry.AtomRegistry,
  host: BotDayHost,
  bot: Pick<MatterBot, "id" | "mainThreadId" | "archivedAt" | "enabled">,
  signal: AbortSignal,
  request?: MatterBotReminderRequest,
): Promise<ReminderProblem | MatterBotReminders["pending"]> {
  const { environmentId } = host;
  const current = () =>
    !signal.aborted &&
    currentBotDayHost(registry, host) &&
    (!request ||
      (request.environmentId === environmentId &&
        sessionHasScope(
          registry.get(environmentSession.sessionStateAtom(environmentId)),
          AuthOrchestrationOperateScope,
        )));
  if (
    !current() ||
    bot.archivedAt !== null ||
    bot.mainThreadId !== matterBotMainThreadId(bot.id) ||
    (request?.action === "save" && !bot.enabled)
  )
    return "unavailable";

  const config = matterApiConfigFor(host.prepared);
  const response = await matterApiFetch(
    config,
    `/api/mattr/native-bots/${encodeURIComponent(bot.id)}/reminders`,
    request
      ? {
          method: "POST",
          body: JSON.stringify(request),
          headers: { "content-type": "application/json" },
          signal,
        }
      : { signal },
  );
  if (
    !current() ||
    response.redirected ||
    !response.url ||
    new URL(response.url).origin !== new URL(config.baseUrl).origin ||
    response.status === 401 ||
    response.status === 403
  )
    return "unavailable";
  if (response.status === 404) return "missing";
  if (response.status === 409) return "conflict";
  if (response.status === 429 && request?.action === "save") return "limit";
  if (response.status === 400 && request?.action === "save") return "time";
  if (!response.ok) return "failed";
  const data = decodeReminders(await response.json());
  if (
    !current() ||
    data.environmentId !== environmentId ||
    data.botId !== bot.id ||
    data.mainThreadId !== bot.mainThreadId ||
    data.pending.some(({ dueAt }) => !isMatterReminderTime(dueAt)) ||
    new Set(data.pending.map((item) => item.id)).size !== data.pending.length
  )
    return "unavailable";
  if (request) {
    const updated = data.pending.find((row) => row.id === request.id);
    if (
      request.action === "cancel"
        ? updated !== undefined
        : !updated ||
          updated.revision !== request.expectedRevision + 1 ||
          updated.text !== request.text ||
          updated.dueAt !== request.dueAt
    )
      return "failed";
  }
  return data.pending;
}
