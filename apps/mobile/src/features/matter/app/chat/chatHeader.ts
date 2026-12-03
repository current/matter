import type {
  NativeStackHeaderItem,
  NativeStackHeaderItemMenu,
  NativeStackNavigationOptions,
} from "@react-navigation/native-stack";
import { StackActions, useNavigation } from "@react-navigation/native";
import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { Option } from "effect";
import { useGT, plural, part, n } from "gt-react-native";
import { createElement, use, useLayoutEffect } from "react";
import { View } from "react-native";

import type { AppBarMenu, AppBarMenuItem } from "../../../../components/ui/AppBar.types";
import { tryOpenWebLink } from "../../../../lib/openExternalUrl";
import { useOpenPullRequest } from "../../../../native/useOpenPullRequest";
import { useProject, useQuietThreadShell } from "../../../../state/entities";
import { useEnvironmentQuery } from "../../../../state/query";
import { useEnvironmentThread } from "../../../../state/threads";
import { useSelectedThreadGitActions } from "../../../../state/use-selected-thread-git-actions";
import { useSelectedThreadGitState } from "../../../../state/use-selected-thread-git-state";
import { useSelectedThreadWorktree } from "../../../../state/use-selected-thread-worktree";
import { vcsEnvironment } from "../../../../state/vcs";
import { withNativeGlassHeaderItem } from "../../../layout/native-glass-header-items";
import { PullRequestGlyph } from "../../../pull-requests/pullRequestGlyphs";
import { useThreadQueuedCount } from "../../../threads/ThreadQueueControl";
import {
  useThreadGitMenuDefinition,
  type ThreadGitMenuProps,
} from "../../../threads/ThreadGitControls";
import {
  readMatterNextAttention,
  useMatterAttentionWaiting,
} from "../../attention/useNextAttention";
import { useMatterRibbonGitMenu } from "../../ribbon/useMatterRibbonGitMenu";
import {
  useMatterNavigation,
  useMatterRootNavigation,
  type ChatParams,
} from "../navigation/matterRoutes";
import { pageOptions } from "../navigation/matterScreenOptions";
import { MatterSpace } from "../ui/tokens";
import { ShellChromeContext } from "../navigation/shellChrome";
import { useOpenChat } from "../navigation/useOpenChat";
import { CHAT_GROUND } from "./chatColors";

type NativeMenuItems = NativeStackHeaderItemMenu["menu"]["items"];
type NativeIcon = NonNullable<Extract<NativeStackHeaderItem, { type: "button" }>["icon"]>;

const GIT_SYMBOL = "point.topleft.down.curvedto.point.bottomright.up";

function sf(name: string): NativeIcon {
  return { type: "sfSymbol", name: name as never };
}

