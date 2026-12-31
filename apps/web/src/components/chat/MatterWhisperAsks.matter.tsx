import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type {
  MatterOrchestratorAsk,
  MatterOrchestratorAskState,
} from "@t3tools/contracts/matterOrchestrator";
import {
  type MatterAskGroups,
  matterAskFirstLine,
} from "@t3tools/client-runtime/matter/orchestrator-asks";
import { T, useGT } from "gt-react";
import {
  BotIcon,
  CircleCheckIcon,
  CircleDashedIcon,
  CircleHelpIcon,
  CircleSlashIcon,
  ClockIcon,
  type LucideIcon,
} from "lucide-react";
import { useId, useState } from "react";

import {
  attachPresenceMotion,
  type MatterPresencePhase,
  useMatterPresence,
} from "../../lib/matterPresence";
import { MatterLiveText } from "../matter/MatterLiveText";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import type { MatterWhisperRow } from "./matterThreadRibbon.logic";
import { requestMatterMessageReveal } from "./matterMessageReply.matter";

const ASK_GLYPH: Record<MatterOrchestratorAskState, LucideIcon> = {
  open: CircleDashedIcon,
  planned: ClockIcon,
  delegated: BotIcon,
  waiting_on_user: CircleHelpIcon,
  done: CircleCheckIcon,
  dropped: CircleSlashIcon,
};

function useAskStateLabel(state: MatterOrchestratorAskState): string {
  const gt = useGT();
  switch (state) {
    case "open":
      return gt`Not started`;
    case "planned":
      return gt`Planned`;
    case "delegated":
      return gt`Delegated`;
    case "waiting_on_user":
      return gt`Needs your answer`;
    case "done":
      return gt`Done`;
    case "dropped":
      return gt`Dropped`;
  }
}

/** The running subagent an ask was handed to: its task id is the subagent's id. */
const holderOf = (ask: MatterOrchestratorAsk, rows: ReadonlyArray<MatterWhisperRow>) =>
  rows.find(
    (row) =>
      (ask.childThreadId !== null && row.childThreadId === ask.childThreadId) ||
      (ask.taskId !== null && row.stopTarget?.subagentId === ask.taskId),
  ) ?? null;

function AskLine(props: {
  readonly ask: MatterOrchestratorAsk;
  readonly holder: MatterWhisperRow | null;
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly presence: MatterPresencePhase;
  readonly onPresenceEnd: (phase: MatterPresencePhase) => void;
  readonly leavingSnapshot?: boolean;
}) {
  const gt = useGT();
  const { ask, holder, presence, onPresenceEnd } = props;
  const leaving = presence === "exit";
  const ghost = leaving || props.leavingSnapshot === true;
  const state = useAskStateLabel(ask.state);
  const Glyph = ASK_GLYPH[ask.state];
  const title = matterAskFirstLine(ask.text);
  const detail = holder !== null ? `${state} · ${holder.title}` : state;
  return (
    <li
      ref={(element) =>
        attachPresenceMotion(
          element,
          presence === "enter" ? "open" : leaving ? "close" : null,
          presence === "enter" ? "mlr-line-open" : "mlr-line-close",
          presence === "enter" || leaving ? () => onPresenceEnd(presence) : undefined,
          presence === "enter" ? { activeSpan: 2 / 3 } : undefined,
        )
      }
      data-matter-live-item=""
      data-matter-live-line={ghost ? undefined : ""}
      data-kind="ask"
      data-state={ask.state}
      data-presence={presence === "steady" ? undefined : presence}
      data-matter-height-self={presence === "steady" ? undefined : ""}
      inert={leaving || undefined}
      aria-hidden={leaving || undefined}
      onAnimationEnd={(event) => {
        if (event.target === event.currentTarget && presence !== "steady") {
          onPresenceEnd(presence);
        }
      }}
    >
      <div data-matter-live-clip="">
        <div data-matter-live-line-main>
          <Tooltip>
            <TooltipTrigger
              delay={300}
              render={
                <button
                  type="button"
                  data-matter-live-line-open
                  aria-label={gt`${{ title }}, ${{ detail }}. Show the message`}
                  onClick={() =>
                    requestMatterMessageReveal({
                      environmentId: props.environmentId,
                      threadId: props.threadId,
                      messageId: ask.messageId,
                    })
                  }
                />
              }
            >
              <Glyph aria-hidden data-matter-live-glyph />
              <span data-matter-live-line-title>{title}</span>
              <MatterLiveText
                data-matter-live-line-step=""
                data-tone={ask.state === "waiting_on_user" ? "needs" : undefined}
                text={detail}
                live={ask.state === "delegated" && !ghost}
                hold={ghost}
              />
            </TooltipTrigger>
            <TooltipPopup side="top">{ask.note ?? matterAskFirstLine(ask.text, 400)}</TooltipPopup>
          </Tooltip>
          <span aria-hidden data-matter-live-line-stop-slot />
        </div>
      </div>
    </li>
  );
}

/**
 * "Your asks" in the open Whisper Pill of an Orchestrate thread: every message the user sent and
 * where the lead says it stands. Done and dropped asks fold under one button.
 */
export function MatterWhisperAsks(props: {
  readonly asks: MatterAskGroups;
  readonly rows: ReadonlyArray<MatterWhisperRow>;
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly leavingSnapshot?: boolean;
}) {
  const gt = useGT();
  const headingId = useId();
  const [showClosed, setShowClosed] = useState(false);
  const { open, closed } = props.asks;
  const visible = showClosed ? [...open, ...closed] : open;
  const presence = useMatterPresence(visible, (ask) => ask.messageId);
  if (open.length === 0 && closed.length === 0 && presence.entries.length === 0) return null;
  return (
    <section data-matter-asks aria-labelledby={headingId}>
      <div data-matter-asks-head>
        <span id={headingId} data-matter-asks-title>
          <T>Your asks</T>
        </span>
        {closed.length > 0 ? (
          <button
            type="button"
            data-matter-asks-fold
            aria-expanded={showClosed}
            onClick={() => setShowClosed((value) => !value)}
          >
            {showClosed ? gt`Hide finished` : gt`${{ count: closed.length }} finished`}
          </button>
        ) : null}
      </div>
      {presence.entries.length > 0 ? (
        <ul data-matter-live-lines aria-labelledby={headingId}>
          {presence.entries.map((entry) => (
            <AskLine
              key={entry.key}
              ask={entry.item}
              holder={entry.item.state === "delegated" ? holderOf(entry.item, props.rows) : null}
              environmentId={props.environmentId}
              threadId={props.threadId}
              presence={entry.phase}
              onPresenceEnd={(phase) =>
                phase === "exit" ? presence.exited(entry.key) : presence.entered(entry.key)
              }
              leavingSnapshot={props.leavingSnapshot === true}
            />
          ))}
        </ul>
      ) : null}
    </section>
  );
}
