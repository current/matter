import { useAtomValue } from "@effect/atom-react";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import * as Atom from "effect/reactivity/Atom";
import { msg } from "gt-react-native";
import { useCallback, useMemo } from "react";

import { StackActions } from "@react-navigation/native";
import { nextAttentionKey } from "@t3tools/client-runtime/matter/timeline-feed";
import { parseScopedThreadKey } from "@t3tools/client-runtime/environment";
import { matterNavigationRef } from "../app/navigation/matterLinking";
import { listedThreadShellsAtom } from "../app/chats/refusedChats";
import { matterBotInboxAtom } from "../app/api/matterBotInbox";
import { waitingBotComputers } from "../app/api/matterBots";
import { machinesAwayAtom } from "../app/machines/machinesAwayAtom";
import { matterOrchestratorSummariesAtom } from "../app/orchestrate/orchestratorStore";
import { mSource as m } from "gt-react-native";
import { appAtomRegistry } from "../../../state/atom-registry";
import type { GitActionProgress } from "../../../state/use-vcs-action-state";
import { useHardwareKeyboardCommand } from "../../keyboard/hardwareKeyboardCommands";
import { useSelectWorkspaceDetail } from "../../layout/workspace/useSelectWorkspaceDetail";
import type { WorkspaceDetail } from "../../layout/workspace/workspace-detail-selection";
import {
  matterActiveThreadKey,
  matterAttentionKeys,
  matterNeedsYouChats,
  type MatterNeedsYouChat,
} from "./matterAttention";

const NOTHING_NEEDS_YOU = msg("Nothing needs you");
const NOTHING_ELSE_NEEDS_YOU = msg("Nothing else needs you");
const NO_KEYS: ReadonlyArray<string> = [];

const sameKeys = (a: ReadonlyArray<string>, b: ReadonlyArray<string>) =>
  a.length === b.length && a.every((key, index) => key === b[index]);

let lastKeys = NO_KEYS;
/**
 * The queue's keys, built once per shell change for every header; it keeps its identity while the
 * queue is unchanged, so a streaming thread doesn't re-render the headers.
 */
const matterAttentionKeysAtom = Atom.make((get) => {
  const keys = matterAttentionKeys(
    get(listedThreadShellsAtom),
    new Date().toISOString(),
    get(matterOrchestratorSummariesAtom),
    get(matterBotInboxAtom),
    get(machinesAwayAtom),
  );
  if (!sameKeys(keys, lastKeys)) lastKeys = keys;
  return lastKeys;
});
const noAttentionKeysAtom = Atom.make(NO_KEYS);
const sameChats = (a: ReadonlyArray<MatterNeedsYouChat>, b: ReadonlyArray<MatterNeedsYouChat>) =>
  a.length === b.length &&
  a.every((chat, index) => {
    const other = b[index];
    return (
      other?.key === chat.key &&
      other.title === chat.title &&
      other.failed === chat.failed &&
      other.blocked === chat.blocked
    );
  });

let lastChats: ReadonlyArray<MatterNeedsYouChat> = [];
/** Keeps its identity while the waiting chats are unchanged, like the queue's keys. */
const matterNeedsYouChatsAtom = Atom.make((get) => {
  const chats = matterNeedsYouChats(
    get(listedThreadShellsAtom),
    new Date().toISOString(),
    get(matterOrchestratorSummariesAtom),
    get(matterBotInboxAtom),
    get(machinesAwayAtom),
  );
  if (!sameChats(chats, lastChats)) lastChats = chats;
  return lastChats;
});
const botSignInCountAtom = Atom.make((get) => {
  const away = get(machinesAwayAtom);
  return get(matterBotInboxAtom).items.filter(
    (item) => item.kind === "signin" && item.snoozedUntil === null && !away.has(item.environmentId),
  ).length;
});
/** A number, so the badges re-render only when the count changes, not on every streamed token. */
const matterNeedsYouCountAtom = Atom.make(
  (get) => get(matterNeedsYouChatsAtom).length + get(botSignInCountAtom),
);

/** How many things wait on the user, for the menu button's, the Chats item's and the sidebar's badge. */
export function useMatterNeedsYouCount(): number {
  return useAtomValue(matterNeedsYouCountAtom);
}

