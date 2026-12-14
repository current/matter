import { requireNativeView } from "expo";
import { useGT, useLocale } from "gt-react-native";
import { useState } from "react";
import {
  ActivityIndicator,
  StyleSheet,
  useColorScheme,
  type NativeSyntheticEvent,
  type ViewProps,
} from "react-native";

import { useNowMinuteMs } from "../../../../lib/clock";
import { chatRowTime } from "../drawer/chatPreview";
import { chatRowTimeLabel } from "../drawer/DrawerRows";
import { useMatterRootNavigation } from "../navigation/matterRoutes";
import { setBotMode } from "../navigation/matterNavigationStore";
import { useShellChrome } from "../navigation/shellChrome";
import { preloadChat, useOpenChat } from "../navigation/useOpenChat";
import { searchBotMode } from "./botModeData";
import { BOT_BAR_COLUMN } from "./botModeLayout";
import { setBotModeBot, setBotModePage, useBotModeState } from "./botModeStore";
import type { BotModeChat, BotModeFace, BotModePage, BotModeTarget } from "./botModeTypes";
import { useAskBot } from "./useAskBot";
import { useBotModeData } from "./useBotModeData";

interface BarRow {
  readonly id: string;
  readonly title: string;
  readonly subtitle?: string | null;
  /** "crew" and "bot" are the bar's own glyphs; anything else is an SF Symbol. */
  readonly symbol?: string;
  readonly count?: string;
  readonly selected?: boolean;
  readonly emphasized?: boolean;
  readonly face?: BotModeFace | null;
}

interface BarEvent {
  readonly type:
    | "open"
    | "select"
    | "recent"
    | "result"
    | "query"
    | "section"
    | "ask"
    | "bot"
    | "action"
    | "submit";
  readonly id: string;
}

interface BotBarProps extends ViewProps {
  readonly rows: readonly BarRow[];
  readonly recents: readonly BarRow[];
  readonly results: readonly BarRow[];
  readonly bots: readonly BarRow[];
  readonly actions: readonly BarRow[];
  readonly selectedBot: string;
  readonly avatar: BotModeFace | null;
  readonly sectionSymbol: string;
  readonly labels: Readonly<Record<string, string>>;
  readonly column: number;
  readonly appearance: string;
  readonly onBarEvent: (event: NativeSyntheticEvent<BarEvent>) => void;
}

// The bar and the menu it opens into are one SwiftUI tree (`T3BotBarView.swift`): the capsule
// grows into the panel as a single piece of Liquid Glass, which views driven from here can't do.
const NativeBotBar = requireNativeView<BotBarProps>("T3NativeControls", "BotBar");

const PAGE_SYMBOL: Record<BotModePage, string> = {
  crew: "crew",
  rooms: "bubble.left.and.bubble.right.fill",
  today: "sun.max.fill",
};
const SETTINGS_SYMBOL = "gearshape.fill";

