import type { EnvironmentId, MatterBotWithActivity, ThreadId } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { useEffect, useEffectEvent } from "react";

import type { MatterApiConfig } from "../../../addons/matterApi";
import {
  getVoiceAssistantState,
  openThreadVoiceMode,
  setVoiceModeOpen,
  useVoiceAssistantSelector,
} from "../../../island/voiceAssistantStore";
import { registerVoiceThreadRelay } from "../../../island/voiceThreadRelay";
import { MatterVoiceModeIcon } from "../../chat/MatterComposerParts.matter";
import { Button } from "../../ui/button";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../../ui/tooltip";
import { readBotTalkBaseline, waitForBotTalkReply } from "./matterBotTalkReply";
import { matterBotsApi } from "./matterBotsApi";

export interface MatterBotTalk {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly name: string;
  readonly enabled: boolean;
  readonly active: boolean;
}

/**
 * Talk to a bot: Voice Mode in its chat, relayed to the bot. While the page shows, each heard turn
 * goes to the bot as a message and its reply is spoken in its voice; leaving the page ends it.
 */
export function useMatterBotTalk(
  config: MatterApiConfig | null,
  bot: MatterBotWithActivity | null,
  environmentId: EnvironmentId | null,
  threadId: ThreadId | null,
): MatterBotTalk | null {
  const active = useVoiceAssistantSelector(
    (state) =>
      state.sessionOpen &&
      state.scopedThread?.environmentId === environmentId &&
      state.scopedThread?.threadId === threadId,
  );
  const send = useEffectEvent(async (text: string, signal: AbortSignal) => {
    if (!config || !bot || !environmentId || !threadId) return null;
    const ref = { environmentId, threadId };
    const baseline = readBotTalkBaseline(ref);
    await matterBotsApi.message(config, bot.id, text);
    return waitForBotTalkReply(ref, baseline, signal);
  });
  const botId = bot?.id ?? null;
  const voice = bot?.voice ?? null;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- ends a Talk still running here when the bot's page closes, so the mic never outlives it
  useEffect(() => {
    if (!environmentId || !threadId) return;
    return () => {
      const { sessionOpen, scopedThread } = getVoiceAssistantState();
      if (
        sessionOpen &&
        scopedThread?.environmentId === environmentId &&
        scopedThread.threadId === threadId
      )
        setVoiceModeOpen(false);
    };
  }, [environmentId, threadId]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- registers the bot's chat with the voice store, which lives outside React
  useEffect(() => {
    if (!botId || !environmentId || !threadId) return;
    return registerVoiceThreadRelay(environmentId, threadId, {
      voice,
      send: (text, signal) => send(text, signal),
    });
  }, [botId, environmentId, threadId, voice]);

  if (!bot || !environmentId || !threadId) return null;
  return {
    environmentId,
    threadId,
    name: bot.name,
    enabled: bot.enabled && bot.archivedAt === null,
    active,
  };
}

/** Starts Talk, and ends it while it runs. */
export function MatterBotTalkButton({
  talk,
  onStart,
}: {
  talk: MatterBotTalk;
  onStart: () => void;
}) {
  const gt = useGT();
  // A paused bot can't start a talk, yet one already running can always be ended. Kept focusable
  // rather than disabled, so the hint shows on hover and keyboard focus.
  const blocked = !talk.enabled && !talk.active;
  const tip = blocked
    ? gt`Turn ${{ name: talk.name }} back on in Settings to talk.`
    : talk.active
      ? gt`End the conversation`
      : gt`Talk with ${{ name: talk.name }} hands-free`;
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            type="button"
            size="xs"
            variant={talk.active ? "default" : "outline"}
            aria-disabled={blocked || undefined}
            data-matter-bot-talk={talk.active ? "active" : ""}
            onClick={() => {
              if (blocked) return;
              if (talk.active) {
                setVoiceModeOpen(false);
                return;
              }
              onStart();
              openThreadVoiceMode({
                environmentId: talk.environmentId,
                threadId: talk.threadId,
                title: talk.name,
              });
            }}
          />
        }
      >
        <MatterVoiceModeIcon />
        {talk.active ? gt({ context: "verb, ends a voice conversation" })`End` : gt`Talk`}
      </TooltipTrigger>
      <TooltipPopup side="bottom">{tip}</TooltipPopup>
    </Tooltip>
  );
}
