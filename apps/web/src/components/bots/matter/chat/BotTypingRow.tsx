/* oxlint-disable shadcn/no-unknown-classes -- the `mbc-*` classes come from the fork stylesheet matter/bot-chat.css, which loads outside Tailwind. */
import { matterBotAvatarState } from "@t3tools/client-runtime/matter/bot-avatar";
import { useGT } from "gt-react";
import { use } from "react";

import { observeVisibleAnimation } from "../../../../lib/visibleAnimation";
import { MatterAiStatusPhaseCtx, type MatterAiStatusPhase } from "../../../../matterAiStatus";
import { TimelineRowActivityCtx, type TimelineRow } from "../../../chat/timelineRowContext";
import { MatterBotAvatar } from "../MatterBotAvatar";
import {
  MatterBotChatPresentationCtx,
  MatterBotLiveActivityCtx,
  MatterBotLiveComputerCtx,
  MatterBotLiveHostCtx,
} from "./botChatPresentation";
import { BotTypingStepsToggle } from "./BotStepsToggle";

type GT = ReturnType<typeof useGT>;

/** Clean human-phrased fallback when the active run has no specific live step detail yet. */
function botPhaseFallback(phase: MatterAiStatusPhase, host: string | null, gt: GT): string {
  switch (phase) {
    case "input":
      return gt({ context: "bot live status" })`Needs you`;
    case "searching":
      return gt({ context: "bot live status" })`Searching`;
    case "reading":
      return gt({ context: "bot live status" })`Reading files`;
    case "browsing":
      return host ? gt`Browsing ${{ host }}` : gt({ context: "bot live status" })`Browsing`;
    case "editing":
      return gt({ context: "bot live status" })`Editing files`;
    case "delegating":
      return gt({ context: "bot live status" })`Asking a helper`;
    case "writing":
      return gt({ context: "bot live status" })`Writing`;
    case "compacting":
      return gt({ context: "bot live status" })`Catching up`;
    case "setup":
      return gt({ context: "bot live status" })`Getting ready`;
    case "running":
    case "working":
      return gt`Working on it`;
    case "thinking":
      return gt`Thinking it through`;
  }
}

/**
 * The live run in a 1:1 bot chat: single animated 28px bot avatar beside a soft-shimmering
 * muted activity label ("Checking the inbox", "Checking Gmail", "Thinking it through").
 */
export function BotTypingRow({ row }: { row: Extract<TimelineRow, { kind: "working" }> }) {
  const gt = useGT();
  const presentation = use(MatterBotChatPresentationCtx);
  const phase = use(MatterAiStatusPhaseCtx);
  const liveActivity = use(MatterBotLiveActivityCtx);
  const host = use(MatterBotLiveHostCtx);
  const computer = use(MatterBotLiveComputerCtx);
  const { awaitingUser } = use(TimelineRowActivityCtx);
  if (!presentation) return null;
  const { bot } = presentation;
  const shownPhase: MatterAiStatusPhase = awaitingUser
    ? "input"
    : row.compacting
      ? "compacting"
      : phase;
  const needsYou = shownPhase === "input";
  const statusText =
    needsYou || shownPhase === "compacting"
      ? botPhaseFallback(shownPhase, host, gt)
      : (liveActivity ?? botPhaseFallback(shownPhase, host, gt));
  return (
    <div className="mbc-typing" data-matter-bot-typing={needsYou ? "needs-you" : ""}>
      <span className="mbc-typing-face" aria-hidden="true">
        <MatterBotAvatar
          avatar={bot.avatar}
          identity={bot.id}
          state={matterBotAvatarState(needsYou ? "needs-you" : "working", shownPhase)}
          size={28}
        />
      </span>
      <div className="mbc-typing-body">
        <div className="mbc-typing-line">
          {needsYou ? <span className="mbc-typing-alert" aria-hidden="true" /> : null}
          <span className="mbc-typing-text" role="status">
            {needsYou ? (
              <span key={statusText}>{statusText}</span>
            ) : (
              <span
                key={statusText}
                ref={observeVisibleAnimation}
                className="mbc-typing-shimmer"
                data-mbc-motion="shimmer"
              >
                {statusText}
              </span>
            )}
          </span>
          {!needsYou ? <BotTypingStepsToggle row={row} /> : null}
        </div>
        {computer && !needsYou ? <div className="mbc-typing-computer">{computer}</div> : null}
      </div>
    </div>
  );
}
