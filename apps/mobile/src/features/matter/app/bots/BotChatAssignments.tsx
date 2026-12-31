import { useAtomValue } from "@effect/atom-react";
import { useIsFocused } from "@react-navigation/native";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { AuthOrchestrationReadScope } from "@t3tools/contracts/auth";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { MatterBotAssignment } from "@t3tools/contracts/matterNativeBots";
import * as Option from "effect/Option";
import * as Atom from "effect/reactivity/Atom";
import { useGT } from "gt-react-native";
import { createContext, use, useEffect, useState, type ReactNode } from "react";
import { View } from "react-native";

import { isAppActive, useAppActive } from "../../../../lib/appState";
import { scopedThreadKey } from "../../../../lib/scopedEntities";
import { appAtomRegistry } from "../../../../state/atom-registry";
import { useQuietThreadShell } from "../../../../state/entities";
import { connectedEnvironmentIdsAtom } from "../../../../state/presentation";
import {
  environmentSession,
  readEnvironmentScope,
  useEnvironmentScope,
  useEnvironmentSessionId,
  usePreparedConnection,
} from "../../../../state/session";
import { useShellRemovedThread } from "../../../../state/shell";
import { environmentThreadDetails } from "../../../../state/threads";
import { requestThreadMessageJump } from "@t3tools/client-runtime/thread-message-jump";
import { matterBotsActions, useMachineBot, type MachineBot } from "../api/matterBots";
import { ScrollWell } from "../chat/cards/ScrollWell";
import { SettledRow } from "../chat/cards/SettledRow";
import type { ChatTurnEntry, ChatUserItem } from "../chat/chatTranscriptRows";
import { preloadChat, useOpenLinkedChat } from "../navigation/useOpenChat";
import { tapHaptic } from "../ui/haptics";
import { MButton } from "../ui/MButton";
import { MText } from "../ui/MText";
import { watchBotAssignments } from "./botAssignments";
import { isBotConversation } from "./botTopics";

const noEntries = Atom.make<readonly ChatTurnEntry[]>([]);
type AssignmentPage = {
  key: string;
  environmentId: EnvironmentId;
  session: string;
  items: readonly MatterBotAssignment[];
};
const Assignments = createContext<AssignmentPage | null>(null);

function currentSession(host: EnvironmentId) {
  if (
    !isAppActive() ||
    !appAtomRegistry.get(connectedEnvironmentIdsAtom).includes(host) ||
    !readEnvironmentScope(host, AuthOrchestrationReadScope)
  )
    return null;
  return appAtomRegistry.get(environmentSession.sessionStateValueAtom(host))?.sessionId ?? null;
}

