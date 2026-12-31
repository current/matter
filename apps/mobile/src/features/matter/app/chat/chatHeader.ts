import type {
  NativeStackHeaderItem,
  NativeStackHeaderItemMenu,
  NativeStackNavigationOptions,
} from "@react-navigation/native-stack";
import { StackActions, useNavigation } from "@react-navigation/native";
import { asideSessionIdOfThread } from "@t3tools/client-runtime/matter/aside";
import { threadCanChangeProject } from "@t3tools/client-runtime/state/peerLinks";
import { AuthOrchestrationReadScope, AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { MATTER_ROOM_THREAD_PREFIX } from "@t3tools/contracts/matterBotRooms";
import type { OrchestrationV2AppThread } from "@t3tools/contracts/orchestrationV2";
import { useGT, useMessages, plural, part, n } from "gt-react-native";
import { createContext, createElement, use, useLayoutEffect } from "react";
import { View } from "react-native";
import { useKeyboardState } from "react-native-keyboard-controller";

import type { AppBarMenu, AppBarMenuItem } from "../../../../components/ui/AppBar.types";
import { tryOpenWebLink } from "../../../../lib/openExternalUrl";
import { deriveUnsentThreadTitle } from "../../../../lib/projectThreadStartTurn";
import { scopedThreadKey } from "../../../../lib/scopedEntities";
import { useOpenPullRequest } from "../../../../native/useOpenPullRequest";
import { useProject, useQuietThreadShell } from "../../../../state/entities";
import { useEnvironmentQuery } from "../../../../state/query";
import { useEnvironmentScope } from "../../../../state/session";
import { useQuietThreadStructure } from "../../../../state/use-thread-detail";
import { useSelectedThreadGitActions } from "../../../../state/use-selected-thread-git-actions";
import { useSelectedThreadGitState } from "../../../../state/use-selected-thread-git-state";
import { useSelectedThreadWorktree } from "../../../../state/use-selected-thread-worktree";
import { vcsEnvironment } from "../../../../state/vcs";
import { withNativeGlassHeaderItem } from "../../../layout/native-glass-header-items";
import { threadCanArchive } from "../../../home/threadArchive";
import { PullRequestGlyph } from "../../../pull-requests/pullRequestGlyphs";
import { useThreadQueuedCount } from "../../../threads/ThreadQueueControl";
import {
  useThreadGitMenuDefinition,
  type ThreadGitMenuProps,
} from "../../../threads/ThreadGitControls";
import { useCanMoveThreadWorkspace } from "../../../threads/useThreadWorkspace";
import { jumpToMatterAttention, useMatterAttentionRow } from "../../attention/useNextAttention";
import { useMatterRibbonGitMenu } from "../../ribbon/useMatterRibbonGitMenu";
import { asideModelLabel } from "../aside/asideCopy";
import { useAsideSession } from "../aside/asideStore";
import { useBotForChat } from "../api/matterBots";
import { botChatReadOnly } from "../bots/botTopics";
import { useSideStatusBar } from "./ChatHeaderEdge";
import { useBotChatTitle } from "../bots/BotChatTitle";
import {
  useMatterNavigation,
  useMatterRootNavigation,
  type ChatParams,
} from "../navigation/matterRoutes";
import { openChatAction } from "../navigation/chatPlacement";
import { useHomeNavigation } from "../navigation/homeNavigation";
import { setZenMode, useMatterNavigationMode } from "../navigation/matterNavigationStore";
import { pageOptions } from "../navigation/matterScreenOptions";
import { setPageBack } from "../navigation/pageBackStore";
import { useTabletopDeck } from "../navigation/useShellLayout";
import { MatterSpace } from "../ui/tokens";
import { ShellChromeContext } from "../navigation/shellChrome";
import { botModelMenuItems, useBotModelMenu } from "./bot/botModelMenuStore";
import { useChatGround } from "./chatColors";
import { useChatCreationDetail } from "./chatCreation";
import { GuestMark, useChatGuests } from "./chatGuests";

type NativeMenuItems = NativeStackHeaderItemMenu["menu"]["items"];
type NativeIcon = NonNullable<Extract<NativeStackHeaderItem, { type: "button" }>["icon"]>;

export const GIT_SYMBOL = "arrow.triangle.branch";

export function sf(name: string): NativeIcon {
  return { type: "sfSymbol", name: name as never };
}

export function nativeMenuItems(items: ReadonlyArray<AppBarMenuItem>): NativeMenuItems {
  return items.map((item) =>
    "items" in item
      ? {
          type: "submenu" as const,
          label: item.title ?? "",
          icon: item.icon ? sf(item.icon) : undefined,
          inline: item.inline,
          items: nativeMenuItems(item.items),
        }
      : {
          type: "action" as const,
          label: item.title,
          description: item.subtitle,
          icon: item.icon ? sf(item.icon) : undefined,
          disabled: item.disabled,
          destructive: item.destructive,
          state: item.selected ? ("on" as const) : undefined,
          onPress: item.onPress,
        },
  );
}

/** Points the ribbon's pull request row at the PR button's opener (the menu's own may not route here). */
function withPullRequestOpener(
  items: ReadonlyArray<AppBarMenuItem>,
  open: () => void,
): ReadonlyArray<AppBarMenuItem> {
  return items.map((item) =>
    "items" in item
      ? { ...item, items: withPullRequestOpener(item.items, open) }
      : item.id === "matter-ribbon-pr"
        ? { ...item, onPress: open }
        : item,
  );
}

/** What the chat's bar shows, wherever it draws: the top bar, or the deck in tabletop. */
export interface ChatBarModel {
  readonly title: string;
  readonly subtitle: string;
  /** The git menu, its pull request row opening the PR here; null outside a repository. */
  readonly git: AppBarMenu | null;
  readonly pullRequest: {
    readonly label: string;
    readonly glyph: string;
    readonly open: () => void;
  } | null;
  readonly more: ReadonlyArray<AppBarMenuItem>;
  /** What VoiceOver adds to the title while a guest link is live. */
  readonly guests?: string | null;
  /** A bot's Computer, a button of its own beside More while the bot may browse. */
  readonly computer?: (() => void) | null;
  /** The chat a subagent or delegated task runs under, which its Back returns to in a page. */
  readonly parent: { readonly chat: ChatParams; readonly title: string } | null;
}

/** The chat a thread runs under: a delegated task's across machines, a subagent's in its own. */
function parentChatOf(
  chat: ChatParams,
  thread: Pick<OrchestrationV2AppThread, "lineage" | "delegatedFrom"> | undefined,
): (ChatParams & { readonly title: string | null }) | null {
  if (thread?.delegatedFrom != null) {
    const from = thread.delegatedFrom;
    return { environmentId: from.environmentId, threadId: from.threadId, title: from.title };
  }
  const lineage = thread?.lineage;
  if (lineage?.relationshipToParent !== "subagent" || lineage.parentThreadId === null) return null;
  return { environmentId: chat.environmentId, threadId: lineage.parentThreadId, title: null };
}

/**
 * The chat's bar: the thread's title over its project, the git menu (diff totals, agents
 * and git actions, as on the phone's classic header), the branch's pull request while it has one,
 * and More. Sheets the root stack doesn't mount are left out.
 */
export function useChatBarModel(chat: ChatParams, placement: "pushed" | "page"): ChatBarModel {
  const gt = useGT();
  const messages = useMessages();
  const navigation = useMatterNavigation();
  const root = useMatterRootNavigation();
  // The chat's sheets keep their classic route names and params.
  const classic = useNavigation();
  const target = {
    environmentId: EnvironmentId.make(chat.environmentId),
    threadId: ThreadId.make(chat.threadId),
  };
  const { pendingCreation, detailRef } = useChatCreationDetail(target);
  const shell = useQuietThreadShell(target);
  const projectId = shell?.projectId ?? pendingCreation?.message.creation?.projectId ?? null;
  const project = useProject(
    projectId === null ? null : { environmentId: target.environmentId, projectId },
  );
  const { selectedThreadCwd } = useSelectedThreadWorktree();
  const gitStatus = useEnvironmentQuery(
    selectedThreadCwd === null
      ? null
      : vcsEnvironment.status({
          environmentId: target.environmentId,
          input: { cwd: selectedThreadCwd },
        }),
  ).data;
  const gitState = useSelectedThreadGitState();
  const gitActions = useSelectedThreadGitActions();
  const gitProps: ThreadGitMenuProps = {
    environmentId: target.environmentId,
    threadId: target.threadId,
    currentBranch: shell?.branch ?? null,
    tracksRepositories: (project?.trackedFolders?.length ?? 0) > 0,
    gitStatus,
    gitOperationLabel: gitState.gitOperationLabel,
    onPull: gitActions.onPullSelectedThreadBranch,
    onRunAction: gitActions.onRunSelectedThreadGitAction,
  };
  const gitMenu = useMatterRibbonGitMenu(useThreadGitMenuDefinition(gitProps), gitProps);
  const openPullRequestRoute = useOpenPullRequest();
  const attention = useMatterAttentionRow(target);
  const queued = useThreadQueuedCount(target);
  const guests = useChatGuests(chat);

  // Subagent and delegated threads have no shell; their loaded thread still carries the title.
  // Gated on `detailRef` so a pending creation doesn't trigger a premature 404 subscription.
  const loaded = useQuietThreadStructure(detailRef)?.projection.thread;
  const title =
    shell?.title ??
    loaded?.title ??
    (pendingCreation ? deriveUnsentThreadTitle(pendingCreation.message, messages) : "");
  const parentChat = parentChatOf(chat, loaded);
  const parentShell = useQuietThreadShell(
    parentChat === null
      ? null
      : {
          environmentId: EnvironmentId.make(parentChat.environmentId),
          threadId: ThreadId.make(parentChat.threadId),
        },
  );
  // The branch lives in the git menu: a slug under the title reads as a terminal's prompt.
  const owner = useBotForChat(chat, shell);
  const topic = owner !== null && owner.bot.mainThreadId !== chat.threadId;
  // A bot's Main names its handle only where it adds something: "@rex" under "Rex" says nothing.
  const subtitle = topic
    ? owner.bot.name
    : owner !== null
      ? owner.bot.handle.toLowerCase() === owner.bot.name.toLowerCase()
        ? ""
        : `@${owner.bot.handle}`
      : (project?.title ?? "");
  const pr = gitStatus?.pr ?? null;
  // The chat's sheets live on the root stack, whichever stack holds the chat.
  const mountedRoutes: ReadonlyArray<string> = root.getState()?.routeNames ?? [];
  const has = (name: string) => mountedRoutes.includes(name);
  const openPullRequest = (url: string) => {
    if (has("PullRequest")) void openPullRequestRoute(url);
    else void tryOpenWebLink(url, "pull-request");
  };
  const showGit = gitMenu !== null && (gitStatus?.isRepo !== false || gitProps.tracksRepositories);

  // A bot's chat leads its menu with the bot's own sheets.
  const canRead = useEnvironmentScope(target.environmentId, AuthOrchestrationReadScope);
  const canOperate = useEnvironmentScope(target.environmentId, AuthOrchestrationOperateScope);
  const canMoveWorkspace =
    useCanMoveThreadWorkspace(target.environmentId) &&
    owner === null &&
    shell !== null &&
    shell.archivedAt === null &&
    threadCanChangeProject(shell) &&
    has("ThreadWorkspace");
  const botParams =
    owner && canRead ? { environmentId: owner.environmentId, botId: owner.bot.id } : null;
  const { zen } = useMatterNavigationMode();
  // The bot's model and effort, which its composer leaves out of the field's row.
  const modelMenu = useBotModelMenu(
    owner === null ? null : scopedThreadKey(target.environmentId, target.threadId),
  );
  const openComputer =
    botParams !== null && owner?.bot.enabled && owner.bot.grants.browser
      ? () => root.navigate("BotComputer", { ...botParams, threadId: target.threadId, placement })
      : null;
  const more: AppBarMenuItem[] = [
    // Zen Mode starts from Labs; a chat only offers the way out.
    ...(zen
      ? [
          {
            id: "zen-mode",
            title: gt`Exit Zen Mode`,
            icon: "arrow.up.left.and.arrow.down.right",
            onPress: () => setZenMode(false),
          } satisfies AppBarMenuItem,
        ]
      : []),
    ...(owner === null &&
    shell &&
    canRead &&
    canOperate &&
    !botChatReadOnly(chat.threadId, owner) &&
    has("BotArtifacts")
      ? [
          {
            id: "chat-artifacts",
            title: gt`Artifacts`,
            icon: "doc.on.doc",
            onPress: () => root.navigate("BotArtifacts", target),
          },
        ]
      : []),
    ...(botParams !== null
      ? [
          {
            id: "bot",
            inline: true,
            items: [
              ...(modelMenu === null
                ? []
                : [
                    {
                      id: "bot-model",
                      // The native bar's submenus take no subtitle, so the row names itself beside the model.
                      title: gt`Model: ${{ model: modelMenu.label }}`,
                      icon: "cpu",
                      items: botModelMenuItems(modelMenu),
                    },
                  ]),
              {
                id: "bot-artifacts",
                title: gt`Artifacts`,
                icon: "doc.on.doc",
                onPress: () =>
                  root.navigate("BotArtifacts", { ...botParams, threadId: target.threadId }),
              },
              {
                id: "bot-files",
                title: gt`Files`,
                icon: "folder",
                onPress: () =>
                  root.navigate("BotConversationFiles", {
                    ...botParams,
                    threadId: target.threadId,
                  }),
              },
              {
                id: "bot-memory",
                title: gt({ context: "a bot's memory files" })`Memory`,
                icon: "brain",
                onPress: () => root.navigate("BotMemory", botParams),
              },
              {
                id: "bot-routines",
                title: gt`Routines`,
                icon: "calendar.badge.clock",
                onPress: () => root.navigate("BotRoutines", botParams),
              },
              ...(openComputer === null
                ? []
                : [
                    {
                      id: "bot-computer",
                      title: gt`Computer`,
                      icon: "display",
                      onPress: openComputer,
                    },
                  ]),
              // Only bots allowed to use email; the sheet says when the add-on is off.
              ...(owner?.bot.grants.email === true
                ? [
                    {
                      id: "bot-email",
                      title: gt`Email`,
                      icon: "envelope",
                      onPress: () => root.navigate("BotEmail", botParams),
                    },
                  ]
                : []),
              ...(owner?.bot.grants.phoneCalls === true
                ? [
                    {
                      id: "bot-calls",
                      title: gt({ context: "a bot's phone calls" })`Calls`,
                      icon: "phone",
                      onPress: () => root.navigate("BotCalls", botParams),
                    },
                  ]
                : []),
              {
                id: "bot-connections",
                title: gt`Connections`,
                icon: "link",
                onPress: () => root.navigate("BotConnections", botParams),
              },
              {
                id: "bot-settings",
                title: gt`Bot Settings`,
                icon: "gearshape",
                onPress: () => root.navigate("BotSettings", botParams),
              },
            ],
          },
        ]
      : []),
    ...(attention !== null
      ? [
          {
            id: "next-attention",
            title:
              attention === "unread"
                ? gt`Next Unread Chat`
                : gt`Next That Needs You (${{ count: attention.needsYou }})`,
            icon: attention === "unread" ? "bubble.left" : "bell.badge",
            onPress: () => {
              const { next } = jumpToMatterAttention(target);
              if (next === null) return;
              // Not the shell's opener: it changes with the drawer's every move, and with it the
              // bar's items, which UIKit would rebuild each time.
              if (placement === "page") root.dispatch(openChatAction(next, true));
              else navigation.dispatch(StackActions.replace("Chat", next));
            },
          },
        ]
      : []),
    ...(has("MatterThreadRecap")
      ? [
          {
            id: "recap",
            title: gt`Recap Chat`,
            icon: "text.alignleft",
            onPress: () => classic.navigate("MatterThreadRecap", target),
          },
        ]
      : []),
    ...(queued > 0 && !botChatReadOnly(chat.threadId, owner) && has("ThreadQueue")
      ? [
          {
            id: "queue",
            title: gt`Queued Messages`,
            subtitle: gt`${plural(
              { count: queued },
              { one: part`${n} message`, other: part`${n} messages` },
            )}`,
            icon: "list.bullet",
            onPress: () => classic.navigate("ThreadQueue", target),
          },
        ]
      : []),
    ...(selectedThreadCwd !== null && has("ThreadFiles")
      ? [
          {
            id: "files",
            title: botParams ? gt`Workspace` : gt`Files`,
            icon: "folder",
            onPress: () => classic.navigate("ThreadFiles", target),
          },
        ]
      : []),
    ...(has("ThreadBackgroundWork") && (shell?.pendingBackgroundTasks.length ?? 0) > 0
      ? [
          {
            id: "background",
            title: gt`Background Work`,
            icon: "gearshape.2",
            onPress: () => classic.navigate("ThreadBackgroundWork", target),
          },
        ]
      : []),
    ...(canMoveWorkspace && shell !== null
      ? [
          {
            id: "move-workspace",
            title: gt`Move to Project…`,
            icon: "arrow.forward.folder",
            disabled: !threadCanArchive(shell.runtime),
            onPress: () =>
              classic.navigate("ThreadWorkspace", {
                environmentId: target.environmentId,
                threadId: target.threadId,
                mode: "project",
              }),
          },
        ]
      : []),
    ...shareGroup([
      ...(has("ThreadGuestShare")
        ? [
            {
              id: "guest-share",
              title: guests?.title ?? gt`Share with a Guest`,
              subtitle: guests?.detail,
              icon: guests?.spoken ? "person.2" : "person.badge.plus",
              onPress: () => classic.navigate("ThreadGuestShare", target),
            },
          ]
        : []),
      ...(has("ThreadHandoff")
        ? [
            {
              id: "handoff",
              title: gt`Continue on Another Machine`,
              icon: "arrow.up.forward.app",
              onPress: () => classic.navigate("ThreadHandoff", target),
            },
          ]
        : []),
    ]),
  ];

  if (chat.threadId.startsWith(MATTER_ROOM_THREAD_PREFIX)) {
    return {
      title,
      subtitle,
      git: null,
      pullRequest: null,
      more: more.filter((item) => item.id === "zen-mode" || item.id === "next-attention"),
      parent: null,
    };
  }

  // A bot's chat is a conversation: no git menu or pull request, whatever folder it works in.
  if (owner !== null) {
    return {
      title,
      subtitle,
      git: null,
      pullRequest: null,
      more,
      computer: openComputer,
      parent: null,
    };
  }

  const shownPr = pr !== null && (pr.state === "open" || pr.state === "merged") ? pr : null;
  const gitItems =
    showGit && gitMenu !== null
      ? pr === null
        ? gitMenu.items
        : withPullRequestOpener(gitMenu.items, () => openPullRequest(pr.url))
      : null;
  return {
    title,
    subtitle,
    guests: guests?.spoken ?? null,
    git: gitMenu !== null && gitItems !== null ? { ...gitMenu, items: gitItems } : null,
    pullRequest:
      shownPr === null
        ? null
        : {
            label: gt`Pull Request #${{ number: shownPr.number }}`,
            glyph:
              shownPr.state === "merged" ? PullRequestGlyph.merged : PullRequestGlyph.pullRequest,
            open: () => openPullRequest(shownPr.url),
          },
    more,
    parent:
      parentChat === null
        ? null
        : {
            chat: { environmentId: parentChat.environmentId, threadId: parentChat.threadId },
            title: parentShell?.title ?? parentChat.title ?? "",
          },
  };
}

/**
 * A chat's title starts beside the bar's leading button however long it is. UIKit's default centres
 * one that fits between the buttons and leads one that doesn't, so it moved from chat to chat.
 */
const LEADING_TITLE = { unstable_navigationItemStyle: "editor" } as const;

/** The mark after a shared chat's title, for the title the native bar draws. */
function guestTitleMark(spoken: string | null | undefined) {
  return { headerTitleMark: spoken ? { element: GUEST_MARK, spoken } : undefined };
}
const GUEST_MARK = createElement(GuestMark);

/** `options` with the guest mark of another bar for the same chat. */
export function withGuestMarkOf(
  options: NativeStackNavigationOptions,
  from: NativeStackNavigationOptions,
): NativeStackNavigationOptions {
  const { headerTitleMark } = from as ReturnType<typeof guestTitleMark>;
  return { ...options, headerTitleMark } as NativeStackNavigationOptions;
}

function chatTitleOptions(headerTitle: NativeStackNavigationOptions["headerTitle"]) {
  if (headerTitle === undefined) return { headerTitle: undefined };
  return {
    headerTitle,
    unstable_headerSubtitle: "",
    scrollEdgeEffects: { top: "hidden", bottom: "soft", left: "hidden", right: "hidden" },
  } as const;
}

/**
 * The chat's native bar. A pushed chat leads with Back; one in Home's place (`page`) with the
 * drawer's menu button, if any. In the Duo's tabletop pose the bar keeps only the title: its
 * controls are on the deck below the crease (`ChatDeckBar`).
 */
export function useChatHeader(chat: ChatParams, placement: "pushed" | "page", capacity = Infinity) {
  const gt = useGT();
  const navigation = useMatterNavigation();
  const chrome = use(ShellChromeContext);
  const tabletop = useTabletopDeck() > 0;
  const ground = useChatGround().hex;
  // The vertical bar carries the toggle itself, so the bar keeps no room for the disc.
  const hasDrawer = !tabletop && (chrome?.menuDisc ?? null) !== null;
  const { title, subtitle, git, pullRequest, more, guests, computer, parent } = useChatBarModel(
    chat,
    placement,
  );
  const railTitle = useSideStatusBar() ? "" : undefined;
  const chatTitle = useBotChatTitle(chat, subtitle) ?? railTitle;
  const minimal = chrome?.zen === true;
  const homeNav = useHomeNavigation();
  const root = useMatterRootNavigation();
  // In a page a subagent has no stack to pop, so its Back opens the chat it runs under there,
  // as a split view's detail column pushes and pops inside itself.
  const back =
    placement === "page" && parent !== null && !tabletop
      ? {
          label: parent.title.length > 0 ? gt`Back to ${{ title: parent.title }}` : gt`Back`,
          open: () => {
            if (chrome?.openChat) chrome.openChat(parent.chat);
            else root.dispatch(openChatAction(parent.chat, true));
          },
        }
      : placement === "page" && chrome?.zen && !tabletop
        ? { label: gt`Back to Recents`, open: () => chrome.openSection("HomeTab") }
        : null;
  const hasBack = back !== null;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the upright Duo's sidebar toggle, drawn by the shell over the page, steps aside for this bar's Back
  useLayoutEffect(() => {
    if (placement !== "page" || !hasBack) return;
    setPageBack(true);
    return () => setPageBack(false);
  }, [placement, hasBack]);
  // The keyboard leaves space for only Dismiss and More below the Duo's menu disc.
  const keyboardUp = useKeyboardState((state) => state.isVisible);
  // Home's chats keep only Back and More on the bar, as Grok Bot's do; git and the PR go in More.
  const alwaysCompact =
    typeof chatTitle === "function" || minimal || homeNav || (railTitle === "" && keyboardUp);
  const count = 1 + (git === null ? 0 : 1) + (pullRequest === null ? 0 : 1) + (computer ? 1 : 0);
  const rightItems = (compact: boolean): NativeStackHeaderItem[] => {
    const moreItems: ReadonlyArray<AppBarMenuItem> = compact
      ? [
          ...(git === null
            ? []
            : [{ id: "git", title: gt`Git`, icon: GIT_SYMBOL, items: git.items }]),
          ...(pullRequest === null
            ? []
            : [
                {
                  id: "pull-request",
                  title: pullRequest.label,
                  icon: pullRequest.glyph,
                  onPress: pullRequest.open,
                },
              ]),
          ...more,
        ]
      : more;

    // UIKit lays right items out from the trailing edge, so More comes first to sit last.
    return tabletop
      ? []
      : [
          ...(moreItems.length > 0
            ? [
                withNativeGlassHeaderItem({
                  type: "menu" as const,
                  label: "",
                  accessibilityLabel: gt`More`,
                  hidesSharedBackground: minimal,
                  icon: sf("ellipsis"),
                  menu: { items: nativeMenuItems(moreItems) },
                }),
              ]
            : []),
          // The bot menu keeps Computer too, so a compact bar loses nothing.
          ...(computer && !compact
            ? [
                withNativeGlassHeaderItem({
                  type: "button" as const,
                  label: "",
                  accessibilityLabel: gt`Computer`,
                  icon: sf("display"),
                  onPress: computer,
                }),
              ]
            : []),
          ...(pullRequest !== null && !compact
            ? [
                withNativeGlassHeaderItem({
                  type: "button" as const,
                  label: "",
                  accessibilityLabel: pullRequest.label,
                  icon: sf(pullRequest.glyph),
                  onPress: pullRequest.open,
                }),
              ]
            : []),
          ...(git !== null && !compact ? [gitHeaderMenu(git)] : []),
        ];
  };
  const items = rightItems(alwaysCompact || count > capacity);
  const compact =
    placement === "page" && !alwaysCompact && count > 1 && !tabletop
      ? { count, items: rightItems(true) }
      : null;
  const setPageBar = use(PageChatBarContext);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the bar is native; its title and UIMenus are set through the navigator's options, or by Home for a chat in its place
  useLayoutEffect(() => {
    const options = {
      ...(placement === "page"
        ? pageChatBar(title, subtitle, hasDrawer, ground, back, minimal)
        : {
            title,
            unstable_headerSubtitle: subtitle.length > 0 ? subtitle : undefined,
            // Back is on the deck in tabletop; the edge swipe still goes back.
            headerBackVisible: !tabletop,
            // The chat's ground under the bar's glass from the push on, not white until the view mounts.
            contentStyle: { backgroundColor: ground },
            ...LEADING_TITLE,
          }),
      ...chatTitleOptions(chatTitle),
      ...guestTitleMark(guests),
      unstable_headerRightItems: () => items,
    } as NativeStackNavigationOptions;
    if (placement === "page" && setPageBar !== null) setPageBar(chat, options, compact);
    else navigation.setOptions(options);
  }, [
    navigation,
    setPageBar,
    chat,
    title,
    subtitle,
    items,
    compact,
    placement,
    hasDrawer,
    tabletop,
    ground,
    back,
    minimal,
    chatTitle,
    guests,
  ]);
}

/**
 * Home's setter for the bar of the chat in its place. Home passes the bar with the page it shows:
 * options a chat set after it mounted reached UIKit a commit later, so New chat slid Home in
 * under the old chat's title.
 */
export const PageChatBarContext = createContext<
  | ((
      chat: ChatParams,
      options: NativeStackNavigationOptions,
      compact?: CompactChatBar | null,
    ) => void)
  | null
>(null);

export interface CompactChatBar {
  readonly count: number;
  readonly items: NativeStackHeaderItem[];
}

/** A chat's bar in Home's place, but for its right items. */
export function pageChatBar(
  title: string,
  subtitle: string,
  hasDrawer: boolean,
  ground: string,
  back: { readonly label: string; readonly open: () => void } | null,
  minimal = false,
) {
  const backItem =
    back === null
      ? []
      : [
          withNativeGlassHeaderItem({
            type: "button" as const,
            label: "",
            accessibilityLabel: back.label,
            hidesSharedBackground: minimal,
            icon: sf(minimal ? "arrow.left" : "chevron.backward"),
            onPress: back.open,
          }),
        ];
  return {
    ...pageOptions("", false),
    headerBackVisible: false,
    ...LEADING_TITLE,
    // Only room for the menu disc, which Home draws over the bar: an RN view inside the bar
    // doesn't keep a tap from the bar, which scrolls the chat to the top.
    unstable_headerLeftItems: () =>
      hasDrawer
        ? [
            {
              type: "custom" as const,
              hidesSharedBackground: true,
              element: createElement(View, {
                style: { width: MatterSpace.hit, height: MatterSpace.hit },
                pointerEvents: "none",
                accessibilityElementsHidden: true,
                importantForAccessibility: "no-hide-descendants",
              }),
            },
            ...backItem,
          ]
        : backItem,
    title,
    unstable_headerSubtitle: subtitle.length > 0 ? subtitle : undefined,
    contentStyle: { backgroundColor: ground },
  };
}

/**
 * The bar of a chat about to show in Home's place, from its thread's shell: its title, and More and
 * the git menu holding their places, inert, until the chat draws its own a commit later, so the
 * title doesn't shorten as they come.
 */
export function useOpeningChatBar(
  chat: ChatParams | null,
  hasDrawer: boolean,
  capacity: number,
): NativeStackNavigationOptions | null {
  const gt = useGT();
  const messages = useMessages();
  const ref =
    chat === null
      ? null
      : {
          environmentId: EnvironmentId.make(chat.environmentId),
          threadId: ThreadId.make(chat.threadId),
        };
  const { pendingCreation } = useChatCreationDetail(ref);
  const shell = useQuietThreadShell(ref);
  const projectId = shell?.projectId ?? pendingCreation?.message.creation?.projectId ?? null;
  const project = useProject(
    ref === null || projectId === null ? null : { environmentId: ref.environmentId, projectId },
  );
  const chrome = use(ShellChromeContext);
  const minimal = chrome?.zen === true;
  const compact = capacity < 2 || minimal;
  const tabletop = useTabletopDeck() > 0;
  const ground = useChatGround().hex;
  const railTitle = useSideStatusBar() ? "" : undefined;
  const chatTitle = useBotChatTitle(chat, project?.title ?? "") ?? railTitle;
  const guests = useChatGuests(chat);
  const asideId = asideSessionIdOfThread(chat?.threadId);
  const aside = useAsideSession(ref?.environmentId ?? EnvironmentId.make("none"), asideId);
  if (chat === null) return null;
  const placeholder = (label: string, symbol: string) =>
    withNativeGlassHeaderItem({
      type: "menu" as const,
      label: "",
      accessibilityLabel: label,
      hidesSharedBackground: minimal,
      icon: sf(symbol),
      menu: { items: [] },
    });
  if (asideId !== null)
    return {
      ...pageChatBar(
        aside?.title ?? "",
        asideModelLabel(aside, messages) ?? "",
        hasDrawer,
        ground,
        null,
      ),
      unstable_headerRightItems: () => (tabletop ? [] : [placeholder(gt`More`, "ellipsis")]),
    } as NativeStackNavigationOptions;
  return {
    ...pageChatBar(
      shell?.title ??
        (pendingCreation ? deriveUnsentThreadTitle(pendingCreation.message, messages) : ""),
      project?.title ?? "",
      hasDrawer,
      ground,
      minimal && !tabletop
        ? { label: gt`Back to Recents`, open: () => chrome.openSection("HomeTab") }
        : null,
      minimal,
    ),
    ...chatTitleOptions(chatTitle),
    ...guestTitleMark(guests?.spoken),
    unstable_headerRightItems: () =>
      tabletop
        ? []
        : compact || typeof chatTitle === "function"
          ? [placeholder(gt`More`, "ellipsis")]
          : [placeholder(gt`More`, "ellipsis"), placeholder(gt`Git controls`, GIT_SYMBOL)],
  } as NativeStackNavigationOptions;
}

/** Share and hand-off sit in their own section, shown only when one of them is mounted. */
function shareGroup(items: ReadonlyArray<AppBarMenuItem>): ReadonlyArray<AppBarMenuItem> {
  return items.length === 0 ? [] : [{ id: "share", inline: true, items }];
}

function gitHeaderMenu(menu: AppBarMenu) {
  return withNativeGlassHeaderItem({
    type: "menu" as const,
    label: "",
    accessibilityLabel: menu.title,
    // The PR has its own button here, so the git menu keeps the branch glyph.
    icon: sf(GIT_SYMBOL),
    menu: {
      title: menu.status,
      items: nativeMenuItems(menu.items),
    },
  });
}
