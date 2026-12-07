import { useNavigate } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { BotIcon, UsersIcon } from "lucide-react";

import { useIsAddonEnabled } from "../../../addons/useAddonRegistry";
import { ITEM_ICON_CLASS, type CommandPaletteActionItem } from "../../CommandPalette.logic";
import { useBotsState } from "../botsStore";
import { MatterBotAvatar } from "./MatterBotAvatar";
import { matterBotIdentityFace } from "./MatterBotIdentityAvatar";
import { openMatterNewRoom } from "./MatterBotRoomSettings";
import { openMatterNewBot } from "./matterNewBotStore";

/** "New bot" and "Message <bot>" for each Matter Bot, while the add-on is on. */
export function useMatterBotsPaletteItems(): CommandPaletteActionItem[] {
  const gt = useGT();
  const navigate = useNavigate();
  const enabled = useIsAddonEnabled("matter-bots");
  const bots = useBotsState().botsByProvider["matter"] ?? [];
  if (!enabled) return [];
  return [
    {
      kind: "action",
      value: "action:matter-bot-new",
      searchTerms: ["bot", "new bot", "teammate", "agent", "hatch", "crew"],
      title: gt`New bot`,
      icon: <BotIcon className={ITEM_ICON_CLASS} />,
      run: async () => openMatterNewBot(),
    },
    ...(bots.length >= 2
      ? [
          {
            kind: "action" as const,
            value: "action:matter-room-new",
            searchTerms: ["room", "group", "group chat", "bots", "crew", "together"],
            title: gt`New room`,
            icon: <UsersIcon className={ITEM_ICON_CLASS} />,
            run: async () => openMatterNewRoom(),
          },
        ]
      : []),
    ...bots.map((bot): CommandPaletteActionItem => ({
      kind: "action",
      value: `action:matter-bot-message:${bot.remoteBotId}`,
      searchTerms: ["bot", "message", "chat", bot.name, String(bot.metadata["handle"] ?? "")],
      title: gt`Message ${{ name: bot.name }}`,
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
        await navigate({ to: "/bots/matter/$botId", params: { botId: bot.remoteBotId } });
      },
    })),
  ];
}