export function BotChatAssignments({
  thread,
  owner,
  shell,
  children,
}: {
  thread: ScopedThreadRef;
  owner: MachineBot | null;
  shell: EnvironmentThreadShell | null;
  children: ReactNode;
}) {
  const { environmentId, threadId } = thread;
  const botId =
    owner?.bot.enabled &&
    owner.bot.grants.delegate &&
    owner.bot.grants.messageBots &&
    shell?.id === threadId &&
    shell.handoff?.state !== "departing" &&
    owner.environmentId === environmentId &&
    isBotConversation(owner, shell)
      ? owner.bot.id
      : null;
  const host = botId ? environmentId : null;
  const focused = useIsFocused();
  const active = useAppActive();
  const connected = useAtomValue(
    connectedEnvironmentIdsAtom,
    (ids) => host !== null && ids.includes(host),
  );
  const session = useEnvironmentSessionId(host);
  const read = useEnvironmentScope(host, AuthOrchestrationReadScope);
  const prepared = usePreparedConnection(host);
  const key =
    focused && active && connected && read && session && Option.isSome(prepared)
      ? JSON.stringify([environmentId, botId, threadId, shell?.projectId, session])
      : null;
  const runId = shell?.latestRun?.runId;
  const status = shell?.latestRun?.status;
  // A long-running requester may assign work well before its turn ends.
  const assigned = useAtomValue(
    key && shell?.runtime?.activeRunId
      ? environmentThreadDetails.timelineVisibleTurnItemsAtom(thread)
      : noEntries,
    (entries) => {
      for (let i = entries.length - 1; i >= 0; i--) {
        const { item } = entries[i]!;
        if (item.type === "user_message") break;
        if (
          item.type === "dynamic_tool" &&
          item.status === "completed" &&
          item.toolName?.endsWith("matter_bot_assign")
        )
          return item.id;
      }
      return null;
    },
  );
  const [result, setResult] = useState<AssignmentPage | null>(null);
  if (result && result.key !== key) setResult(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Follow the visible chat’s assignment receipts over HTTP, including after its own run ends.
  useEffect(() => {
    if (!key || !botId || !session) return;
    return watchBotAssignments(
      { environmentId, botId, threadId, session },
      (signal) => matterBotsActions.assignments(environmentId, botId, threadId, signal),
      () => currentSession(environmentId),
      (items) => setResult(items.length ? { key, environmentId, session, items } : null),
    );
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- A new run, assignment or run transition refreshes this same chat.
  }, [key, environmentId, botId, threadId, session, runId, status, assigned]);
  return <Assignments value={result?.key === key ? result : null}>{children}</Assignments>;
}

export function ChatAssignment({ item }: { item: ChatUserItem }) {
  const page = use(Assignments);
  // An automatic continuation has a new run ID but still belongs to the original human message.
  const receipt = page?.items.find(
    (row) => row.sourceMessageId === item.messageId && row.sourceThreadId === item.threadId,
  );
  return page && receipt ? (
    <AssignmentRow
      key={receipt.id}
      environmentId={page.environmentId}
      session={page.session}
      receipt={receipt}
    />
  ) : null;
}

function assignmentLabel(receipt: MatterBotAssignment, gt: ReturnType<typeof useGT>) {
  switch (receipt.status) {
    case "queued":
      return gt`Queued`;
    case "running":
      return gt`Working`;
    case "waiting":
      return gt`Waiting for input`;
    case "completed":
      return receipt.answer ? gt`Replied` : gt`Finished without a reply`;
    case "failed":
      return gt`Failed`;
    case "cancelled":
      return gt`Cancelled`;
    case "interrupted":
      return gt`Interrupted`;
    case "unavailable":
      return gt`Unavailable`;
  }
}

function AssignmentRow({
  environmentId,
  session,
  receipt,
}: {
  environmentId: EnvironmentId;
  session: string;
  receipt: MatterBotAssignment;
}) {
  const gt = useGT();
  const openLinked = useOpenLinkedChat();
  const { botId, threadId, messageId, answer, status } = receipt;
  const target = { environmentId, threadId };
  const owner = useMachineBot(environmentId, botId);
  const shell = useQuietThreadShell(target);
  const removed = useShellRemovedThread(environmentId, threadId);
  const label = [`@${receipt.handle}`, assignmentLabel(receipt, gt)].join(" · ");
  // A rejected dispatch also reports “failed” and can have a reserved ID but no message.
  if (status === "unavailable" || status === "failed")
    return <SettledRow symbol="person.2" tone="secondary" label={label} disclosure />;
  if (
    !owner?.bot.enabled ||
    !owner.bot.grants.messageBots ||
    owner.bot.mainThreadId !== threadId ||
    removed ||
    shell?.handoff?.state === "departing" ||
    (shell && !isBotConversation(owner, shell))
  )
    return null;
  return (
    <SettledRow symbol="person.2" tone="secondary" label={label} disclosure>
      {answer ? (
        <ScrollWell maxHeight={260}>
          <MText selectable variant="subheadline">
            {answer}
          </MText>
        </ScrollWell>
      ) : null}
      <View style={{ alignSelf: "flex-start" }}>
        <MButton
          variant="plain"
          size="small"
          title={gt`Go to Message`}
          accessibilityLabel={gt`Open assignment in ${{ name: receipt.name }}’s chat`}
          icon="bubble.left"
          onPress={() => {
            if (currentSession(environmentId) !== session) return;
            tapHaptic();
            requestThreadMessageJump(scopedThreadKey(environmentId, threadId), messageId);
            preloadChat(target);
            openLinked(target);
          }}
        />
      </View>
    </SettledRow>
  );
}
