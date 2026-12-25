import {
  CommonActions,
  createNavigationContainerRef,
  getActionFromState,
  getStateFromPath,
  type LinkingOptions,
  type NavigationState,
  type PartialState,
  StackActions,
} from "@react-navigation/native";
import * as Linking from "expo-linking";
import * as Notifications from "expo-notifications";
import { getMessages, msg } from "gt-react-native";

import { DEFAULT_HOSTED_APP_URL } from "@t3tools/shared/connectAuth";

import * as Dialog from "../../../../components/ui/Dialog";
import { environmentCatalog } from "../../../../connection/catalog";
import { shouldHandleAppLink } from "../../../../lib/appLinking";
import {
  firstNativeLayoutMetrics,
  NATIVE_METRICS_TIMEOUT_MS,
} from "../../../../native/native-layout-metrics";
import { openOverPages } from "../../../../native/presentedRoutes";
import { appAtomRegistry } from "../../../../state/atom-registry";
import { hasCloudPublicConfig } from "../../../cloud/publicConfig";
import { pairingLinksAllowed } from "../../../connection/devAutoConnect";
import { startMatterAutoPair } from "../machines/matterAutoPair";
import { launchedMatterInterface } from "../matterInterfaceStore";
import { withLinkedChatPlacement } from "./chatPlacement";
import { settleLastChatRestore } from "./lastChatStore";
import type { ChatParams, MatterRootParamList, PairMachineParams } from "./matterRoutes";
import { chatOpensInPageNow } from "./regularShell";
import { openWithRows } from "./useOpenChat";

export const matterNavigationRef = createNavigationContainerRef<MatterRootParamList>();

/** Same paths as the classic app, so notifications, widgets, shortcuts and old links still land. */
const config: NonNullable<LinkingOptions<MatterRootParamList>["config"]> = {
  // A linked page opens over the shell, with Home beneath it to go back to. A linked chat does too
  // under the Tab Bar; with a drawer it opens in Home's place (`withLinkedChatPlacement`).
  initialRouteName: "Main",
  screens: {
    Main: {
      screens: {
        HomeTab: "",
        TasksTab: { screens: { Tasks: "tasks" } },
        CanvasTab: { screens: { Canvas: "canvas" } },
        SettingsTab: {
          screens: {
            Settings: "settings",
            Machines: "settings/environments",
            Machine: "settings/environments/:environmentId",
            MachinePermissions: "settings/environments/:environmentId/permissions",
            Maintenance: "settings/maintenance",
            MatterConnect: "settings/matter-connect",
            Usage: "settings/usage",
            Appearance: "settings/appearance",
            Language: "settings/language",
            ChatBehavior: {
              path: "settings/follow-ups",
              alias: ["settings/chat", "settings/keyboard"],
            },
            General: "settings/general",
            Notifications: "settings/notifications",
            Voice: { path: "settings/voice", alias: ["settings/microphone"] },
            Sidebar: "settings/sidebar",
            Addons: "settings/addons",
            Advanced: "settings/advanced",
            Browser: "settings/browser",
            UsageLimits: "settings/usage-limits",
            Labs: "settings/labs",
            Diagnostics: "settings/diagnostics",
            Storage: "settings/client-storage",
            Licenses: "settings/open-source-licenses",
            License: "settings/open-source-licenses/:entryKey",
            Legal: "settings/legal",
            About: "settings/about",
            Providers: { path: "settings/provider-accounts", alias: ["settings/providers"] },
            Threads: {
              path: "settings/new-threads",
              alias: ["settings/agent-behavior", "settings/thread-preferences"],
            },
            Delegation: "settings/delegation",
            Worktrees: "settings/worktrees",
            SourceControl: "settings/source-control",
            Projects: "settings/project",
            ScheduledTasks: "settings/scheduled-tasks",
            ScheduledTaskSheet: { screens: { ScheduledTask: "settings/scheduled-tasks/new" } },
          },
        },
      },
    },
    Chat: "threads/:environmentId/:threadId",
    Search: "search",
    PullRequests: "pull-requests",
    Usage: "usage",
    BotComputer: "bots/:environmentId/:botId/computer",
    PairMachine: { path: "connections/new", alias: ["settings/environment-new"] },
  },
};