/** The chats that wait on the user, in the order Needs You opens them. */
export function useMatterNeedsYouChats(): ReadonlyArray<MatterNeedsYouChat> {
  return useAtomValue(matterNeedsYouChatsAtom);
}

export function matterThreadDetail(ref: ScopedThreadRef): WorkspaceDetail {
  return {
    name: "Thread",
    params: { environmentId: String(ref.environmentId), threadId: String(ref.threadId) },
  };
}

/**
 * What the menus' jump row offers from the open chat: the badge's own count while another chat
 * needs the user, else "unread" while the queue goes on to finished chats nobody has opened.
 * Null when nothing else is queued, and for a draft.
 */
export function useMatterAttentionRow(
  activeRef: ScopedThreadRef | null,
): { readonly needsYou: number } | "unread" | null {
  const keys = useAtomValue(activeRef === null ? noAttentionKeysAtom : matterAttentionKeysAtom);
  const chats = useMatterNeedsYouChats();
  const needsYou = useMatterNeedsYouCount();
  const activeKey = matterActiveThreadKey(activeRef);
  const computers = useAtomValue(botSignInCountAtom);
  return useMemo(() => {
    if (activeKey === null) return null;
    if (computers > 0 || chats.some((chat) => chat.key !== activeKey)) return { needsYou };
    return keys.some((key) => key !== activeKey) ? "unread" : null;
  }, [activeKey, chats, computers, keys, needsYou]);
}

/** The queue read at the moment of the jump, so the jump never acts on a stale count. */
export function jumpToMatterAttention(activeRef: ScopedThreadRef | null) {
  const ready = matterNavigationRef.isReady();
  const route = ready ? matterNavigationRef.getCurrentRoute() : null;
  const computerOpen = route?.name === "BotComputer";
  const away = appAtomRegistry.get(machinesAwayAtom);
  const computers = new Map(
    (ready ? waitingBotComputers() : [])
      .filter(({ environmentId }) => !away.has(environmentId))
      .map(
        ({ environmentId, bot }) =>
          [JSON.stringify([environmentId, bot.id]), { environmentId, botId: bot.id }] as const,
      ),
  );
  const params = route?.params;
  const active =
    computerOpen && params && "botId" in params && "environmentId" in params
      ? JSON.stringify([params.environmentId, params.botId])
      : matterActiveThreadKey(activeRef);
  const queue = [...computers.keys(), ...appAtomRegistry.get(matterAttentionKeysAtom)];
  const key = nextAttentionKey(queue, active);
  const computer = key && key !== active ? computers.get(key) : null;
  if (computer) {
    if (computerOpen) matterNavigationRef.dispatch(StackActions.replace("BotComputer", computer));
    else matterNavigationRef.navigate("BotComputer", computer);
    return { computer: true, next: null, empty: false };
  }
  const next = key && key !== active ? parseScopedThreadKey(key) : null;
  if (next && computerOpen && matterNavigationRef.canGoBack()) matterNavigationRef.goBack();
  return { computer: false, next, empty: queue.length === 0 };
}

/**
 * ⌘⇧U and the command palette's entry, rendered inside the workspace layout so the jump settles
 * its panes as selecting a row does; a toast says when nothing waits.
 */
export function MatterNextAttentionCommand(props: {
  readonly activeRef: ScopedThreadRef | null;
  readonly showFeedback: (feedback: GitActionProgress) => void;
}) {
  const selectDetail = useSelectWorkspaceDetail();
  const { activeRef, showFeedback } = props;
  const handle = useCallback(() => {
    const { next, empty, computer } = jumpToMatterAttention(activeRef);
    if (computer) return;
    if (next === null) {
      showFeedback({
        phase: "success",
        label: m(empty ? NOTHING_NEEDS_YOU : NOTHING_ELSE_NEEDS_YOU),
        description: null,
      });
      return;
    }
    selectDetail(matterThreadDetail(next));
  }, [activeRef, selectDetail, showFeedback]);
  useHardwareKeyboardCommand("nextAttention", handle);
  return null;
}
