import { useNavigate } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { BotIcon, UsersIcon } from "lucide-react";

import { ITEM_ICON_CLASS, type CommandPaletteActionItem } from "../../CommandPalette.logic";
import { botKey } from "../../sidebar/matter/matterBots.logic";
import { useBotsState } from "../botsStore";
import { MatterBotAvatar } from "./MatterBotAvatar";
import { matterBotIdentityFace } from "./MatterBotIdentityAvatar";
import { openMatterNewRoom } from "./MatterBotRoomSettings";
import { matterBotLink, useMatterBotRoster } from "./matterBotHosts";

/** "New bot" and "Message <bot>" for each Matter Bot, while the add-on is on. */
export function useMatterBotsPaletteItems(): CommandPaletteActionItem[] {
  const gt = useGT();
  const navigate = useNavigate();
  const { bots, primaryBots, openNewBot } = useMatterBotRoster(useBotsState());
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
  if (primaryBots.length >= 2) {
    items.push({
      kind: "action",
      value: "action:matter-room-new",
      searchTerms: ["room", "group", "group chat", "bots", "crew", "together"],
      title: gt`New room`,
      icon: <UsersIcon className={ITEM_ICON_CLASS} />,
      run: async () => openMatterNewRoom(),
    });
  }
  for (const bot of bots) {
    items.push({
      kind: "action",
      value: `action:matter-bot-message:${botKey(bot)}`,
      searchTerms: [
        "bot",
        "message",
        "chat",
        bot.name,
        String(bot.metadata["handle"] ?? ""),
        bot.hostLabel ?? "",
        bot.environmentId,
      ],
      title: gt`Message ${{ name: bot.name }}`,
      description: bot.disconnected ? [bot.hostLabel, gt`Disconnected`].join(" · ") : bot.hostLabel,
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
        await navigate(matterBotLink(bot));
      },
    });
  }
  return items;
}
