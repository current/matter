import { DEFAULT_THREAD_SWIPES } from "@t3tools/client-runtime/state/thread-list";
import { threadCanChangeProject } from "@t3tools/client-runtime/state/peerLinks";
import { threadChipCopyTarget } from "@t3tools/client-runtime/thread-reference";
import { copyThreadReference } from "../../../../lib/copyThreadReference";
import { useDevicePreferences } from "../settings/appearance/useDevicePreferences";
import { useAtomValue } from "@effect/atom-react";
import { useNavigation } from "@react-navigation/native";
import {
  MATTER_MARK_READ_MENU_ID,
  MATTER_MORE_MENU_ID,
} from "@t3tools/client-runtime/matter/thread-menu";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { canSnooze } from "@t3tools/client-runtime/state/thread-settled";
import type { EnvironmentId } from "@t3tools/contracts";
import type { MenuAction } from "@react-native-menu/menu";
import { Atom } from "effect/reactivity";
import type { SFSymbol } from "expo-symbols";
import { useGT, useMessages } from "gt-react-native";
import { useState } from "react";
import { useColorScheme } from "react-native";

import * as Dialog from "../../../../components/ui/Dialog";
import { copyTextWithHaptic } from "../../../../lib/copyTextWithHaptic";
import { threadListEnvironmentsAtom } from "../../../../state/presentation";
import { projectEnvironment } from "../../../../state/projects";
import { environmentServerConfigsAtom } from "../../../../state/server";
import { DEFAULT_THREAD_ROW_PERMISSIONS } from "../../../../state/thread-row-permissions";
import { threadRowPermissionsAtom } from "../../../../state/thread-row-permissions-atom";
import { threadEnvironment } from "../../../../state/threads";
import { useAtomCommand } from "../../../../state/use-atom-command";
import { threadCanArchive } from "../../../home/threadArchive";
import { useThreadListActions } from "../../../home/useThreadListActions";
import {
  resolveThreadListSnoozeMenuSelection,
  resolveThreadListSnoozePresets,
} from "@t3tools/client-runtime/state/thread-list";
import { markMatterThreadRead } from "../../timeline/matterMarkRead";
import { matterSymbol } from "../ui/matterGlyphs";
import { menuTint, type MatterColorName } from "../ui/tokens";

/** One tile behind a swiped row, as Mail draws them. */
export interface ChatSwipeAction {
  readonly id: string;
  readonly label: string;
  readonly symbol: SFSymbol;
  readonly color: MatterColorName;
  /** Opens this menu instead of acting (Snooze's times). */
  readonly menu?: ReadonlyArray<MenuAction>;
}

export interface ChatRowActionSet {
  /** Swipe right: read state, then pin. */
  readonly fullSwipe: boolean;
  readonly leading: ReadonlyArray<ChatSwipeAction>;
  /** Swipe left: archive (outermost), then snooze or wake. */
  readonly trailing: ReadonlyArray<ChatSwipeAction>;
  /** The long-press menu. */
  readonly menu: ReadonlyArray<MenuAction>;
}

/** A chat's state as its row shows it, so the actions agree with the row. */
export interface ChatRowState {
  readonly settled: boolean;
  readonly snoozed: boolean;
  readonly unread: boolean;
}

const TRIAGE_IDS = new Set(["settle", "unsettle", "snooze", "unsnooze", "pin", "unpin"]);

const workspaceMoveEnvironmentIdsAtom = Atom.make((get) => {
  const configs = get(environmentServerConfigsAtom);
  const allowed = new Set<EnvironmentId>();
  for (const [environmentId, config] of configs) {
    if (
      config.environment.capabilities.threadWorkspaceMoves === true &&
      get(projectEnvironment.moveThreadWorkspace.permissionAtom(environmentId))
    ) {
      allowed.add(environmentId);
    }
  }
  return allowed;
}).pipe(Atom.withLabel("matter:chat-row-workspace-move-environments"));

/**
 * What a chat row offers and runs: the classic list's thread actions (archive, snooze, pin, read
 * state, rename, hide, delete), gated by what each machine supports and allows this device.
 * Copy uses upstream's words: the rebrand reads "Settle" as Archive and "Archive" as Hide.
 */
