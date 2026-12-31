import { RegistryContext, useAtomValue } from "@effect/atom-react";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { MatterBotReactions } from "@t3tools/contracts/matterBotReactions";
import type { OrchestrationV2ProjectedTurnItem } from "@t3tools/contracts/orchestrationV2";
import { createContext, use, useEffect, useRef, useState, type ReactNode } from "react";

import { useOwnerWindow } from "../../lib/ownerWindow";
import { useQuietThreadShell } from "../../state/entities";
import { directReactionId, requestReactions } from "../bots/matter/matterBotReactions.logic";
import {
  ReactionChips,
  ReactionPicker,
  ReactionPopup,
  useMessageReactions,
  type MessageReactions,
} from "../bots/matter/MatterMessageReactions";
import { botDayHost, type BotDayHost } from "../bots/matter/useBotDayHosts";
import { matterBotChatTarget } from "./useMatterBotChat";

const DirectReactions = createContext<{
  thread: ScopedThreadRef;
  reactions: MessageReactions;
} | null>(null);

export function MatterDirectReactions({
  thread,
  items,
  syncing,
  children,
}: {
  thread: ScopedThreadRef;
  items: readonly OrchestrationV2ProjectedTurnItem[];
  syncing: boolean;
  children: ReactNode;
}) {
  const { environmentId, threadId } = thread;
  const registry = use(RegistryContext);
  const view = useOwnerWindow();
  const connection = useAtomValue(botDayHost(environmentId));
  const shell = useQuietThreadShell(thread);
  const botId =
    shell?.id === threadId && shell.source.id === threadId && shell.environmentId === environmentId
      ? matterBotChatTarget(shell)?.botId
      : undefined;
  const host = botId && !syncing ? connection : null;
  const [snapshot, setSnapshot] = useState<{ host: BotDayHost; data: MatterBotReactions } | null>(
    null,
  );
  const revision = useRef(0);
  const latest = items.findLast((row) => directReactionId(threadId, row) !== null)?.sourceItemId;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- fetch only on entering a bot chat, new saved messages and returning to its window
  useEffect(() => {
    if (!host || !botId || !latest) return;
    let active: AbortController | undefined;
    const read = () => {
      active?.abort();
      const controller = new AbortController();
      active = controller;
      const version = revision.current;
      void requestReactions(
        registry,
        host,
        { botId, threadId },
        AbortSignal.any([controller.signal, AbortSignal.timeout(15_000)]),
      )
        .catch(() => null)
        .then((data) => {
          if (controller.signal.aborted || version !== revision.current) return;
          setSnapshot(data && "botId" in data ? { host, data } : null);
        });
    };
    read();
    view.addEventListener("focus", read);
    return () => {
      active?.abort();
      view.removeEventListener("focus", read);
    };
  }, [host, botId, threadId, latest, view, registry]);

  const data =
    snapshot &&
    snapshot.host === host &&
    snapshot.data.botId === botId &&
    snapshot.data.threadId === threadId
      ? snapshot.data
      : null;
  const reactions = useMessageReactions(
    host,
    botId ? { botId, threadId } : null,
    data?.reactions,
    data?.writable === true &&
      shell?.settledOverride !== "settled" &&
      shell?.handoff?.state !== "pending",
    (id) => items.some((item) => directReactionId(threadId, item) === id),
    (counts) => {
      if (!host || !data) return;
      revision.current++;
      setSnapshot({ host, data: { ...data, reactions: counts } });
    },
  );
  return (
    <DirectReactions value={reactions ? { thread, reactions } : null}>
      {children}
      <ReactionPopup reactions={reactions} />
    </DirectReactions>
  );
}

export function DirectReaction({
  item,
  messageId,
  picker,
  standalone,
}: {
  item: OrchestrationV2ProjectedTurnItem | undefined;
  messageId: string;
  picker?: boolean;
  standalone?: boolean;
}) {
  const context = use(DirectReactions);
  if (!context || !item || directReactionId(context.thread.threadId, item) !== messageId)
    return null;
  if (!picker && !standalone && !context.reactions.byMessage.has(messageId)) return null;
  if (standalone && context.reactions.toggle)
    return (
      <div
        className="flex items-center gap-1"
        data-matter-assistant-meta=""
        data-matter-reaction-standalone=""
      >
        <ReactionChips reactions={context.reactions} messageId={messageId} />
        <ReactionPicker reactions={context.reactions} messageId={messageId} />
      </div>
    );
  return picker ? (
    <ReactionPicker reactions={context.reactions} messageId={messageId} />
  ) : (
    <ReactionChips reactions={context.reactions} messageId={messageId} />
  );
}
