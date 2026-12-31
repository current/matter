import { RegistryContext } from "@effect/atom-react";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import {
  MATTER_REACTION_EMOJI,
  type MatterMessageReaction,
  type MatterReactionEmoji,
} from "@t3tools/contracts/matterBotReactions";
import { useGT } from "gt-react";
import { SmilePlusIcon } from "lucide-react";
import { useContext, useLayoutEffect, useRef, useState } from "react";

import { useStableCallback } from "../../../hooks/useStableCallback";
import { useEnvironmentScope } from "../../../state/session";
import { Button } from "../../ui/button";
import {
  Popover,
  PopoverClose,
  PopoverCreateHandle,
  PopoverPopup,
  PopoverTrigger,
} from "../../ui/popover";
import { toastManager } from "../../ui/toast";
import { requestReactions, type ReactionTarget } from "./matterBotReactions.logic";
import type { BotDayHost } from "./useBotDayHosts";

type Counts = readonly MatterMessageReaction[];

export function useMessageReactions(
  host: BotDayHost | null,
  target: ReactionTarget | null,
  counts: Counts | undefined,
  writable: boolean,
  hasMessage: (messageId: string) => boolean,
  saved: (counts: Counts) => void,
) {
  const gt = useGT();
  const registry = useContext(RegistryContext);
  const canOperate = useEnvironmentScope(
    host?.environmentId ?? null,
    AuthOrchestrationOperateScope,
  );
  const [handle] = useState(() => PopoverCreateHandle<{ messageId: string; scope: string }>());
  const pending = useRef<AbortController | null>(null);
  const [busy, setBusy] = useState(false);
  const scope = target && JSON.stringify([host?.environmentId, host?.sessionId, target]);
  const stillPresent = useStableCallback(hasMessage);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- retire writes when the conversation or authenticated client changes
  useLayoutEffect(() => {
    if (!host || !scope) return;
    return () => {
      handle.close();
      pending.current?.abort();
    };
  }, [host, scope, handle]);
  const byMessage = new Map<string, MatterMessageReaction[]>();
  for (const row of counts ?? []) {
    const existing = byMessage.get(row.messageId);
    if (existing) existing.push(row);
    else byMessage.set(row.messageId, [row]);
  }
  if (!host || !target || !scope || !counts) return null;

  const toggle = async (messageId: string, emoji: MatterReactionEmoji) => {
    if (pending.current || !canOperate || !writable || !stillPresent(messageId)) return;
    const on = !byMessage.get(messageId)?.find((row) => row.emoji === emoji)?.mine;
    const controller = new AbortController();
    pending.current = controller;
    setBusy(true);
    const result = await requestReactions(
      registry,
      host,
      target,
      AbortSignal.any([controller.signal, AbortSignal.timeout(15_000)]),
      { messageId, emoji, on },
    ).catch(() => null);
    pending.current = null;
    setBusy(false);
    if (controller.signal.aborted) return;
    if (result) saved(result.reactions);
    else toastManager.add({ type: "error", title: gt`Could not update the reaction. Try again.` });
  };
  return {
    handle,
    scope,
    byMessage,
    busy,
    direct: "threadId" in target,
    toggle: canOperate && writable ? toggle : null,
  };
}

export type MessageReactions = NonNullable<ReturnType<typeof useMessageReactions>>;
interface Props {
  reactions: MessageReactions;
  messageId: string;
}

export function ReactionPicker({ reactions, messageId }: Props) {
  const gt = useGT();
  if (!reactions.toggle) return null;
  const label = gt`React to message`;
  return (
    <PopoverTrigger
      handle={reactions.handle}
      payload={{ messageId, scope: reactions.scope }}
      render={<Button size="icon-xs" variant="ghost-muted" aria-label={label} title={label} />}
    >
      <SmilePlusIcon aria-hidden />
    </PopoverTrigger>
  );
}

export function ReactionPopup({ reactions }: { reactions: MessageReactions | null }) {
  const gt = useGT();
  if (!reactions?.toggle) return null;
  const { toggle, handle, scope, byMessage, busy } = reactions;
  return (
    <Popover handle={handle}>
      {({ payload }) => {
        if (payload?.scope !== scope) return null;
        const { messageId } = payload;
        const counts = byMessage.get(messageId);
        return (
          <PopoverPopup
            padding="none"
            side={reactions.direct ? "bottom" : "top"}
            aria-label={gt`React to message`}
            touchBackdrop
          >
            <div className="flex flex-wrap gap-0.5 p-1">
              {MATTER_REACTION_EMOJI.map((emoji) => {
                const mine = counts?.some((row) => row.emoji === emoji && row.mine) ?? false;
                return (
                  <PopoverClose
                    key={emoji}
                    render={<Button size="icon" variant={mine ? "secondary" : "ghost"} />}
                    aria-label={
                      mine ? gt`Remove ${{ emoji }} reaction` : gt`React with ${{ emoji }}`
                    }
                    aria-pressed={mine}
                    disabled={busy}
                    onClick={() => void toggle(messageId, emoji)}
                  >
                    <span className="text-lg">{emoji}</span>
                  </PopoverClose>
                );
              })}
            </div>
          </PopoverPopup>
        );
      }}
    </Popover>
  );
}

export function ReactionChips({ reactions, messageId }: Props) {
  const gt = useGT();
  const { toggle, byMessage, busy } = reactions;
  const counts = byMessage.get(messageId);
  if (!counts?.length) return null;
  return (
    <div className="flex max-w-full flex-wrap gap-1 py-0.5 tabular-nums select-none">
      {counts.map(({ emoji, count, mine }) => (
        <button
          key={emoji}
          type="button"
          // oxlint-disable-next-line shadcn/no-unknown-classes -- shared Matter kit chip
          className="mk-chip focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring aria-pressed:ring-inset aria-pressed:ring-1 aria-pressed:ring-(--mk-accent) enabled:cursor-pointer"
          aria-label={gt`${{ emoji }} reactions, ${{ count }}`}
          aria-pressed={mine}
          disabled={!toggle}
          aria-disabled={!toggle || busy}
          onClick={() => {
            if (!busy) void toggle?.(messageId, emoji);
          }}
        >
          <span>{emoji}</span>
          <span className={mine ? "font-semibold" : undefined}>{count}</span>
        </button>
      ))}
    </div>
  );
}
