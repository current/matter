import { useAtomValue } from "@effect/atom-react";
import type { MenuAction } from "@react-native-menu/menu";
import {
  scopeProject,
  scopeThreadShell,
  type EnvironmentProject,
  type EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/shell";
import { useGT } from "gt-react-native";
import { useMemo, useState } from "react";
import { useColorScheme } from "react-native";

import { scopedProjectKey, scopedThreadKey } from "../../../../lib/scopedEntities";
import { useStableCallback } from "../../../../lib/useStableCallback";
import { DEFAULT_THREAD_ROW_PERMISSIONS } from "../../../../state/thread-row-permissions";
import { threadRowPermissionsAtom } from "../../../../state/thread-row-permissions-atom";
import { useSavedRemoteConnections } from "../../../../state/use-remote-environment-registry";
import {
  refreshArchivedThreadsForEnvironment,
  useArchivedThreadSnapshots,
} from "../../../archive/useArchivedThreadSnapshots";
import { useArchivedThreadListActions } from "../../../home/useThreadListActions";
import type { ChatRowActionSet } from "../chats/chatRowActions";
import { matterSymbol } from "../ui/matterGlyphs";
import { menuTint } from "../ui/tokens";
import { successHaptic } from "../ui/haptics";
import { hiddenChatEntries } from "./archivedChats";

/**
 * Every saved machine's hidden chats, read from the server when the page shows (hidden chats
 * aren't in the live thread list), as rows the Chats list draws.
 */
export function useHiddenChats() {
  const { savedConnectionsById } = useSavedRemoteConnections();
  const environmentIds = useMemo(
    () => Object.values(savedConnectionsById).map((connection) => connection.environmentId),
    [savedConnectionsById],
  );
  const { snapshots, error, isLoading, refresh } = useArchivedThreadSnapshots(environmentIds);
  // Ages count from the last read, as the list's own times do between minute ticks.
  const [nowMs, setNowMs] = useState(Date.now);
  const { threads, projectByKey } = useMemo(() => {
    const projects = new Map<string, EnvironmentProject>();
    const shells: EnvironmentThreadShell[] = [];
    for (const entry of snapshots) {
      for (const project of entry.snapshot.projects) {
        const scoped = scopeProject(entry.environmentId, project);
        projects.set(scopedProjectKey(scoped.environmentId, scoped.id), scoped);
      }
      for (const thread of entry.snapshot.threads) {
        shells.push(scopeThreadShell(entry.environmentId, thread));
      }
    }
    return { threads: shells, projectByKey: projects };
  }, [snapshots]);
  const entries = useMemo(
    () =>
      hiddenChatEntries({
        threads,
        projectNameByKey: new Map(
          [...projectByKey].map(([key, project]) => [key, project.title] as const),
        ),
        nowMs,
      }),
    [threads, projectByKey, nowMs],
  );
  const shellByKey = useMemo(
    () =>
      new Map(threads.map((thread) => [scopedThreadKey(thread.environmentId, thread.id), thread])),
    [threads],
  );
  // Stable, so a focus effect that refreshes runs once per focus.
  const reload = useStableCallback(() => {
    setNowMs(Date.now());
    refresh();
  });
  // One machine out of reach shouldn't hide what the others answered.
  const failed = error !== null && snapshots.length === 0;
  return { entries, shellByKey, projectByKey, failed, loading: isLoading, refresh: reload };
}

/** A hidden chat offers Unhide and Delete, where its machine lets this device change chats. */
export function useHiddenChatActions() {
  const gt = useGT();
  const dark = useColorScheme() === "dark";
  const permissions = useAtomValue(threadRowPermissionsAtom);
  const { unarchiveThread, confirmDeleteThread } = useArchivedThreadListActions((thread) =>
    refreshArchivedThreadsForEnvironment(thread.environmentId),
  );
  // Upstream's words: the rebrand reads "Archive" as Hide.
  const unhide = gt({ context: "verb, thread action" })`Unarchive`;
  const remove = gt({ context: "verb, thread action" })`Delete`;
  const allows = (thread: EnvironmentThreadShell) =>
    (permissions.get(thread.environmentId) ?? DEFAULT_THREAD_ROW_PERMISSIONS).canOperateThread;
  const actionsFor = (): ChatRowActionSet => {
    const menu: MenuAction[] = [
      { id: "unarchive", title: unhide, image: matterSymbol("unhide"), imageColor: menuTint(dark) },
      {
        id: "delete",
        title: remove,
        image: matterSymbol("delete"),
        imageColor: menuTint(dark, true),
        attributes: { destructive: true },
      },
    ];
    return {
      fullSwipe: false,
      leading: [],
      trailing: [
        { id: "unarchive", label: unhide, symbol: matterSymbol("unhide"), color: "indigo" },
        { id: "delete", label: remove, symbol: matterSymbol("delete"), color: "red" },
      ],
      menu,
    };
  };
  const run = (thread: EnvironmentThreadShell, id: string) => {
    if (id === "unarchive") {
      successHaptic();
      unarchiveThread(thread);
    } else if (id === "delete") {
      confirmDeleteThread(thread);
    }
  };
  /** Rows of a machine that doesn't allow it only open. */
  return { allows, actionsFor, run };
}
