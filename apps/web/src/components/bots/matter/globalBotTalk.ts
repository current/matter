import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type {
  MatterGlobalVoiceTarget,
  MatterGlobalVoiceReceipt,
} from "@t3tools/contracts/matterGlobalVoice";
import {
  matterBotMainThreadId,
  type MatterBotMessageResult,
} from "@t3tools/contracts/matterNativeBots";
import { msg, getMessages } from "gt-react";
import type { MatterApiConfig } from "../../../addons/matterApi";
import type { VoiceHost } from "../../../island/globalVoiceTargets";
import { speechSections, type VoiceRelayProgress } from "../../../island/voiceThreadRelay";
import { matterBotsApi } from "./matterBotsApi";
import { readBotTalkRunId, readBotTalkBaseline, waitForBotTalkReply } from "./matterBotTalkReply";

export function botTalkTurn(ref: ScopedThreadRef, signal: AbortSignal) {
  const baseline = readBotTalkBaseline(ref);
  return {
    send: (config: MatterApiConfig, id: string, text: string, nonce?: string) =>
      matterBotsApi.message(
        config,
        id,
        text,
        "voice",
        nonce
          ? { expectedBotId: id, expectedThreadId: ref.threadId, clientNonce: nonce }
          : undefined,
        nonce ? signal : undefined,
      ),
    wait: (
      sent: MatterBotMessageResult,
      progress?: (value: VoiceRelayProgress) => void,
      section?: (text: string) => void,
    ) =>
      waitForBotTalkReply(
        ref,
        { ...baseline, messageId: sent.messageId ?? null },
        signal,
        progress,
        section,
      ),
  };
}

type Primary = Extract<MatterGlobalVoiceTarget, { kind: "primary_bot" }>;
export async function primaryVoiceBot(
  host: VoiceHost,
  signal: AbortSignal,
): Promise<Primary | null> {
  if (!host.config || !host.current(true)) return null;
  const bots = await matterBotsApi.list(host.config, signal);
  const bot = bots.find((b) => b.primary && b.enabled && !b.archivedAt);
  return bot && host.current(true)
    ? {
        kind: "primary_bot",
        environmentId: host.id,
        hostLabel: host.hostLabel,
        expectedBotId: bot.id,
        botName: bot.name,
      }
    : null;
}

export async function globalBotTalk(
  host: VoiceHost,
  target: Primary,
  text: string,
  nonce: string,
  deadline: number,
  signal: AbortSignal,
) {
  const bot = await primaryVoiceBot(host, signal);
  if (
    !bot ||
    !host.config ||
    bot.expectedBotId !== target.expectedBotId ||
    signal.aborted ||
    Date.now() >= deadline
  )
    return null;
  const threadId = matterBotMainThreadId(bot.expectedBotId);
  const waiter = new AbortController();
  const turn = botTalkTurn(
    { environmentId: host.id, threadId },
    AbortSignal.any([signal, waiter.signal]),
  );
  const sent = await turn.send(host.config, bot.expectedBotId, text, nonce);
  if (!sent.messageId || sent.threadId !== threadId || !host.current(true))
    throw new Error("Unverified bot receipt");
  const receipt: MatterGlobalVoiceReceipt = {
    environmentId: host.id,
    threadId,
    hostLabel: host.hostLabel,
    displayName: bot.botName,
    messageId: sent.messageId,
    delivery: "waiting",
  };
  if (sent.delivery === "queued")
    return { receipt: { ...receipt, delivery: "queued" as const }, summary: "" };
  let waiting = false;
  const timer = setTimeout(() => waiter.abort(), Math.max(0, deadline - Date.now() - 450));
  try {
    const answer = await turn.wait(sent, (progress) => {
      if (progress === "approval" || progress === "question") {
        waiting = true;
        waiter.abort();
      }
    });
    if (answer?.kind === "reply" && answer.text && host.current()) {
      const brief = speechSections(answer.text, 280, 1).sections[0];
      if (brief)
        return {
          receipt: { ...receipt, delivery: "started" as const },
          summary: brief,
        };
    }
    const m = await getMessages();
    const runId =
      host.current() && !signal.aborted && !answer
        ? readBotTalkRunId({ environmentId: host.id, threadId }, sent.messageId)
        : null;
    return {
      receipt: runId ? { ...receipt, runId } : receipt,
      summary: waiting
        ? m(msg("A request needs your attention in chat."))
        : m(msg("Check the bot chat for a reply or a pending request.")),
    };
  } finally {
    clearTimeout(timer);
    waiter.abort();
  }
}
