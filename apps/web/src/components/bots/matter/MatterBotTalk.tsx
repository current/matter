import {
  MATTER_VOICE_VOICES_PATH,
  type EnvironmentId,
  type MatterBotMessageResult,
  type MatterBotWithActivity,
  type MatterVoiceList,
  type ThreadId,
} from "@t3tools/contracts";
import { useGT } from "gt-react";
import { useEffect, useEffectEvent } from "react";

import {
  matterApiRequest,
  matterFetchCredentials,
  type MatterApiConfig,
} from "../../../addons/matterApi";
import {
  getVoiceAssistantState,
  openThreadVoiceMode,
  setVoiceModeOpen,
  useVoiceAssistantSelector,
} from "../../../island/voiceAssistantStore";
import {
  registerVoiceThreadRelay,
  type VoiceRelayProgress,
} from "../../../island/voiceThreadRelay";
import { MatterVoiceModeIcon } from "../../chat/MatterComposerParts.matter";
import { Button } from "../../ui/button";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../../ui/tooltip";
import {
  beginBotTalkHostRead,
  botTalkRefusal,
  botTalkSawResolved,
  followBotTalkHostWait,
  matterBotTalkVoice,
  readBotTalkBaseline,
  readBotTalkWaiting,
  readBotTalkWaitingIds,
  waitForBotTalkReply,
  watchBotTalkWaiting,
} from "./matterBotTalkReply";
import {
  isMatterBotRouteMissing,
  matterBotVoiceRefusal,
  matterBotsApi,
  useMatterBotsQuery,
} from "./matterBotsApi";

export interface MatterBotTalk {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly name: string;
  /** Why Talk can't start (a paused bot); the composer's Voice Mode hears the same answer. */
  readonly blocked: string | null;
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
  /** Brings the bot's chat on screen, for Show. */
  openChat: () => void,
): MatterBotTalk | null {
  const active = useVoiceAssistantSelector(
    (state) =>
      state.sessionOpen &&
      state.scopedThread?.environmentId === environmentId &&
      state.scopedThread?.threadId === threadId,
  );
  const gt = useGT();
  const send = useEffectEvent(
    async (
      text: string,
      options: { signal: AbortSignal; onProgress: (progress: VoiceRelayProgress) => void },
    ) => {
      if (!config || !bot || !environmentId || !threadId) throw new Error(gt`Talk isn't ready.`);
      const ref = { environmentId, threadId };
      const baseline = readBotTalkBaseline(ref);
      // The send reads the host too: what it says of linked machines counts like a poll's answer.
      const hostSaid = beginBotTalkHostRead(ref);
      let sent: MatterBotMessageResult;
      try {
        sent = await matterBotsApi.message(config, bot.id, text, "voice");
      } catch (error) {
        // The bot's host knows of a request before this client does, and of its subagents'.
        const refusal = matterBotVoiceRefusal(error);
        if (refusal === null) throw error;
        // The host knows of it before this app shows its card, and one on a linked machine shows
        // nowhere here: Talk holds what the host said, so Show leads to it at once.
        hostSaid(refusal, true);
        const refused = botTalkRefusal(refusal, ref);
        // One this app saw answered, wherever it was shown: Talk has no card to send you to.
        return refused.kind !== "unreachable" && botTalkSawResolved(ref, refused.id)
          ? { refused: { ...refused, answered: true as const } }
          : { refused };
      }
      // The host took the words, so nothing waits on a linked machine.
      hostSaid(null);
      return {
        outcome: waitForBotTalkReply(
          ref,
          { ...baseline, messageId: sent.messageId ?? null },
          options.signal,
          options.onProgress,
        ),
      };
    },
  );
  const readHostWait = useEffectEvent((after?: string, signal?: AbortSignal) =>
    config && bot
      ? matterBotsApi.voiceWait(config, bot.id, after, signal).catch((error) => {
          if (isMatterBotRouteMissing(error)) return undefined;
          throw error;
        })
      : Promise.resolve(undefined),
  );
  const showChat = useEffectEvent(openChat);
  const botId = bot?.id ?? null;
  const name = bot?.name ?? "";
  const blocked =
    bot && (!bot.enabled || bot.archivedAt !== null)
      ? gt`${{ name }} is paused. Turn it back on in Settings → Limits → Active to talk.`
      : null;
  // The bot's voice lives on its host: what's offered, previewed and spoken all come from there.
  const voices = useMatterBotsQuery(config && bot?.voice ? `voices:${config.baseUrl}` : null, () =>
    matterApiRequest<MatterVoiceList>(config!, MATTER_VOICE_VOICES_PATH),
  ).data;
  const spoken = matterBotTalkVoice(bot?.voice ?? null, voices);
  const voiceNote = spoken.unavailable
    ? gt`${{ name }}'s voice isn't set up where it runs, so Talk speaks in Voice Mode's voice.`
    : null;
  const apiConfig = config
    ? {
        baseUrl: config.baseUrl,
        headers: config.headers,
        credentials: matterFetchCredentials(config.headers),
      }
    : null;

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

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- while Talk runs, asks the bot's host what waits on linked machines: no thread state in this app holds that
  useEffect(() => {
    if (!active || !botId || !environmentId || !threadId) return;
    return followBotTalkHostWait({ environmentId, threadId }, (after, signal) =>
      readHostWait(after, signal),
    );
  }, [active, botId, environmentId, threadId]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- registers the bot's chat with the voice store, which lives outside React
  useEffect(() => {
    if (!botId || !environmentId || !threadId) return;
    return registerVoiceThreadRelay(environmentId, threadId, {
      name,
      blocked,
      voice: spoken.voice,
      voiceNote,
      apiConfig,
      waiting: () => readBotTalkWaiting({ environmentId, threadId }),
      waitingIds: () => readBotTalkWaitingIds({ environmentId, threadId }),
      watchWaiting: (onChange) => watchBotTalkWaiting({ environmentId, threadId }, onChange),
      openChat: () => showChat(),
      send: (text, options) => send(text, options),
    });
  }, [botId, environmentId, threadId, name, blocked, spoken.voice, voiceNote, apiConfig]);

  if (!bot || !environmentId || !threadId) return null;
  return { environmentId, threadId, name: bot.name, blocked, active };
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
  const blocked = talk.blocked !== null && !talk.active;
  const tip = blocked
    ? talk.blocked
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
        {/* Narrow bot headers keep only the glyph, as their other chips do. */}
        <span className="@max-[44rem]/bot-toolbar:sr-only">
          {talk.active ? gt({ context: "verb, ends a voice conversation" })`End` : gt`Talk`}
        </span>
      </TooltipTrigger>
      <TooltipPopup side="bottom">{tip}</TooltipPopup>
    </Tooltip>
  );
}
