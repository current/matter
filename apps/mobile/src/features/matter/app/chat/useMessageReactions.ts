import { confirmedSession } from "@t3tools/client-runtime/state/session";
import { useAtomValue } from "@effect/atom-react";
import { useIsFocused } from "@react-navigation/native";
import { AuthOrchestrationOperateScope, AuthOrchestrationReadScope } from "@t3tools/contracts/auth";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { MatterMessageReaction } from "@t3tools/contracts/matterBotReactions";
import type { MatterBotRoomDetail } from "@t3tools/contracts/matterBotRooms";
import * as Atom from "effect/reactivity/Atom";
import { useGT } from "gt-react-native";
import { useEffect, useLayoutEffect, useRef, useState } from "react";

import * as Dialog from "../../../../components/ui/Dialog";
import { isAppActive, useAppActive } from "../../../../lib/appState";
import { useDeadlinePassed } from "../../../../lib/clock";
import { useStableCallback } from "../../../../lib/useStableCallback";
import { appAtomRegistry } from "../../../../state/atom-registry";
import { environmentPresentations } from "../../../../state/presentation";
import { environmentSession, sessionHasScope } from "../../../../state/session";
import { environmentShell } from "../../../../state/shell";
import { unconfirmedEnvironmentAtom } from "../../../../state/threads";
import {
  checkedReactions,
  reactionRequest,
  reactionRequests,
  reactionsByMessage,
  type ReactionChange,
  type ReactionTarget,
} from "../api/matterBotReactions";
import {
  isBotReadCurrent,
  isMatterBotsRequestError,
  matterBotsRequest,
  useCurrentBotAvailable,
} from "../api/matterBots";
import { useMatterNavigation } from "../navigation/matterRoutes";
import { errorHaptic, selectionHaptic } from "../ui/haptics";

export const liveChatHost = Atom.family((id: EnvironmentId) =>
  Atom.make((get) => {
    const result = get(environmentSession.sessionStateAtom(id));
    const session = confirmedSession(result);
    const connection = get(environmentSession.preparedConnectionValueAtom(id));
    if (
      !session?.sessionId ||
      !sessionHasScope(result, AuthOrchestrationReadScope) ||
      connection._tag !== "Some" ||
      connection.value.environmentId !== id ||
      !connection.value.httpBaseUrl ||
      get(environmentPresentations.connectionPhaseAtom(id)) !== "connected" ||
      get(environmentShell.statusAtom(id)) !== "live" ||
      get(unconfirmedEnvironmentAtom(id))
    )
      return null;
    return {
      sessionId: session.sessionId,
      origin: connection.value.httpBaseUrl,
      expires: session.expiresAt?.epochMilliseconds ?? null,
      operate: sessionHasScope(result, AuthOrchestrationOperateScope),
    };
  }),
);
const noHost = Atom.make(null);

export type MessageReactions = {
  readonly byMessage: ReadonlyMap<string, readonly MatterMessageReaction[]>;
  readonly toggle: ((change: ReactionChange) => void) | null;
  readonly pending: boolean;
};

type Page = Pick<MessageReactions, "byMessage"> & { writable: boolean };
function empty(key: string | null) {
  return {
    key,
    requests: reactionRequests(),
    page: null as Page | null,
    failed: false,
    pending: false,
  };
}

