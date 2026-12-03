import { useAtomValue } from "@effect/atom-react";
import { MATTER_MARK_READ_MENU_ID } from "@t3tools/client-runtime/matter/thread-menu";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { canSnooze } from "@t3tools/client-runtime/state/thread-settled";
import type { MenuAction } from "@react-native-menu/menu";
import type { SFSymbol } from "expo-symbols";
import { useGT, useMessages } from "gt-react-native";
import { useState } from "react";
import { useColorScheme } from "react-native";

import * as Dialog from "../../../../components/ui/Dialog";
import { copyTextWithHaptic } from "../../../../lib/copyTextWithHaptic";
import { threadListEnvironmentsAtom } from "../../../../state/presentation";
import { DEFAULT_THREAD_ROW_PERMISSIONS } from "../../../../state/thread-row-permissions";
import { threadRowPermissionsAtom } from "../../../../state/thread-row-permissions-atom";
import { threadEnvironment } from "../../../../state/threads";
import { useAtomCommand } from "../../../../state/use-atom-command";
import { threadCanArchive } from "../../../home/threadArchive";
import { useThreadListActions } from "../../../home/useThreadListActions";
import {
  resolveThreadListV2SnoozeMenuSelection,
  resolveThreadListV2SnoozePresets,
} from "../../../threads/threadListV2";
import { markMatterThreadRead } from "../../timeline/matterMarkRead";
import type { MatterColorName } from "../ui/tokens";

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

// UIKit draws a menu's symbols only when tinted, and the tint must be a plain colour.
function menuTint(dark: boolean, destructive = false) {
  if (destructive) return dark ? "#FF453A" : "#FF3B30";
  return dark ? "#FFFFFF" : "#000000";
}

/**
 * What a chat row offers and runs: the classic list's thread actions (archive, snooze, pin, read
 * state, rename, hide, delete), gated by what each machine supports and allows this device.
 * Copy uses upstream's words: the rebrand reads "Settle" as Archive and "Archive" as Hide.
 */
export function useChatRowActions() {
  const gt = useGT();
  const m = useMessages();
  const dark = useColorScheme() === "dark";
  const actions = useThreadListActions();
  const environments = useAtomValue(threadListEnvironmentsAtom);
  const permissions = useAtomValue(threadRowPermissionsAtom);
  const visitThread = useAtomCommand(threadEnvironment.visit, { reportFailure: false });
  const markUnread = useAtomCommand(threadEnvironment.markUnread, { reportFailure: false });
  const [customSnooze, setCustomSnooze] = useState<EnvironmentThreadShell | null>(null);

  const snoozePresets = (thread: EnvironmentThreadShell) =>
    resolveThreadListV2SnoozePresets(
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
      { id: "snooze:custom", title: gt("Custom…", { $context: "custom snooze time" }) },
    ];
    const permitted = (id: string) =>
      allowed.canOperateThread || (allowed.triageOnly && TRIAGE_IDS.has(id));

    const read: ChatSwipeAction | null = unread
      ? { id: MATTER_MARK_READ_MENU_ID, label: gt("Read"), symbol: "envelope.open", color: "blue" }
      : canMarkUnread
        ? { id: "mark-unread", label: gt("Unread"), symbol: "envelope.badge", color: "blue" }
        : null;
    const pin: ChatSwipeAction | null = !pins
      ? null
      : pinned
        ? {
            id: "unpin",
            label: gt("Unpin", { $context: "verb, thread action" }),
            symbol: "pin.slash",
            color: "orange",
          }
        : {
            id: "pin",
            label: gt("Pin", { $context: "verb, thread action" }),
            symbol: "pin",
            color: "orange",
          };
    const archive: ChatSwipeAction = !settles
      ? {
          id: "archive",
          label: gt("Archive", { $context: "verb, thread action" }),
          symbol: "eye.slash",
          color: "gray",
        }
      : settled
        ? {
            id: "unsettle",
            label: gt("Unsettle", { $context: "verb, thread action" }),
            symbol: "tray.and.arrow.up",
            color: "indigo",
          }
        : {
            id: "settle",
            label: gt("Settle", { $context: "verb, thread action" }),
            symbol: "archivebox",
            color: "indigo",
          };
    const snooze: ChatSwipeAction | null = snoozed
      ? {
          id: "unsnooze",
          label: gt("Wake", { $context: "verb, end a thread's snooze" }),
          symbol: "sun.max",
          color: "orange",
        }
      : snoozable
        ? {
            id: "snooze",
            label: gt("Snooze", { $context: "verb, thread action" }),
            symbol: "moon.zzz",
            // Beside a grey Hide it takes Archive's colour, so the two tiles stay apart.
            color: settles ? "gray" : "indigo",
            menu: snoozeMenu,
          }
        : null;

    const only = (list: ReadonlyArray<ChatSwipeAction | null>) =>
      list.filter((action): action is ChatSwipeAction => action !== null && permitted(action.id));
    const menuTitle = (action: ChatSwipeAction) =>
      action.id === MATTER_MARK_READ_MENU_ID
        ? gt("Mark as Read")
        : action.id === "mark-unread"
          ? gt("Mark as Unread")
          : action.label;
    const item = (action: ChatSwipeAction): MenuAction => ({
      id: action.id,
      title: menuTitle(action),
      image: action.symbol,
      imageColor: menuTint(dark),
      ...(action.menu ? { subactions: [...action.menu] } : {}),
    });
    const triage = only([pin, read, snooze, settles ? archive : null]).map(item);
    const manage: MenuAction[] = allowed.canOperateThread
      ? [
          {
            id: "rename",
            title: gt("Rename", { $context: "verb, thread action" }),
            image: "pencil",
            imageColor: menuTint(dark),
          },
          {
            id: "copy-thread-id",
            title: gt("Copy Thread ID"),
            image: "doc.on.doc",
            imageColor: menuTint(dark),
          },
        ]
      : [];
    const remove: MenuAction[] = allowed.canOperateThread
      ? [
          {
            id: "archive",
            title: gt("Archive", { $context: "verb, thread action" }),
            image: "eye.slash",
            imageColor: menuTint(dark),
          },
          {
            id: "delete",
            title: gt("Delete", { $context: "verb, thread action" }),
            image: "trash",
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
    return { leading: only([read, pin]), trailing: only([archive, snooze]), menu };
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
          title: gt("Archive this chat?"),
          message: gt("It leaves every list. This can't be undone here."),
          confirmText: gt("Archive", { $context: "verb, thread action" }),
          destructive: true,
          onConfirm: () => void actions.archiveThread(thread),
        });
      case "delete":
        return actions.confirmDeleteThread(thread);
      case "rename":
        return actions.renameThread(thread);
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
    const selection = resolveThreadListV2SnoozeMenuSelection({
      event: id,
      displayedPresets: snoozePresets(thread),
      now: new Date(),
      presets: environments.snoozePresetsByEnvironmentId.get(thread.environmentId),
    });
    if (selection._tag === "selected") {
      void actions.snoozeThread(thread, selection.preset.snoozedUntil);
    } else if (selection._tag === "expired") {
      Dialog.alert(
        gt("Could not snooze thread"),
        gt("That snooze time has passed. Choose another time."),
      );
    }
  };

  return {
    actionsFor,
    run,
    /** The chat whose Custom… snooze sheet is open. */
    customSnooze,
    closeCustomSnooze: () => setCustomSnooze(null),
    snooze: (thread: EnvironmentThreadShell, until: string) =>
      void actions.snoozeThread(thread, until),
  };
}