function hasSavedMachines(): boolean {
  return appAtomRegistry.get(environmentCatalog.catalogValueAtom).entries.size > 0;
}

type LinkState = PartialState<NavigationState>;

// React Navigation types `initialRouteName` only one navigator deep, so a link to a page below a
// tab's root gets that root put beneath it here, to go back to.
const STACK_ROOTS: Readonly<Record<string, string>> = { SettingsTab: "Settings" };

function withStackRoots(state: LinkState): LinkState {
  return {
    ...state,
    routes: state.routes.map((route) => {
      const child = route.state as LinkState | undefined;
      if (!child) return route;
      const root = STACK_ROOTS[route.name];
      const nested = withStackRoots(child);
      return {
        ...route,
        state:
          root && nested.routes[0]?.name !== root
            ? { ...nested, index: undefined, routes: [{ name: root }, ...nested.routes] }
            : nested,
      };
    }),
  };
}

function pairRouteParams(state: LinkState | undefined): PairMachineParams | null {
  const route = state?.routes.find((candidate) => candidate.name === "PairMachine");
  return route ? ((route.params ?? {}) as PairMachineParams) : null;
}

// Pages only the classic app has (a chat's terminal, the New Chat quick action) open the nearest
// page this app has above them.
function stateFromKnownPath(path: string): LinkState | undefined {
  const state = getStateFromPath<MatterRootParamList>(path, config) as LinkState | undefined;
  if (state) return state;
  const segments = (path.split(/[?#]/)[0] ?? "").split("/").filter(Boolean);
  while (segments.length > 0) {
    segments.pop();
    const parent = getStateFromPath<MatterRootParamList>(segments.join("/"), config);
    if (parent) return parent as LinkState;
  }
  return undefined;
}

/**
 * Pairing links prefill (and in development auto-connect) only where `pairingLinksAllowed()`, so a
 * store build never pairs with a host a link chose. Without a machine, the app is onboarding:
 * a pairing link opens its pairing page and every other link is dropped.
 */
export function matterStateFromPath(path: string): LinkState | undefined {
  const state = stateFromKnownPath(path);
  const pair = pairRouteParams(state);
  const allowed = pairingLinksAllowed();
  const params: PairMachineParams =
    allowed && pair?.pairingUrl ? { pairingUrl: pair.pairingUrl } : {};
  if (
    pair &&
    allowed &&
    params.pairingUrl &&
    (pair.autoConnect === "1" || pair.autoConnect === "true")
  ) {
    startMatterAutoPair(params.pairingUrl);
  }
  if (!hasSavedMachines()) {
    return pair ? { routes: [{ name: "Welcome" }, { name: "Pair", params }] } : undefined;
  }
  if (pair) return { routes: [{ name: "Main" }, { name: "PairMachine", params }] };
  return state ? withLinkedChatPlacement(withStackRoots(state), chatOpensInPageNow()) : state;
}

const linkHost: Parameters<typeof openOverPages>[0] = {
  state: () => (matterNavigationRef.isReady() ? matterNavigationRef.getRootState() : undefined),
  pop: ({ stackKey, source, count }) =>
    matterNavigationRef.dispatch({ ...StackActions.pop(count), source, target: stackKey }),
  isAsking: () => Dialog.isConfirming(),
  askToDiscard: (discard) =>
    void getMessages().then((m) =>
      Dialog.confirm({
        title: m(msg("Discard Changes?")),
        message: m(msg("What you typed will be lost.")),
        cancelText: m(msg("Keep Editing")),
        confirmText: m(msg("Discard Changes")),
        destructive: true,
        onConfirm: discard,
      }),
    ),
};

/** Follows a link; one to a chat waits for its rows and closes any sheet it would land inside. */
function followLink(href: string, follow: (href: string) => void): void {
  const [, environmentId, threadId] = /threads\/([^/?#]+)\/([^/?#]+)/.exec(href) ?? [];
  if (!environmentId || !threadId) return follow(href);
  openWithRows(
    {
      environmentId: decodeURIComponent(environmentId),
      threadId: decodeURIComponent(threadId),
    } as ChatParams,
    () => openOverPages(linkHost, () => follow(href)),
  );
}

/** Links that came before the container could take them. */
let pendingLinks: { readonly url: string; readonly follow: () => void }[] = [];
let launchLinkRead = false;

export const matterLinking: LinkingOptions<MatterRootParamList> = {
  prefixes: [
    Linking.createURL("/"),
    "t3code://",
    "t3code-dev://",
    "t3code-preview://",
    DEFAULT_HOSTED_APP_URL,
  ],
  config,
  filter: (url) => shouldHandleAppLink(url, hasCloudPublicConfig()),
  // Switching interfaces mounts a new container; only the one the app launched in opens the
  // launch link, once, so a switch never reopens it or pairs again.
  getInitialURL: async () => {
    if (launchLinkRead || launchedMatterInterface() !== "matter") return null;
    launchLinkRead = true;
    // App.tsx asked for the tap that launched the app before this, so its link is pending by now.
    await Notifications.getLastNotificationResponseAsync().catch(() => null);
    const early = pendingLinks.at(-1)?.url;
    pendingLinks = [];
    // `getInitialURL` knows only the link that launched the app, not one that came while it loaded.
    const url = early ?? Linking.getLinkingURL() ?? (await Linking.getInitialURL());
    // The closed Duo is known only from these: taken for a phone with a drawer, the chat would open
    // in Home's place, then push over it once they came.
    if (url !== null) await firstNativeLayoutMetrics(NATIVE_METRICS_TIMEOUT_MS);
    return url;
  },
  subscribe: (listener) => {
    const follow = (url: string) => followLink(url, listener);
    const links = Linking.addEventListener("url", ({ url }) => {
      if (matterNavigationRef.isReady()) follow(url);
      else pendingLinks.push({ url, follow: () => follow(url) });
    });
    return () => links.remove();
  },
  getStateFromPath: (path) => {
    const state = matterStateFromPath(path);
    // A link can push a page over an otherwise empty Home, invisible to the restore hook.
    if (state) settleLastChatRestore();
    return state;
  },
};

/** Runs links that arrived before the container was ready. */
export function flushMatterLinks(): void {
  const links = pendingLinks;
  pendingLinks = [];
  for (const link of links) link.follow();
}

/** Opens an in-app path (a notification tap, a quick action) in the new app. */
export function linkToMatterPath(href: string): void {
  settleLastChatRestore();
  if (!matterNavigationRef.isReady()) {
    pendingLinks.push({
      url: `t3code://${href.replace(/^\//, "")}`,
      follow: () => linkToMatterPath(href),
    });
    return;
  }
  followLink(href, () => {
    const state = matterStateFromPath(href.replace(/^\//, ""));
    if (!state) return;
    const action = getActionFromState(state, config);
    matterNavigationRef.dispatch(action ?? CommonActions.reset(state));
  });
}

/**
 * The pathname notifications compare against, to stay quiet for the chat on screen: a pushed chat,
 * or the one open in Home's place (under the drawer, or beside the sidebar at regular width).
 */
export function matterPathnameFromState(state: NavigationState | undefined): string {
  const chat = focusedChat(state);
  return chat ? `/threads/${chat.environmentId}/${chat.threadId}` : "/";
}

/** The focused route at each level and the chat it shows: what the window shows. */
export function matterPageFromState(state: NavigationState | undefined): string {
  const names: string[] = [];
  let level = state;
  while (level) {
    const route = level.routes[level.index];
    if (!route) break;
    names.push(route.name);
    level = route.state as NavigationState | undefined;
  }
  return `${names.join("/")} ${matterPathnameFromState(state)}`;
}

function focusedChat(state: NavigationState | undefined): ChatParams | null {
  const route = state?.routes[state.index];
  if (!route) return null;
  const params = route.params as ({ selected?: ChatParams } & Partial<ChatParams>) | undefined;
  if (route.name === "Chat") {
    return params?.environmentId && params.threadId
      ? { environmentId: params.environmentId, threadId: params.threadId }
      : null;
  }
  if (route.name === "HomeTab") return params?.selected ?? null;
  return focusedChat(route.state as NavigationState | undefined);
}