export function useMessageReactions(
  environmentId: EnvironmentId,
  target: ReactionTarget | null,
  canChange: (messageId: string) => boolean,
  directChat?: { latestId: string | null; readOnly: boolean },
) {
  const gt = useGT();
  const navigation = useMatterNavigation();
  const focused = useIsFocused();
  const active = useAppActive();
  const host = useAtomValue(target ? liveChatHost(environmentId) : noHost);
  const expired = useDeadlinePassed(host?.expires ?? null);
  const botId = target && "botId" in target ? target.botId : null;
  const available = useCurrentBotAvailable(environmentId, botId);
  const key =
    target && host && !expired && focused && active && (!botId || available)
      ? JSON.stringify([
          environmentId,
          host.origin,
          host.sessionId,
          target,
          host.operate,
          directChat?.readOnly,
        ])
      : null;
  const [state, setState] = useState(() => empty(key));
  if (state.key !== key) setState(empty(key));
  const { page, requests } = state;
  const mounted = useRef(false);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- A lifted native menu can outlive its screen.
  useLayoutEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const current = useStableCallback((expected: typeof requests, change?: ReactionChange) => {
    if (
      !mounted.current ||
      !key ||
      !target ||
      !host ||
      requests !== expected ||
      !isAppActive() ||
      !navigation.isFocused()
    )
      return false;
    const live = appAtomRegistry.get(liveChatHost(environmentId));
    if (
      !live ||
      live.sessionId !== host.sessionId ||
      live.origin !== host.origin ||
      (live.expires !== null && live.expires <= Date.now()) ||
      (change && (!live.operate || !page?.writable || !canChange(change.messageId)))
    )
      return false;
    if ("botId" in target) return isBotReadCurrent({ environmentId, botId: target.botId }, host);
    const stack = navigation.getState();
    const params = stack.routes[stack.index]?.params;
    return (
      !!params &&
      "roomId" in params &&
      params.roomId === target.roomId &&
      "environmentId" in params &&
      params.environmentId === environmentId
    );
  });
  const publish = useStableCallback(
    (expected: typeof requests, items: readonly MatterMessageReaction[], writable: boolean) => {
      const next = { byMessage: reactionsByMessage(items), writable };
      setState((old) => (old.requests === expected ? { ...old, page: next, failed: false } : old));
    },
  );
  const threadId = target && "threadId" in target ? target.threadId : null;
  const readKey = key && botId ? JSON.stringify([key, directChat?.latestId]) : null;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Direct chats refresh on focus, pairing changes and saved messages.
  useEffect(() => {
    if (!readKey || !botId || !threadId || !current(requests)) return;
    const direct = { botId, threadId };
    const controller = new AbortController();
    const fresh = requests.read();
    const allowed = () => !controller.signal.aborted && fresh() && current(requests);
    void matterBotsRequest(environmentId, {
      ...reactionRequest(environmentId, direct),
      signal: controller.signal,
      allowed,
    })
      .then((response) => {
        if (!allowed()) return;
        const result = checkedReactions(environmentId, direct, response);
        publish(requests, result.reactions, "writable" in result && result.writable);
      })
      .catch((error: unknown) => {
        if (!allowed()) return;
        const failed = !isMatterBotsRequestError(error) || error.status !== 404;
        setState((old) => (old.requests === requests ? { ...old, page: null, failed } : old));
      });
    return () => controller.abort();
  }, [readKey, botId, threadId, environmentId, current, requests, publish]);

  function beginRoomRead() {
    const fresh = requests.read();
    return (detail: MatterBotRoomDetail) => {
      if (
        !target ||
        !("roomId" in target) ||
        target.roomId !== detail.room.id ||
        !fresh() ||
        !current(requests)
      )
        return;
      if (!detail.reactions) {
        setState((old) => (old.requests === requests && old.page ? { ...old, page: null } : old));
        return;
      }
      publish(requests, detail.reactions, detail.room.archivedAt === null);
    };
  }

  async function toggle(change: ReactionChange) {
    const allowed = () => current(requests, change);
    if (!target || !allowed() || !requests.startWrite()) return;
    selectionHaptic();
    setState((old) => ({ ...old, pending: true }));
    await matterBotsRequest(environmentId, {
      ...reactionRequest(environmentId, target, change),
      allowed,
    })
      .then((response) => {
        if (!allowed()) return;
        const result = checkedReactions(environmentId, target, response, change);
        publish(requests, result.reactions, !("writable" in result) || result.writable);
      })
      .catch(() => {
        if (allowed()) {
          errorHaptic();
          Dialog.alert(gt`Couldn’t Update Reaction`, gt`Try again in a moment.`);
        }
      })
      .finally(() => {
        requests.finishWrite();
        setState((old) => (old.requests === requests ? { ...old, pending: false } : old));
      });
  }

  const reactions: MessageReactions | null =
    key && page
      ? {
          byMessage: page.byMessage,
          toggle: !directChat?.readOnly && host?.operate && page.writable ? toggle : null,
          pending: state.pending,
        }
      : null;
  return { reactions, beginRoomRead, failed: state.failed };
}