export function useChatRowActions() {
  const gt = useGT();
  const m = useMessages();
  const dark = useColorScheme() === "dark";
  const navigation = useNavigation();
  const actions = useThreadListActions();
  const swipes = useDevicePreferences().preferences?.threadSwipes ?? DEFAULT_THREAD_SWIPES;
  const environments = useAtomValue(threadListEnvironmentsAtom);
  const permissions = useAtomValue(threadRowPermissionsAtom);
  const workspaceMoveEnvironments = useAtomValue(workspaceMoveEnvironmentIdsAtom);
  const visitThread = useAtomCommand(threadEnvironment.visit, { reportFailure: false });
  const markUnread = useAtomCommand(threadEnvironment.markUnread, { reportFailure: false });
  const [customSnooze, setCustomSnooze] = useState<EnvironmentThreadShell | null>(null);

  const snoozePresets = (thread: EnvironmentThreadShell) =>
    resolveThreadListSnoozePresets(
      {
        secondary: "snooze",
        now: new Date().toISOString(),
        presets: environments.snoozePresetsByEnvironmentId.get(thread.environmentId),
      },
      m,
    );

  const actionsFor = (thread: EnvironmentThreadShell, state: ChatRowState): ChatRowActionSet => {
    const env = thread.environmentId;
    const allowed = permissions.get(env) ?? DEFAULT_THREAD_ROW_PERMISSIONS;
    const settles = environments.settlementEnvironmentIds.has(env);
    const { snoozed, settled, unread } = state;
    const snoozable =
      !snoozed &&
      !settled &&
      environments.snoozeEnvironmentIds.has(env) &&
      canSnooze(thread, { now: new Date().toISOString() });
    const pins = environments.pinningEnvironmentIds.has(env);
    const pinned = thread.pinnedAt != null;
    const canMarkUnread =
      !unread && thread.latestRun?.completedAt != null && threadCanArchive(thread.runtime);
    const snoozeMenu: MenuAction[] = [
      ...snoozePresets(thread).map((preset) => ({
        id: `snooze:${preset.id}`,
        title: preset.label,
        subtitle: preset.whenLabel,
      })),
      { id: "snooze:custom", title: gt({ context: "custom snooze time" })`Custom…` },
    ];
    const permitted = (id: string) =>
      allowed.canOperateThread || (allowed.triageOnly && TRIAGE_IDS.has(id));

    const read: ChatSwipeAction | null = unread
      ? { id: MATTER_MARK_READ_MENU_ID, label: gt`Read`, symbol: "envelope.open", color: "blue" }
      : canMarkUnread
        ? { id: "mark-unread", label: gt`Unread`, symbol: "envelope.badge", color: "blue" }
        : null;
    const pin: ChatSwipeAction | null = !pins
      ? null
      : pinned
        ? {
            id: "unpin",
            label: gt({ context: "verb, thread action" })`Unpin`,
            symbol: matterSymbol("unpin"),
            color: "orange",
          }
        : {
            id: "pin",
            label: gt({ context: "verb, thread action" })`Pin`,
            symbol: matterSymbol("pin"),
            color: "orange",
          };
    const archive: ChatSwipeAction = !settles
      ? {
          id: "archive",
          label: gt({ context: "verb, thread action" })`Archive`,
          symbol: matterSymbol("hide"),
          color: "gray",
        }
      : settled
        ? {
            id: "unsettle",
            label: gt({ context: "verb, thread action" })`Unsettle`,
            symbol: matterSymbol("unarchive"),
            color: "indigo",
          }
        : {
            id: "settle",
            label: gt({ context: "verb, thread action" })`Settle`,
            symbol: matterSymbol("archive"),
            color: "indigo",
          };
    const snooze: ChatSwipeAction | null = snoozed
      ? {
          id: "unsnooze",
          label: gt({ context: "verb, end a thread's snooze" })`Wake`,
          symbol: "sun.max",
          color: "orange",
        }
      : snoozable
        ? {
            id: "snooze",
            label: gt({ context: "verb, thread action" })`Snooze`,
            symbol: matterSymbol("snooze"),
            // Beside a grey Hide it takes Archive's colour, so the two tiles stay apart.
            color: settles ? "gray" : "indigo",
            menu: snoozeMenu,
          }
        : null;

    const only = (list: ReadonlyArray<ChatSwipeAction | null>) =>
      list.filter((action): action is ChatSwipeAction => action !== null && permitted(action.id));
    const menuTitle = (action: ChatSwipeAction) =>
      action.id === MATTER_MARK_READ_MENU_ID
        ? gt`Mark as Read`
        : action.id === "mark-unread"
          ? gt`Mark as Unread`
          : action.label;
    const item = (action: ChatSwipeAction): MenuAction => ({
      id: action.id,
      title: menuTitle(action),
      image: action.symbol,
      imageColor: menuTint(dark),
      ...(action.id === "settle" ? { subtitle: gt`Done, keep in list` } : {}),
      ...(action.menu ? { subactions: [...action.menu] } : {}),
    });
    const triage = only([pin, snooze, settles ? archive : null, read]).map(item);
    const canMoveWorkspace =
      workspaceMoveEnvironments.has(env) &&
      threadCanChangeProject(thread) &&
      thread.archivedAt === null;
    const manage: MenuAction[] = [
      ...(allowed.canOperateThread
        ? [
            {
              id: "rename",
              title: gt({ context: "verb, thread action" })`Rename`,
              image: matterSymbol("rename"),
              imageColor: menuTint(dark),
            },
          ]
        : []),
      ...(canMoveWorkspace
        ? [
            {
              id: "move-workspace",
              title: gt`Move to project…`,
              image: matterSymbol("project"),
              imageColor: menuTint(dark),
              attributes: threadCanArchive(thread.runtime) ? undefined : { disabled: true },
            },
          ]
        : []),
      ...(allowed.canOperateThread
        ? [
            {
              id: "copy-thread",
              title: gt`Copy Link`,
              image: matterSymbol("link"),
              imageColor: menuTint(dark),
            },
            {
              id: "copy-thread-id",
              title: gt`Copy Thread ID`,
              image: matterSymbol("copy"),
              imageColor: menuTint(dark),
            },
          ]
        : []),
    ];
    const remove: MenuAction[] = allowed.canOperateThread
      ? [
          {
            id: MATTER_MORE_MENU_ID,
            title: gt({ context: "submenu of rarer thread actions" })`More`,
            image: matterSymbol("more"),
            imageColor: menuTint(dark),
            subactions: [
              {
                id: "archive",
                title: gt({ context: "verb, thread action" })`Archive`,
                subtitle: gt`Out of the list, kept in Hidden Chats`,
                image: matterSymbol("hide"),
                imageColor: menuTint(dark),
              },
            ],
          },
          {
            id: "delete",
            title: gt({ context: "verb, thread action" })`Delete`,
            image: matterSymbol("delete"),
            imageColor: menuTint(dark, true),
            attributes: { destructive: true },
          },
        ]
      : [];
    const menu = [triage, manage, remove]
      .filter((group) => group.length > 0)
      .map((group, index): MenuAction => ({
        id: `group:${index}`,
        title: "",
        displayInline: true,
        subactions: group,
      }));
    const options = {
      settle: archive,
      snooze,
      pin,
      "mark-unread": read,
      "copy-thread": {
        id: "copy-thread",
        label: gt`Copy thread`,
        symbol: "text.bubble",
        color: "blue",
      },
    } satisfies Record<string, ChatSwipeAction | null>;
    const primary = options[swipes.full];
    const trailing = only([primary, options[swipes.secondary]]);
    return {
      leading: only([read, pin]).filter((action) => !trailing.includes(action)),
      trailing,
      menu,
      fullSwipe: primary !== null && trailing[0] === primary,
    };
  };

  const run = (thread: EnvironmentThreadShell, id: string) => {
    switch (id) {
      case "settle":
        return void actions.settleThread(thread);
      case "unsettle":
        return void actions.unsettleThread(thread);
      case "unsnooze":
        return void actions.unsnoozeThread(thread);
      case "pin":
        return void actions.pinThread(thread);
      case "unpin":
        return void actions.unpinThread(thread);
      case "archive":
        // Hide has no undo notice, so one stray tap mustn't take a chat away.
        return Dialog.confirm({
          title: gt`Archive this chat?`,
          message: gt`It won’t appear in any list. Find it in Settled, under Archived Chats.`,
          confirmText: gt({ context: "verb, thread action" })`Archive`,
          destructive: true,
          onConfirm: () => void actions.archiveThread(thread),
        });
      case "delete":
        return actions.confirmDeleteThread(thread);
      case "rename":
        return actions.renameThread(thread);
      case "move-workspace":
        return navigation.navigate("ThreadWorkspace", {
          environmentId: thread.environmentId,
          threadId: thread.id,
          mode: "project",
        });
      case "copy-thread": {
        const target = threadChipCopyTarget(
          { environmentId: thread.environmentId, threadId: thread.id },
          thread.title,
          undefined,
          m,
        );
        return void copyThreadReference(target).then((copied) => {
          if (!copied) Dialog.alert(target.failureTitle, gt`Try copying this thread again.`);
        });
      }
      case "snooze":
        return setCustomSnooze(thread);
      case "copy-thread-id":
        return copyTextWithHaptic(thread.id, { target: "thread-id" });
      case MATTER_MARK_READ_MENU_ID:
        return markMatterThreadRead(visitThread, thread);
      case "mark-unread":
        return void markUnread({
          environmentId: thread.environmentId,
          input: { threadId: thread.id },
        });
      case "snooze:custom":
        return setCustomSnooze(thread);
    }
    if (!id.startsWith("snooze:")) return;
    const selection = resolveThreadListSnoozeMenuSelection({
      event: id,
      displayedPresets: snoozePresets(thread),
      now: new Date(),
      presets: environments.snoozePresetsByEnvironmentId.get(thread.environmentId),
      resolve: m,
    });
    if (selection._tag === "selected") {
      void actions.snoozeThread(thread, selection.preset.snoozedUntil);
    } else if (selection._tag === "expired") {
      Dialog.alert(
        gt`Could not snooze thread`,
        gt`That snooze time has passed. Choose another time.`,
      );
    }
  };

  return {
    actionsFor,
    actions,
    environments,
    permissions,
    run,
    /** The chat whose Custom… snooze sheet is open. */
    customSnooze,
    closeCustomSnooze: () => setCustomSnooze(null),
    snooze: (thread: EnvironmentThreadShell, until: string) =>
      void actions.snoozeThread(thread, until),
  };
}
