import { chatRowTime, useChatRowTimeLabel } from "../chats/chatRowTime";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { openNewChat } from "../composer/newChatFocus";
import { MATTER_MARK_PATH } from "@t3tools/shared/matterMark";
import { requireNativeView } from "expo";
import { useGT } from "gt-react-native";
import { use, useState } from "react";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import {
  ActivityIndicator,
  StyleSheet,
  useColorScheme,
  useWindowDimensions,
  type NativeSyntheticEvent,
  type ViewProps,
} from "react-native";

import { useNowMinuteMs } from "../../../../lib/clock";
import { useNativeLayoutMetrics } from "../../../../native/native-layout-metrics";
import { useMatterNeedsYouCount } from "../../attention/useNextAttention";
import { PullRequestGlyph } from "../../../pull-requests/pullRequestGlyphs";
import { searchBotMode } from "../botmode/botModeData";
import { BOT_BAR_COLUMN } from "../botmode/botModeLayout";
import { setBotModeBot, useBotModeState } from "../botmode/botModeStore";
import type { BotModeFace, BotModeTarget } from "../botmode/botModeTypes";
import { useAskBot } from "../botmode/useAskBot";
import { useBotModeData } from "../botmode/useBotModeData";
import { useChatsTimeline } from "../chats/useChatsTimeline";
import { projectTile } from "../drawer/projectTile";
import { useMachineTrouble, useOpenMachines } from "../machines/useMachineTrouble";
import { useMatterRootNavigation, type ChatParams } from "../navigation/matterRoutes";
import {
  ShellSideInsetsContext,
  useShellChrome,
  type MatterSection,
} from "../navigation/shellChrome";
import { preloadChat, useOpenChat } from "../navigation/useOpenChat";
import { useGlassStyle } from "../ui/glassStyleStore";
import { useLayoutMargin } from "../ui/tokens";
import { startVoiceMode, voiceModeSupported } from "../voice/voiceModeStore";
import { useAnyVoiceModeReady, useVoiceModeReadyForMachine } from "../voice/voiceReadiness";
import { agentChats, matchesQuery, mergeNewest } from "./barChats";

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
  /** A project tile's colour: the symbol is drawn white on it. */
  readonly tint?: string;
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

interface AppBarProps extends ViewProps {
  readonly rows: readonly BarRow[];
  readonly recents: readonly BarRow[];
  readonly results: readonly BarRow[];
  readonly bots: readonly BarRow[];
  readonly actions: readonly BarRow[];
  readonly selectedBot: string;
  readonly avatar: BotModeFace | null;
  readonly mark: string | null;
  readonly sectionSymbol: string;
  readonly primarySymbol: string;
  readonly labels: Readonly<Record<string, string>>;
  readonly column: number;
  readonly columnCenter: number;
  readonly pinned: boolean;
  readonly customGlassRim: boolean;
  readonly appearance: string;
  readonly onBarEvent: (event: NativeSyntheticEvent<BarEvent>) => void;
}

// The bar and the menu it opens into are one SwiftUI tree (`T3BotBarView.swift`): the capsule
// grows into the panel as a single piece of Liquid Glass, which views driven from here can't do.
const NativeAppBar = requireNativeView<AppBarProps>("T3NativeControls", "BotBar");

const AGENT = "agent";
const RECENTS = 5;
const RESULTS = 24;

/** Each section the menu lists, with the glyph the capsule shows while it is on screen. */
const SECTION_SYMBOL: Partial<Record<MatterSection, string>> = {
  ChatsTab: "bubble.left.and.bubble.right.fill",
  HomeTab: "square.and.pencil",
  BotsTab: "person.2.fill",
  TasksTab: "checklist",
  PullRequestsTab: PullRequestGlyph.pullRequest,
  CanvasTab: "square.on.square",
  UsageTab: "gauge.with.dots.needle.33percent",
  ArchivedTab: "archivebox.fill",
  SettingsTab: "gearshape.fill",
};

