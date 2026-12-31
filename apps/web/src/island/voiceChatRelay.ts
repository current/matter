import { readSideAnswer, sideAnswerMessageId } from "@t3tools/client-runtime/matter/side-answer";
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import {
  MATTER_VOICE_CHAT_PATH,
  matterVoiceActionId,
  type MatterVoiceChatRequest,
  type MatterVoiceChatResult,
} from "@t3tools/contracts/matterVoice";
import { isMatterBotFamilyThread } from "@t3tools/contracts/orchestrationV2";
import { useEffect, useEffectEvent } from "react";
import { mSource as m, msg } from "gt-react";

import { matterApiConfigFor, matterApiRequest } from "../addons/matterApi";
import {
  BOT_TALK_WAITS,
  readBotTalkBaseline,
  readBotTalkRunId,
  readBotTalkWaiting,
  readBotTalkWaitingIds,
  waitForBotTalkReply,
  watchBotTalkWaiting,
} from "../components/bots/matter/matterBotTalkReply";
import { randomUUID } from "../lib/utils";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { usePrimaryEnvironmentId } from "../state/environments";
import { useThreadShell } from "../state/entities";
import { readPreparedConnection } from "../state/session";
import { environmentThreadDetails, environmentThreadShells } from "../state/threads";
import type { VoiceAssistantThreadScope } from "./voiceAssistantStore";
import { useNativeVoiceRuntimeExpected } from "./voiceNativeRuntime";
import {
  registerVoiceThreadRelay,
  type VoiceRelaySaid,
  type VoiceThreadRelay,
} from "./voiceThreadRelay";

type Send = (
  request: MatterVoiceChatRequest,
  signal?: AbortSignal,
) => Promise<MatterVoiceChatResult>;

/**
 * Voice Mode in an agent chat: what you say goes to that chat's agent as your own message, and its
 * reply is what gets spoken, the way a bot's Talk works.
 */
export function voiceChatRelay(
  ref: ScopedThreadRef,
  send: Send,
  openChat: () => void,
): VoiceThreadRelay {
  const sessionId = randomUUID();
  let newest = "";
  /** Words that joined the run of newer ones get no reply of their own: the newest speak for it. */
  const superseded = (messageId: string) =>
    newest !== messageId && readBotTalkRunId(ref, messageId) === readBotTalkRunId(ref, newest);
  return {
    get name() {
      const shell = appAtomRegistry.get(environmentThreadShells.threadShellAtom(ref));
      return shell?.runtime?.providerName || m(msg("Agent"));
    },
    chat: true,
    blocked: null,
    voice: null,
    voiceNote: null,
    apiConfig: null,
    waiting: () => readBotTalkWaiting(ref),
    waitingIds: () => readBotTalkWaitingIds(ref),
    watchWaiting: (onChange) => watchBotTalkWaiting(ref, onChange),
    openChat,
    send: async (text, { signal, turnId = 0, onProgress, onQuickAnswer, onSection }) => {
      const baseline = readBotTalkBaseline(ref);
      const request: MatterVoiceChatRequest = {
        threadId: ref.threadId,
        text,
        sessionId,
        turnId,
        actionId: matterVoiceActionId(randomUUID(), turnId),
      };
      const sent = await send(request, signal);
      if (sent.outcome !== "sent") {
        const said: VoiceRelaySaid = {
          spoken: sent.spoken,
          unsent: sent.outcome === "unsent",
        };
        if (sent.outcome !== "launch") return { said };
        return {
          said: {
            ...said,
            launch: async () => {
              const started = await send({ ...request, launch: true });
              return started.outcome === "sent"
                ? { spoken: "" }
                : { spoken: started.spoken, unsent: started.outcome !== "said" };
            },
          },
        };
      }
      const { messageId } = sent;
      newest = messageId;
      const itemsAtom = environmentThreadDetails.visibleTurnItemsAtom(ref);
      let answered = false;
      const hearQuickAnswer = () => {
        if (answered) return;
        const item = appAtomRegistry
          .get(itemsAtom)
          .find((entry) => sideAnswerMessageId(entry.item) === messageId)?.item;
        if (item?.type !== "assistant_message" || item.streaming) return;
        answered = true;
        const text = readSideAnswer(item)?.text.trim();
        if (text) onQuickAnswer?.(text);
      };
      const off = appAtomRegistry.subscribe(itemsAtom, hearQuickAnswer);
      return {
        outcome: waitForBotTalkReply(
          ref,
          { ...baseline, messageId },
          signal,
          onProgress,
          onSection,
          { ...BOT_TALK_WAITS, working: Infinity },
        )
          .then((outcome) => (superseded(messageId) ? null : outcome))
          .finally(off),
      };
    },
  };
}

/**
 * Relays the open session's chat to its agent, wherever that chat shows. A bot's page registers
 * its own relay, and the Mac's native runtime talks to the chat's agent by itself.
 */
export function useVoiceChatRelay(
  scope: VoiceAssistantThreadScope | null,
  openChat: (ref: ScopedThreadRef) => void,
) {
  const environmentId = scope ? EnvironmentId.make(scope.environmentId) : null;
  const threadId = scope ? ThreadId.make(scope.threadId) : null;
  const nativeRuntime = useNativeVoiceRuntimeExpected();
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const shell = useThreadShell(environmentId && threadId ? { environmentId, threadId } : null);
  const relays = shell !== null && !isMatterBotFamilyThread(shell);
  const native = nativeRuntime && environmentId === primaryEnvironmentId;
  const show = useEffectEvent(openChat);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- registers the session's chat with the voice store, which lives outside React
  useEffect(() => {
    if (!environmentId || !threadId || !relays || native) return;
    const ref = { environmentId, threadId };
    return registerVoiceThreadRelay(
      environmentId,
      threadId,
      voiceChatRelay(
        ref,
        (request, signal) => {
          const prepared = readPreparedConnection(environmentId);
          if (!prepared) return Promise.reject(new Error("not-connected"));
          return matterApiRequest<MatterVoiceChatResult>(
            matterApiConfigFor(prepared),
            MATTER_VOICE_CHAT_PATH,
            { method: "POST", body: request, ...(signal ? { signal } : {}) },
          );
        },
        () => show(ref),
      ),
    );
  }, [environmentId, threadId, relays, native]);
}
