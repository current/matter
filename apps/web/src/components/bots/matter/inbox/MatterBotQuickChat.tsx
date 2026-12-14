import { useAtomValue } from "@effect/atom-react";
import { botPinKey } from "@t3tools/client-runtime/matter/bot-pins";
import { matterBotMainThreadId } from "@t3tools/contracts";
import { Link } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";

import { useMatterApiConfig } from "../../../../addons/matterApi";
import { composerRequiresModifier } from "../../../../composer-logic";
import { useEnvironmentSettings } from "../../../../hooks/useSettings";
import type { VoiceRelayOutcome, VoiceRelayProgress } from "../../../../island/voiceThreadRelay";
import { isMacPlatform } from "../../../../lib/utils";
import { environmentThreadDetails } from "../../../../state/threads";
import ChatMarkdown from "../../../ChatMarkdown";
import { Button } from "../../../ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../../../ui/dialog";
import { Textarea } from "../../../ui/textarea";
import { BotAvatar } from "../../BotAvatarRenderer";
import { useBotsState } from "../../botsStore";
import { matterBotLink, type NativeCrewBot, useMatterBotRoster } from "../matterBotHosts";
import { matterBotErrorMessage, matterBotsApi } from "../matterBotsApi";
import { readBotTalkBaseline, waitForBotTalkReply } from "../matterBotTalkReply";

// The bot (by its pin key) whose quick chat is open; one at a time, app-wide.
let openKey: string | null = null;
const listeners = new Set<() => void>();
const setOpenKey = (key: string | null) => {
  openKey = key;
  for (const listener of listeners) listener();
};

/** Opens a small composer to message a bot's Main without leaving the page. */
export function openMatterBotQuickChat(bot: Pick<NativeCrewBot, "environmentId" | "remoteBotId">) {
  setOpenKey(botPinKey(bot.environmentId, bot.remoteBotId));
}

/** The quick chat shows this bot's replies itself. */
export const isMatterBotQuickChatOpen = (
  bot: Pick<NativeCrewBot, "environmentId" | "remoteBotId">,
) => openKey === botPinKey(bot.environmentId, bot.remoteBotId);

export function MatterBotQuickChat() {
  const key = useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => openKey,
  );
  const { bots } = useMatterBotRoster(useBotsState());
  const bot =
    key === null
      ? undefined
      : bots.find(
          (entry) =>
            !entry.disconnected && botPinKey(entry.environmentId, entry.remoteBotId) === key,
        );
  return (
    <Dialog open={bot !== undefined} onOpenChange={(open) => !open && setOpenKey(null)}>
      {bot ? (
        <DialogPopup className="max-w-md" data-matter-quick-chat="">
          <QuickChat key={key} bot={bot} />
        </DialogPopup>
      ) : null}
    </Dialog>
  );
}

type Exchange =
  | { readonly phase: "sending"; readonly text: string }
  | { readonly phase: "waiting"; readonly text: string; readonly progress: VoiceRelayProgress }
  | { readonly phase: "done"; readonly text: string; readonly outcome: VoiceRelayOutcome | null }
  | { readonly phase: "failed"; readonly text: string; readonly error: string };