/**
 * The Glass Bar: Matter's whole-app navigation as one floating piece of glass. The disc picks who
 * a new conversation goes to (the Agent or a bot), the capsule shows the section and starts that
 * conversation, and its menu lists the sections, recent chats and a search of everything.
 */
type BarTile = { readonly symbol: string; readonly tint: string };

export function AppBar() {
  const gt = useGT();
  const chrome = useShellChrome();
  const glassStyle = useGlassStyle().value;
  const root = useMatterRootNavigation();
  const scheme = useColorScheme();
  const window = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const bots = useBotModeData();
  const { botKey } = useBotModeState();
  const { items, shellByKey, projectByKey } = useChatsTimeline(undefined, {
    pageArchived: false,
  });
  const needsYou = useMatterNeedsYouCount();
  const openChat = useOpenChat();
  const { ask, busy } = useAskBot();
  const [query, setQuery] = useState("");
  const trouble = useMachineTrouble();
  const openMachines = useOpenMachines();
  const now = useNowMinuteMs();

  // The disc's choice: a bot by key, or the Agent (null, and any bot that has since gone).
  const bot =
    botKey === undefined
      ? (bots.crew.find((item) => item.entry.bot.primary === true) ?? null)
      : botKey === null
        ? null
        : (bots.crew.find((item) => item.key === botKey) ?? null);
  // Where a sidebar is pinned the menu is that sidebar, and a chat opens beside it.
  const pinned = chrome.botMode && chrome.sidebar;
  const shown = chrome.chat;
  const isShown = (ref: ChatParams) =>
    shown !== null && shown.environmentId === ref.environmentId && shown.threadId === ref.threadId;
  const section = chrome.section;
  const has = (name: MatterSection) => chrome.sections.includes(name);
  const rowTime = useChatRowTimeLabel();
  const timeLabel = (time: number) => rowTime(chatRowTime(new Date(time).toISOString(), now));

  const titles: Partial<Record<MatterSection, string>> = {
    ChatsTab: gt`Chats`,
    HomeTab: gt`New Chat`,
    BotsTab: gt`Bots`,
    TasksTab: gt`Tasks`,
    PullRequestsTab: gt`Pull Requests`,
    CanvasTab: gt`Canvas`,
    UsageTab: gt`Usage`,
    ArchivedTab: gt({ context: "page title, settled chats" })`Settled`,
    SettingsTab: gt`Settings`,
  };
  const primaryTitle = bot ? gt`Ask ${{ name: bot.name }}` : gt`New Chat`;
  const sectionRow = (name: MatterSection, count?: number): BarRow => ({
    id: name,
    title: titles[name] ?? "",
    symbol: SECTION_SYMBOL[name],
    count: count ? String(count) : undefined,
    selected: section === name,
  });
  const rows: BarRow[] = [
    sectionRow("ChatsTab", needsYou),
    // Pinned, the primary capsule docked at the column's foot is New Chat; a row would repeat it.
    ...(pinned
      ? []
      : [
          {
            id: "new",
            title: primaryTitle,
            symbol: bot ? "bot" : "square.and.pencil",
            selected: !bot && section === "HomeTab" && shown === null,
          },
        ]),
    ...(has("BotsTab") ? [sectionRow("BotsTab")] : []),
    sectionRow("TasksTab"),
    ...(has("PullRequestsTab") ? [sectionRow("PullRequestsTab")] : []),
    ...(has("CanvasTab") ? [sectionRow("CanvasTab")] : []),
    { ...sectionRow("SettingsTab"), subtitle: trouble?.short },
  ];

  const tileOf = (projectKey: string | null): BarTile => {
    const project = projectKey ? projectByKey.get(projectKey) : undefined;
    return project ? projectTile(project) : { symbol: "bubble.left.fill", tint: "systemGray" };
  };
  const agent = agentChats(items, shellByKey);
  const agentRecents = agent.slice(0, RECENTS).map((item) => ({
    key: item.key,
    ref: item.ref as ChatParams,
    title: item.title.trim() || gt`New Chat`,
    time: Date.parse(item.activityAt),
    face: null as BotModeFace | null,
    tile: tileOf(item.projectKey) as BarTile | null,
  }));
  // A bot's Main chat goes by the bot's name; any other topic follows it, as "Rex · Launch plan".
  const botTitle = (chat: (typeof bots.recents)[number]) => {
    const main = bots.crew.find((item) => item.key === chat.botKey)?.chat?.threadId;
    return main === chat.ref.threadId ? chat.botName : `${chat.botName} · ${chat.title}`;
  };
  const botRecents = bots.recents.map((chat) => ({
    key: chat.key,
    ref: chat.ref,
    title: botTitle(chat),
    time: chat.time,
    face: chat.face,
    tile: null as BarTile | null,
  }));
  const recents = mergeNewest(agentRecents, botRecents, RECENTS);

  const agentResults: BarRow[] = query.trim()
    ? agent
        .filter((item) => matchesQuery(query, item.title, item.projectName, item.branch))
        .slice(0, RESULTS)
        .map((item) => {
          const tile = tileOf(item.projectKey);
          return {
            id: `chat:${item.key}`,
            title: item.title.trim() || gt`New Chat`,
            subtitle: item.projectName,
            symbol: tile.symbol,
            tint: tile.tint,
            emphasized: true,
          };
        })
    : [];
  const botResults = searchBotMode(bots, query);
  const results: BarRow[] = [
    ...botResults.map((result) => ({
      id: result.key,
      title: result.title,
      subtitle: result.subtitle,
      face: result.face,
      symbol: result.symbol ?? undefined,
      emphasized: true,
    })),
    ...agentResults,
  ].slice(0, RESULTS);

  // With a bot picked, Voice Mode is that bot's: it runs in the bot's main chat, on its machine.
  // A bot whose chat isn't set up yet offers none, rather than a session with no bot behind it.
  const botVoiceChat = bot?.chat ?? null;
  const anyVoiceReady = useAnyVoiceModeReady();
  const botMachineVoiceReady = useVoiceModeReadyForMachine(
    botVoiceChat ? String(botVoiceChat.environmentId) : null,
  );
  const voiceReady = bot === null ? anyVoiceReady : botVoiceChat !== null && botMachineVoiceReady;
  const actions: BarRow[] = [
    ...(voiceReady
      ? bot === null
        ? [{ id: "voice", title: gt`Voice Mode`, symbol: "waveform" }]
        : [{ id: "voice", title: gt`Voice Mode`, subtitle: bot.name, symbol: "waveform" }]
      : []),
    ...(bots.canAddBot ? [{ id: "new-bot", title: gt`New Bot`, symbol: "plus" }] : []),
  ];

  const show = (target: MatterSection) => {
    if (has(target)) chrome.openSection(target);
  };
  const open = (chat: ChatParams) => {
    preloadChat(chat);
    openChat(chat);
  };
  const go = (target: BotModeTarget) => {
    if (target.kind === "room") return root.navigate("BotRoom", target.params);
    const chat =
      target.kind === "chat"
        ? target.ref
        : (bots.crew.find((item) => item.key === target.botKey)?.chat ?? null);
    if (target.kind === "bot") setBotModeBot(target.botKey);
    if (chat) open(chat);
  };
  const start = () => (bot ? ask(bot.entry) : openNewChat(chrome));
  const startBarVoice = () => {
    if (bot === null) return root.navigate("MatterVoiceMode");
    if (botVoiceChat === null) return;
    const expectedBotId = bot.entry.bot.id;
    if (!voiceModeSupported) {
      return root.navigate("MatterVoiceMode", {
        environmentId: botVoiceChat.environmentId,
        threadId: botVoiceChat.threadId,
        threadTitle: bot.name,
        expectedBotId,
      });
    }
    open(botVoiceChat);
    startVoiceMode({
      environmentId: botVoiceChat.environmentId as EnvironmentId,
      threadId: botVoiceChat.threadId,
      title: bot.name,
      expectedBotId,
    });
  };
  const handle = ({ type, id }: BarEvent) => {
    switch (type) {
      case "query":
        return setQuery(id);
      case "open":
        return id === "0" ? setQuery("") : undefined;
      case "section":
        return show(section);
      case "ask":
        return start();
      case "bot":
        return setBotModeBot(id === AGENT ? null : id);
      case "select":
        if (id === "SettingsTab" && trouble) return openMachines();
        return id === "new" ? start() : show(id as MatterSection);
      case "action":
        if (id === "voice") return startBarVoice();
        return root.navigate("NewBot");
      case "recent": {
        const chat = recents.find((item) => item.key === id);
        return chat ? open(chat.ref) : undefined;
      }
      case "result":
      case "submit": {
        const key = type === "submit" ? results[0]?.id : id;
        if (key?.startsWith("chat:")) {
          const item = agent.find((entry) => `chat:${entry.key}` === key);
          return item ? open(item.ref as ChatParams) : undefined;
        }
        const result = botResults.find((item) => item.key === key);
        return result ? go(result.target) : undefined;
      }
    }
  };

  // Floating, the bar spans the window (its menu's blur covers the Duo's vertical bar too) and
  // centres its column on the page between the sides the shell keeps clear. Beside the Duo's
  // vertical bar the page's content runs up to that bar (its margin there is the bar), so the
  // column reaches one margin further on that side and the bar ends where the content does.
  const sides = use(ShellSideInsetsContext);
  const margin = useLayoutMargin();
  const barEdge = useNativeLayoutMetrics()?.verticalBarEdge ?? "none";
  const reachLeft = barEdge === "left" && sides.left > 0 ? margin : 0;
  const reachRight = barEdge === "right" && sides.right > 0 ? margin : 0;
  const pageWidth = window.width - sides.left - sides.right + reachLeft + reachRight;
  const columnCenter = pinned ? 0 : sides.left - reachLeft + pageWidth / 2;

  return (
    <>
      <NativeAppBar
        // Pinned, the column keeps off the crease the Duo's sidebar reaches across as a book.
        style={
          pinned ? [StyleSheet.absoluteFill, { right: insets.right }] : StyleSheet.absoluteFill
        }
        pinned={pinned}
        customGlassRim={glassStyle === "custom"}
        rows={rows}
        recents={recents.map((chat) => ({
          id: chat.key,
          title: chat.title,
          subtitle: timeLabel(chat.time),
          face: chat.face,
          symbol: chat.tile?.symbol,
          tint: chat.tile?.tint,
          selected: pinned && section === "HomeTab" && isShown(chat.ref),
        }))}
        results={results}
        bots={[
          {
            id: AGENT,
            title: gt({ context: "the default coding agent, as opposed to a bot" })`Agent`,
          },
          ...bots.crew.map((item) => ({ id: item.key, title: item.name })),
        ]}
        actions={actions}
        selectedBot={bot?.key ?? AGENT}
        avatar={bot?.face ?? null}
        mark={bot ? null : MATTER_MARK_PATH}
        sectionSymbol={SECTION_SYMBOL[section] ?? SECTION_SYMBOL.ChatsTab!}
        primarySymbol={bot ? "bot" : "square.and.pencil"}
        labels={{
          avatar: bot
            ? gt({
                context: "button: who a new conversation goes to; opens a list to pick another",
              })`${{ name: bot.name }}, change who you talk to`
            : gt({
                context: "button: who a new conversation goes to; opens a list to pick another",
              })`Agent, change who you talk to`,
          bots: gt({ context: "menu title: who a new conversation goes to" })`Talk To`,
          section: titles[section] ?? gt`Chats`,
          ask: primaryTitle,
          menu: gt({ context: "button: opens the menu of sections and recent chats" })`Menu`,
          search: gt`Search`,
          placeholder: gt({ context: "search field placeholder" })`Search anything…`,
          recents: gt`Recent chats`,
          empty: gt`No Results`,
          close: gt`Close menu`,
          clear: gt`Clear search`,
        }}
        column={pinned ? BOT_BAR_COLUMN : Math.min(BOT_BAR_COLUMN, pageWidth)}
        columnCenter={columnCenter}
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
