import { ThreadId } from "@t3tools/contracts/baseSchemas";
import { matterBotMainThreadId } from "@t3tools/contracts/matterNativeBots";
import { linkOptions } from "@tanstack/react-router";
import type { useGT } from "gt-react";

import { buildThreadRouteParams } from "../../../../threadRoutes";
import { kindLabel } from "../cards/botCardParts";
import { matterBotLink } from "../matterBotHosts";
import type { BotInboxItem } from "./botInbox";

type Gt = ReturnType<typeof useGT>;

/** Where Open in chat goes: Main or a topic on the bot's page, any other chat on its own. */
export function botInboxChatLink(item: Pick<BotInboxItem, "bot" | "botId" | "threadId">) {
  if (item.threadId === matterBotMainThreadId(item.botId)) return matterBotLink(item.bot);
  if (item.threadId.startsWith("matter-topic-"))
    return linkOptions({
      to: "/bots/matter/$botId",
      params: { botId: item.bot.remoteBotId },
      search: { environmentId: item.bot.environmentId, topic: item.threadId },
    });
  return linkOptions({
    to: "/$environmentId/$threadId",
    params: buildThreadRouteParams({
      environmentId: item.bot.environmentId,
      threadId: ThreadId.make(item.threadId),
    }),
  });
}

export function approvalTitle(kind: string, appName: string | undefined, gt: Gt): string {
  if (appName) return appName;
  switch (kind) {
    case "command":
      return gt`Run a command`;
    case "file-change":
      return gt`Edit files`;
    case "file-read":
      return gt`Read files`;
    case "mcp":
      return gt`Use a tool`;
    default:
      return gt`Use a tool`;
  }
}

export function botInboxItemTitle(item: BotInboxItem, gt: Gt): string {
  switch (item.kind) {
    case "card":
      return item.card.title?.trim() || kindLabel(item.card.kind, gt);
    case "approval":
      return approvalTitle(item.approval.requestKind, item.approval.appName, gt);
    case "question":
      return item.input.questions[0]?.question ?? gt`A question`;
    case "signin":
      return gt`Sign in to ${{ site: item.site }}`;
  }
}