function QuickChat({ bot }: { readonly bot: NativeCrewBot }) {
  const gt = useGT();
  const config = useMatterApiConfig(bot.environmentId);
  const ref = {
    environmentId: bot.environmentId,
    threadId: matterBotMainThreadId(bot.remoteBotId),
  };
  // Held while the popover is open, so the reply is followed from a loaded chat.
  useAtomValue(environmentThreadDetails.visibleTurnItemsAtom(ref));
  const [text, setText] = useState("");
  const [exchange, setExchange] = useState<Exchange | null>(null);
  const abort = useRef<AbortController | null>(null);
  const needsModifier = composerRequiresModifier(
    useEnvironmentSettings(bot.environmentId, (settings) => settings.sendShortcut),
    text,
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- stops following the reply when the popover closes
  useEffect(() => () => abort.current?.abort(), []);

  const busy = exchange?.phase === "sending" || exchange?.phase === "waiting";
  const send = async () => {
    const body = text.trim();
    if (!body || !config || busy) return;
    abort.current?.abort();
    const controller = new AbortController();
    abort.current = controller;
    setExchange({ phase: "sending", text: body });
    setText("");
    const baseline = readBotTalkBaseline(ref);
    try {
      const sent = await matterBotsApi.message(config, bot.remoteBotId, body);
      if (controller.signal.aborted) return;
      setExchange({ phase: "waiting", text: body, progress: "working" });
      const outcome = await waitForBotTalkReply(
        ref,
        { ...baseline, messageId: sent.messageId ?? null },
        controller.signal,
        (progress) =>
          !controller.signal.aborted && setExchange({ phase: "waiting", text: body, progress }),
      );
      if (!controller.signal.aborted) setExchange({ phase: "done", text: body, outcome });
    } catch (error) {
      if (!controller.signal.aborted)
        setExchange({ phase: "failed", text: body, error: matterBotErrorMessage(error) });
    }
  };

  const status =
    exchange === null
      ? null
      : exchange.phase === "sending"
        ? gt`Sending…`
        : exchange.phase === "failed"
          ? gt`Couldn't send: ${{ reason: exchange.error }}`
          : exchange.phase === "waiting"
            ? exchange.progress === "approval"
              ? gt`Waiting for your OK on a card in the chat.`
              : exchange.progress === "question"
                ? gt`${{ name: bot.name }} asked you something in the chat.`
                : gt`${{ name: bot.name }} is working…`
            : exchange.outcome?.kind === "reply"
              ? exchange.outcome.text === null
                ? gt`Done, with nothing to say.`
                : null
              : exchange.outcome?.kind === "timeout"
                ? gt`Still working. The reply will be in the chat.`
                : gt`No reply came. Open the chat to see what happened.`;
  const reply =
    exchange?.phase === "done" && exchange.outcome?.kind === "reply" ? exchange.outcome.text : null;

  return (
    <>
      <DialogHeader>
        <div className="flex items-start gap-2.5">
          <BotAvatar bot={bot} size={24} activity={bot.status} still />
          <div className="flex min-w-0 flex-col gap-1">
            <DialogTitle>{gt`Message ${{ name: bot.name }}`}</DialogTitle>
            <DialogDescription>
              {bot.hostLabel
                ? gt`To ${{ name: bot.name }}'s main chat on ${{ host: bot.hostLabel }}`
                : gt`To ${{ name: bot.name }}'s main chat`}
            </DialogDescription>
          </div>
        </div>
      </DialogHeader>
      <DialogPanel>
        <div className="flex flex-col gap-3">
          {exchange ? (
            <div data-mbq-exchange="" className="flex flex-col gap-3" aria-live="polite">
              <p
                data-mbq-sent=""
                className="max-w-[85%] self-end rounded-2xl bg-muted px-3 py-1.5 text-sm whitespace-pre-wrap"
                dir="auto"
              >
                {exchange.text}
              </p>
              {reply ? (
                <div className="flex items-start gap-2">
                  <BotAvatar bot={bot} size={20} activity={bot.status} still />
                  <div data-mbq-reply="" className="min-w-0 flex-1 text-sm">
                    <ChatMarkdown text={reply} cwd={undefined} />
                  </div>
                </div>
              ) : null}
              {status ? (
                <p
                  data-mbq-status=""
                  className={
                    exchange.phase === "failed"
                      ? "text-destructive-foreground text-sm"
                      : "text-muted-foreground text-sm"
                  }
                  role="status"
                >
                  {status}
                </p>
              ) : null}
            </div>
          ) : null}
          <Textarea
            autoFocus
            value={text}
            placeholder={gt`Message ${{ name: bot.name }}`}
            aria-label={gt`Message ${{ name: bot.name }}`}
            onChange={(event) => setText(event.target.value)}
            onKeyDown={(event) => {
              if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
              if (needsModifier !== (event.metaKey || event.ctrlKey)) return;
              event.preventDefault();
              void send();
            }}
          />
        </div>
      </DialogPanel>
      <DialogFooter>
        <Button
          variant="outline"
          data-mns-cancel=""
          render={<Link {...matterBotLink(bot)} onClick={() => setOpenKey(null)} />}
        >
          {gt`Open chat`}
        </Button>
        <Button
          disabled={!text.trim() || !config || busy}
          onClick={() => void send()}
          title={needsModifier ? (isMacPlatform(navigator.platform) ? "⌘↵" : "Ctrl+↵") : "↵"}
        >
          {gt`Send`}
        </Button>
      </DialogFooter>
    </>
  );
}
