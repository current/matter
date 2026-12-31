import type { MenuAction } from "@react-native-menu/menu";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { useGT, useMessages } from "gt-react-native";
import type { ReactNode } from "react";
import { useColorScheme } from "react-native";

import { useMatterNeedsYouChats } from "../../attention/useNextAttention";
import { useMatterBots } from "../api/matterBots";
import { useMatterRootNavigation } from "../navigation/matterRoutes";
import { AccessibleMenuView } from "./AccessibleMenuView";
import { matterSymbol } from "./matterGlyphs";
import { useNeedsYouText } from "./NeedsYouBadge";
import { matterStateWord } from "./stateWords";

const MAX_ITEMS = 12;

/**
 * A long press on Needs You lists the chats it will open, in order, so the row that jumps to one
 * chat shows what waits before it is tapped. The menu's host is the button VoiceOver reads.
 */
export function NeedsYouMenu(props: {
  readonly title: string;
  readonly count: number;
  readonly onOpen: (ref: ScopedThreadRef) => void;
  readonly children: ReactNode;
}) {
  const gt = useGT();
  const label = [props.title, useNeedsYouText(props.count)].filter(Boolean).join(", ");
  const dark = useColorScheme() === "dark";
  const chats = useMatterNeedsYouChats();
  const root = useMatterRootNavigation();
  const bots = useMatterBots().bots;
  const computers = bots.filter(({ bot }) => bot.signInSite);
  const computerActions = computers.map(({ bot, environmentId }) => ({
    id: `computer/${environmentId}/${bot.id}`,
    title: bot.name,
    subtitle: gt`Sign in needed on ${{ site: bot.signInSite ?? "" }}`,
    image: matterSymbol("machine"),
  }));
  const m = useMessages();
  const failed = matterStateWord("failed", m);
  const blocked = matterStateWord("needs", m, "blocked");
  const waiting = gt`Waiting on you`;
  const botName = (chat: (typeof chats)[number]) =>
    chat.botId === null
      ? undefined
      : bots.find(
          ({ bot, environmentId }) =>
            bot.id === chat.botId && environmentId === chat.ref.environmentId,
        )?.bot.name;
  const actions: MenuAction[] = chats.slice(0, MAX_ITEMS).map((chat) => ({
    id: chat.key,
    title: botName(chat) ?? chat.title,
    subtitle: chat.failed
      ? failed
      : chat.blocked
        ? blocked
        : botName(chat)
          ? chat.title || waiting
          : waiting,
    image: matterSymbol(chat.failed ? "warning" : "needsYou"),
  }));
  return (
    <AccessibleMenuView
      accessible
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityShowsLargeContentViewer
      accessibilityLargeContentTitle={props.title}
      title={gt`Needs You`}
      actions={[...computerActions, ...actions].slice(0, MAX_ITEMS)}
      themeVariant={dark ? "dark" : "light"}
      shouldOpenOnLongPress
      onPressAction={({ nativeEvent }) => {
        const waiting = computers.find(
          ({ bot, environmentId }) => `computer/${environmentId}/${bot.id}` === nativeEvent.event,
        );
        if (waiting) {
          root.navigate("BotComputer", {
            environmentId: waiting.environmentId,
            botId: waiting.bot.id,
          });
          return;
        }
        const chat = chats.find((candidate) => candidate.key === nativeEvent.event);
        if (chat) props.onOpen(chat.ref);
      }}
    >
      {props.children}
    </AccessibleMenuView>
  );
}