/** Bot Mode's bar, over every section of the shell. */
export function BotModeBar() {
  const gt = useGT();
  const locale = useLocale();
  const chrome = useShellChrome();
  const root = useMatterRootNavigation();
  const scheme = useColorScheme();
  const data = useBotModeData();
  const { page, botKey } = useBotModeState();
  const openChat = useOpenChat();
  const { ask, busy } = useAskBot();
  const [query, setQuery] = useState("");

  const bot = data.crew.find((item) => item.key === botKey) ?? data.crew[0] ?? null;
  const onHome = chrome.section === "HomeTab";
  const onSettings = chrome.section === "SettingsTab";
  const results = searchBotMode(data, query);

  const pageTitle: Record<BotModePage, string> = {
    crew: gt({ context: "Bot Mode: the page of every bot" })`Crew`,
    rooms: gt({ context: "group chats of bots" })`Rooms`,
    today: gt({ context: "Bot Mode: what the bots have for today" })`Today`,
  };
  const askTitle = bot ? gt`Ask ${{ name: bot.name }}` : gt`New Bot`;
  const rows: BarRow[] = [
    {
      id: "crew",
      title: pageTitle.crew,
      symbol: PAGE_SYMBOL.crew,
      count: data.loaded ? String(data.crew.length) : undefined,
      selected: onHome && page === "crew",
    },
    { id: bot ? "ask" : "new-bot", title: askTitle, symbol: bot ? "bot" : "plus" },
    {
      id: "rooms",
      title: pageTitle.rooms,
      symbol: PAGE_SYMBOL.rooms,
      selected: onHome && page === "rooms",
    },
    {
      id: "today",
      title: pageTitle.today,
      symbol: PAGE_SYMBOL.today,
      selected: onHome && page === "today",
    },
    { id: "settings", title: gt`Settings`, symbol: SETTINGS_SYMBOL, selected: onSettings },
  ];
  const actions: BarRow[] = [
    ...(data.canAddBot ? [{ id: "new-bot", title: gt`New Bot`, symbol: "plus" }] : []),
    { id: "exit", title: gt`Exit Bot Mode`, symbol: "rectangle.portrait.and.arrow.right" },
  ];
  // A bot's Main chat goes by the bot's name; any other topic follows it, as "Rex · Launch plan".
  const recentTitle = (chat: BotModeChat) => {
    const main = data.crew.find((item) => item.key === chat.botKey)?.chat?.threadId;
    return main === chat.ref.threadId ? chat.botName : `${chat.botName} · ${chat.title}`;
  };
  const now = useNowMinuteMs();
  const yesterday = gt({ context: "when a chat last moved" })`Yesterday`;
  const sectionTitle = onSettings ? gt`Settings` : pageTitle[page];

  const showPage = (next: BotModePage) => {
    setBotModePage(next);
    chrome.openSection("HomeTab");
  };
  const go = (target: BotModeTarget) => {
    if (target.kind === "room") return root.navigate("BotRoom", target.params);
    const chat =
      target.kind === "chat"
        ? target.ref
        : (data.crew.find((item) => item.key === target.botKey)?.chat ?? null);
    if (target.kind === "bot") setBotModeBot(target.botKey);
    if (!chat) return;
    preloadChat(chat);
    openChat(chat);
  };
  const handle = ({ type, id }: BarEvent) => {
    switch (type) {
      case "query":
        return setQuery(id);
      case "open":
        return id === "0" ? setQuery("") : undefined;
      case "section":
        return chrome.openSection(onSettings ? "SettingsTab" : "HomeTab");
      case "ask":
        return bot ? ask(bot.entry) : root.navigate("NewBot");
      case "bot":
        return setBotModeBot(id);
      case "select":
        if (id === "crew" || id === "rooms" || id === "today") return showPage(id);
        if (id === "settings") return chrome.openSection("SettingsTab");
        if (id === "ask" && bot) return ask(bot.entry);
        return root.navigate("NewBot");
      case "action":
        return id === "exit" ? setBotMode(false) : root.navigate("NewBot");
      case "recent": {
        const chat = data.recents.find((item) => item.key === id);
        return chat ? go({ kind: "chat", ref: chat.ref }) : undefined;
      }
      case "result":
      case "submit": {
        const result = type === "submit" ? results[0] : results.find((item) => item.key === id);
        return result ? go(result.target) : undefined;
      }
    }
  };

  return (
    <>
      <NativeBotBar
        style={StyleSheet.absoluteFill}
        rows={rows}
        recents={data.recents.map((chat) => ({
          id: chat.key,
          title: recentTitle(chat),
          subtitle: chatRowTimeLabel(
            chatRowTime(new Date(chat.time).toISOString(), now),
            locale,
            yesterday,
          ),
          face: chat.face,
        }))}
        results={results.map((result) => ({
          id: result.key,
          title: result.title,
          subtitle: result.subtitle,
          face: result.face,
          symbol: result.symbol ?? undefined,
          emphasized: true,
        }))}
        bots={data.crew.map((item) => ({ id: item.key, title: item.name }))}
        actions={actions}
        selectedBot={bot?.key ?? ""}
        avatar={bot?.face ?? null}
        sectionSymbol={onSettings ? SETTINGS_SYMBOL : PAGE_SYMBOL[page]}
        labels={{
          avatar: bot
            ? gt({
                context: "button: the selected bot; opens a list to pick another",
              })`${{ name: bot.name }}, switch bot`
            : gt`Bots`,
          bots: gt`Bots`,
          section: sectionTitle,
          ask: askTitle,
          menu: gt({ context: "button: opens Bot Mode's menu of pages and recent chats" })`Menu`,
          search: gt`Search`,
          placeholder: gt({ context: "search field placeholder" })`Search anything…`,
          recents: gt`Recent chats`,
          empty: gt`No Results`,
          close: gt`Close menu`,
          clear: gt`Clear search`,
        }}
        column={BOT_BAR_COLUMN}
        appearance={scheme ?? ""}
        onBarEvent={(event) => handle(event.nativeEvent)}
      />
      {busy ? (
        <ActivityIndicator
          accessibilityLabel={gt`New Conversation`}
          style={StyleSheet.absoluteFill}
        />
      ) : null}
    </>
  );
}
