import { useNavigate } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { BotIcon, InboxIcon, UsersIcon } from "lucide-react";

import { ITEM_ICON_CLASS, type CommandPaletteActionItem } from "../../CommandPalette.logic";
import { useNowMinute } from "../../../hooks/useNowMinute";
import { crewRows } from "../../sidebar/matter/matterBots.logic";
import { useBotsState } from "../botsStore";
import { MatterBotAvatar } from "./MatterBotAvatar";
import { matterBotIdentityFace } from "./MatterBotIdentityAvatar";
import { openMatterNewRoom } from "./matterNewRoomStore";
import { matterBotLink, useMatterBotRoster } from "./matterBotHosts";
import { useBotInbox } from "./inbox/botInbox";
import { openMatterBotQuickChat } from "./inbox/matterBotQuickChatStore";
import { useBotPins } from "./useBotPins";

/** "New bot", the bots' inbox, the Bots page and "Message <bot>" for each Matter Bot, while the add-on is on. */
export function useMatterBotsPaletteItems(): CommandPaletteActionItem[] {
  const gt = useGT();
  const navigate = useNavigate();
  const { pins, setPinned } = useBotPins();
  const state = useBotsState();
  const { bots, roomHosts, openNewBot } = useMatterBotRoster(state);
  const items: CommandPaletteActionItem[] = [];
  if (openNewBot) {
    items.push({
      kind: "action",
      value: "action:matter-bot-new",
      searchTerms: ["bot", "new bot", "teammate", "agent", "hatch", "crew"],
      title: gt`New bot`,
      icon: <BotIcon className={ITEM_ICON_CLASS} />,
      run: async () => openNewBot(),
    });
  }
  const roomHost = roomHosts.find((host) => host.writable && host.bots.length >= 2);
  if (roomHost) {
    items.push({
      kind: "action",
      value: "action:matter-room-new",
      searchTerms: ["room", "group", "group chat", "bots", "crew", "together"],
      title: gt`New room`,
      icon: <UsersIcon className={ITEM_ICON_CLASS} />,
      run: async () => openMatterNewRoom(roomHost.environmentId),
    });
  }
  const inbox = useBotInbox(Date.parse(`${useNowMinute()}:00Z`));
  if (bots.length > 0) {
    items.push({
      kind: "action",
      value: "action:matter-bot-inbox",
      searchTerms: ["inbox", "bots", "approvals", "drafts", "needs you", "crew", "cards"],
      title: gt`Bot inbox`,
      description: inbox.count > 0 ? gt`${{ count: inbox.count }} waiting` : null,
      icon: <InboxIcon className={ITEM_ICON_CLASS} />,
      run: async () => {
        await navigate({ to: "/bots/inbox" });
      },
    });
  }
  if (bots.length > 0 || roomHosts.length > 0) {
    items.push({
      kind: "action",
      value: "action:matter-bot-fleet-health",
      searchTerms: ["fleet health", "today", "due", "status", "crew", "computers", "retired"],
      title: gt`Bots`,
      icon: <BotIcon className={ITEM_ICON_CLASS} />,
      run: async () => {
        await navigate({ to: "/bots" });
      },
    });
  }
  const { rows } = crewRows(bots, state.pending, null, pins);
  for (const { bot, displayName, key, pinned, needsYou, paused } of rows) {
    const status = bot.disconnected
      ? gt`Disconnected`
      : needsYou
        ? gt`Needs you`
        : paused
          ? gt({ context: "bot state" })`Paused`
          : null;
    items.push({
      kind: "action",
      value: `action:matter-bot-message:${key}`,
      searchTerms: [
        "bot",
        ...(pinned ? [gt`Pinned`] : []),
        ...(status ? [status] : []),
        "message",
        "chat",
        bot.name,
        String(bot.metadata["handle"] ?? ""),
        bot.hostLabel ?? "",
        bot.environmentId,
      ],
      title: gt`Message ${{ name: displayName }}`,
      pin: {
        name: [displayName, bot.hostLabel].filter(Boolean).join(", "),
        pinned,
        toggle: () => setPinned(key, !pinned),
      },
      description: [bot.hostLabel, status].filter(Boolean).join(" · ") || null,
      icon: (
        <MatterBotAvatar
          avatar={matterBotIdentityFace(bot).avatar}
          identity={bot.remoteBotId}
          size={16}
          still
          className={ITEM_ICON_CLASS}
        />
      ),
      run: async () => {
        // A paused or unreachable bot opens on its page, which says why it can't answer.
        if (bot.disconnected || paused) await navigate(matterBotLink(bot));
        else openMatterBotQuickChat(bot);
      },
    });
  }
  return items;
}