function nativeMenuItems(items: ReadonlyArray<AppBarMenuItem>): NativeMenuItems {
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

/**
 * The chat's bar: the thread's title over "project · branch", and a glass toolbar with the git
 * menu (diff totals, agents and git actions, as on the phone's classic header), the branch's pull
 * request while it has one, and More. Sheets the root stack doesn't mount are left out. A pushed
 * chat leads with Back; one in Home's place (`page`) with the drawer's menu button, if any.
 */
export function useChatHeader(chat: ChatParams, placement: "pushed" | "page") {
  const gt = useGT();
  const navigation = useMatterNavigation();
  const root = useMatterRootNavigation();
  const openChat = useOpenChat();
  const chrome = use(ShellChromeContext);
  const hasDrawer = (chrome?.drawer ?? null) !== null;
  // The chat's sheets keep their classic route names and params.
  const classic = useNavigation();
  const target = {
    environmentId: EnvironmentId.make(chat.environmentId),
    threadId: ThreadId.make(chat.threadId),
  };
  const shell = useQuietThreadShell(target);
  const project = useProject(
    shell === null ? null : { environmentId: target.environmentId, projectId: shell.projectId },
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
  const waiting = useMatterAttentionWaiting(target);
  const queued = useThreadQueuedCount(target);

  // Subagent and delegated threads have no shell; their loaded thread still carries the title.
  const detail = useEnvironmentThread(target.environmentId, target.threadId).data;
  const title = shell?.title ?? Option.getOrUndefined(detail)?.thread.title ?? "";
  const branch = gitStatus?.refName ?? shell?.branch ?? null;
  const subtitle = [project?.title, branch].filter(Boolean).join(" · ");
  const pr = gitStatus?.pr ?? null;
  // The chat's sheets live on the root stack, whichever stack holds the chat.
  const mountedRoutes: ReadonlyArray<string> = root.getState()?.routeNames ?? [];
  const has = (name: string) => mountedRoutes.includes(name);
  const openPullRequest = (url: string) => {
    if (has("PullRequest")) void openPullRequestRoute(url);
    else void tryOpenWebLink(url, "pull-request");
  };
  const showGit = gitMenu !== null && (gitStatus?.isRepo !== false || gitProps.tracksRepositories);

  const more: AppBarMenuItem[] = [
    ...(waiting > 0
      ? [
          {
            id: "next-attention",
            title: gt`Next That Needs You (${{ count: waiting }})`,
            icon: "bell.badge",
            onPress: () => {
              const { next } = readMatterNextAttention(target);
              if (next === null) return;
              if (placement === "page") openChat(next);
              else navigation.dispatch(StackActions.replace("Chat", next));
            },
          },
        ]
      : []),
    ...(has("MatterThreadRecap")
      ? [
          {
            id: "recap",
            title: gt`Recap Thread`,
            icon: "text.alignleft",
            onPress: () => classic.navigate("MatterThreadRecap", target),
          },
        ]
      : []),
    ...(queued > 0 && has("ThreadQueue")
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
            title: gt`Files`,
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
    ...shareGroup([
      ...(has("ThreadGuestShare")
        ? [
            {
              id: "guest-share",
              title: gt`Share with a Guest`,
              icon: "person.badge.plus",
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

  // UIKit lays right items out from the trailing edge, so More comes first to sit last.
  const items: NativeStackHeaderItem[] = [
    ...(more.length > 0
      ? [
          withNativeGlassHeaderItem({
            type: "menu" as const,
            label: "",
            accessibilityLabel: gt`More`,
            icon: sf("ellipsis"),
            menu: { items: nativeMenuItems(more) },
          }),
        ]
      : []),
    ...(pr !== null && (pr.state === "open" || pr.state === "merged")
      ? [
          withNativeGlassHeaderItem({
            type: "button" as const,
            label: "",
            accessibilityLabel: gt`Pull Request #${{ number: pr.number }}`,
            icon: sf(
              pr.state === "merged" ? PullRequestGlyph.merged : PullRequestGlyph.pullRequest,
            ),
            onPress: () => openPullRequest(pr.url),
          }),
        ]
      : []),
    ...(showGit && gitMenu !== null
      ? [gitHeaderMenu(gitMenu, pr === null ? null : () => openPullRequest(pr.url))]
      : []),
  ];

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the bar is native; its title and UIMenus are set through the navigator's options
  useLayoutEffect(() => {
    const leading =
      placement === "page"
        ? {
            ...pageOptions("", false),
            headerBackVisible: false,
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
                  ]
                : [],
          }
        : {};
    navigation.setOptions({
      ...leading,
      title,
      unstable_headerSubtitle: subtitle.length > 0 ? subtitle : undefined,
      unstable_headerRightItems: () => items,
      // The grey ground under the bar's glass from the push on, not white until the view mounts.
      contentStyle: { backgroundColor: CHAT_GROUND },
    } as NativeStackNavigationOptions);
  }, [navigation, title, subtitle, items, placement, hasDrawer]);
}

/** Share and hand-off sit in their own section, shown only when one of them is mounted. */
function shareGroup(items: ReadonlyArray<AppBarMenuItem>): ReadonlyArray<AppBarMenuItem> {
  return items.length === 0 ? [] : [{ id: "share", inline: true, items }];
}

function gitHeaderMenu(menu: AppBarMenu, openPullRequest: (() => void) | null) {
  const items =
    openPullRequest === null ? menu.items : withPullRequestOpener(menu.items, openPullRequest);
  return withNativeGlassHeaderItem({
    type: "menu" as const,
    label: "",
    accessibilityLabel: menu.title,
    // The PR has its own button here, so the git menu keeps the branch glyph.
    icon: sf(GIT_SYMBOL),
    menu: {
      title: menu.status,
      items: nativeMenuItems(items),
    },
  });
}
