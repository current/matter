import {
  formatAsideModelLabel,
  isAsideEffort,
  type AsideActivity,
} from "@t3tools/client-runtime/matter/aside";
import type { AsideEffort, AsideSession } from "@t3tools/contracts/matterAside";
import { msg, type Msg, type useGT, type useMessages } from "gt-react-native";

import { isMatterBotsRequestError, isMatterBotsUnreachable } from "../api/matterBots";

export const ASIDE_ACTIVITY_LABELS: Readonly<Record<AsideActivity, string | Msg>> = {
  running: msg({ context: "an Aside chat's state" })`Working`,
  needs_input: msg({ context: "an Aside chat's state" })`Needs You`,
  idle: msg({ context: "an Aside chat's state" })`Idle`,
  failed: msg({ context: "an Aside chat's state" })`Failed`,
};

export const ASIDE_EFFORT_LABELS: Readonly<Record<AsideEffort, string | Msg>> = {
  off: msg({ context: "Aside reasoning effort" })`Off`,
  minimal: msg({ context: "Aside reasoning effort" })`Minimal`,
  low: msg({ context: "Aside reasoning effort" })`Low`,
  medium: msg({ context: "Aside reasoning effort" })`Medium`,
  high: msg({ context: "Aside reasoning effort" })`High`,
  xhigh: msg({ context: "Aside reasoning effort" })`Extra High`,
  max: msg({ context: "Aside reasoning effort" })`Max`,
  ultrabrowse: msg({ context: "Aside reasoning effort, its deepest browsing mode" })`Ultrabrowse`,
};

export const ASIDE_SPEED_LABELS: Readonly<Record<string, string | Msg>> = {
  default: msg({ context: "Aside browsing speed" })`Standard`,
  fast: msg({ context: "Aside browsing speed" })`Fast`,
  ultrafast: msg({ context: "Aside browsing speed" })`Ultrafast`,
};

export const ASIDE_PERMISSION_LABELS: Readonly<Record<string, string | Msg>> = {
  guard: msg({ context: "Aside permission mode: asks before risky actions" })`Guard`,
  "full-access": msg({ context: "Aside permission mode" })`Full Access`,
};

/** "GPT-6.2 Sol · High", or null before the chat says which model it runs. */
export function asideModelLabel(
  session: AsideSession | null,
  messages: ReturnType<typeof useMessages>,
): string | null {
  const model = session?.model;
  if (!model) return null;
  const level = model.thinkingLevel;
  return formatAsideModelLabel(
    model.modelId,
    isAsideEffort(level) ? messages(ASIDE_EFFORT_LABELS[level]) : level,
  );
}

/** What a request to Aside failed on, in words a person can act on. */
export function asideErrorMessage(cause: unknown, gt: ReturnType<typeof useGT>): string {
  if (
    isMatterBotsUnreachable(cause) ||
    (cause instanceof Error && cause.message === "not-connected")
  )
    return gt`The machine couldn’t be reached.`;
  if (!isMatterBotsRequestError(cause)) return gt`Something went wrong. Try again.`;
  switch (cause.code) {
    case "addon_disabled":
      return gt`Aside is turned off on this machine.`;
    case "cli_missing":
      return gt`Aside isn’t installed on this machine.`;
    case "saving_disabled":
      return gt`On your Mac, open Settings → Bots and add-ons → Aside and turn on saving chats in Aside’s chat list.`;
    case "cli_failed":
      return gt`Aside couldn’t do that. Try again.`;
    case "transcripts_unavailable":
      return gt`Aside’s chats can’t be read right now.`;
    case "not_found":
      return gt`This chat is unavailable in Aside`;
    default:
      return gt`The machine couldn’t do that (error ${{ status: cause.status }}).`;
  }
}
