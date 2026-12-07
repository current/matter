import { openWaitingComputer } from "../app/bots/openWaitingComputer";
import { useAtomValue } from "@effect/atom-react";
import type { ScopedThreadRef } from "@t3tools/contracts";
import { Atom } from "effect/reactivity";
import { msg } from "gt-react-native";
import { useCallback, useMemo } from "react";

import { useBotSignInCount } from "../app/api/matterBots";
import { m } from "../../../i18n/messages";
import { appAtomRegistry } from "../../../state/atom-registry";
import { steadyNavigationThreadShellsAtom } from "../../../state/threads";
import type { GitActionProgress } from "../../../state/use-vcs-action-state";
import { useHardwareKeyboardCommand } from "../../keyboard/hardwareKeyboardCommands";
import { useSelectWorkspaceDetail } from "../../layout/workspace/useSelectWorkspaceDetail";
import type { WorkspaceDetail } from "../../layout/workspace/workspace-detail-selection";
import {
  matterActiveThreadKey,
  matterAttentionKeys,
  matterNeedsYouChats,
  matterNextAttention,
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
  const keys = matterAttentionKeys(get(steadyNavigationThreadShellsAtom), new Date().toISOString());
  if (!sameKeys(keys, lastKeys)) lastKeys = keys;
  return lastKeys;
});
const noAttentionKeysAtom = Atom.make(NO_KEYS);
const sameChats = (a: ReadonlyArray<MatterNeedsYouChat>, b: ReadonlyArray<MatterNeedsYouChat>) =>
  a.length === b.length &&
  a.every((chat, index) => {
    const other = b[index];
    return other?.key === chat.key && other.title === chat.title && other.failed === chat.failed;
  });

let lastChats: ReadonlyArray<MatterNeedsYouChat> = [];
/** Keeps its identity while the waiting chats are unchanged, like the queue's keys. */
const matterNeedsYouChatsAtom = Atom.make((get) => {
  const chats = matterNeedsYouChats(
    get(steadyNavigationThreadShellsAtom),
    new Date().toISOString(),
  );
  if (!sameChats(chats, lastChats)) lastChats = chats;
  return lastChats;
});
/** A number, so the badges re-render only when the count changes, not on every streamed token. */
const matterNeedsYouCountAtom = Atom.make((get) => get(matterNeedsYouChatsAtom).length);

/** How many chats wait on the user, for the menu button's, the Chats item's and the sidebar's badge. */
export function useMatterNeedsYouCount(): number {
  return useAtomValue(matterNeedsYouCountAtom) + useBotSignInCount();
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

/** How many chats besides the open one wait in the attention queue; none for a draft. */
export function useMatterAttentionWaiting(activeRef: ScopedThreadRef | null): number {
  const keys = useAtomValue(activeRef === null ? noAttentionKeysAtom : matterAttentionKeysAtom);
  const activeKey = matterActiveThreadKey(activeRef);
  const computers = useBotSignInCount();
  return (
    computers + useMemo(() => keys.filter((key) => key !== activeKey).length, [keys, activeKey])
  );
}

/** The queue read at the moment of the jump, so the jump never acts on a stale count. */
export function readMatterNextAttention(activeRef: ScopedThreadRef | null) {
  return matterNextAttention(
    appAtomRegistry.get(steadyNavigationThreadShellsAtom),
    matterActiveThreadKey(activeRef),
    new Date().toISOString(),
  );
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
    if (openWaitingComputer()) return;
    const { next, empty } = readMatterNextAttention(activeRef);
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
