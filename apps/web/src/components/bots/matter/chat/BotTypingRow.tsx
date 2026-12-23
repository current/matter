/* oxlint-disable shadcn/no-unknown-classes -- the `mbc-*` classes come from the fork stylesheet matter/bot-chat.css, which loads outside Tailwind. */
import type { MatterBotAvatarState } from "@t3tools/client-runtime/matter/bot-avatar";
import { useGT } from "gt-react";
import { use, type ReactNode } from "react";

import { MatterAiStatusPhaseCtx, type MatterAiStatusPhase } from "../../../../matterAiStatus";
import type { TimelineRow } from "../../../chat/timelineRowContext";
import { MatterStatusText } from "../../../matter/MatterStatusText";
import { MatterBotAvatar } from "../MatterBotAvatar";
import {
  botChatLiveFace,
  MatterBotChatPresentationCtx,
  MatterBotLiveActivityCtx,
  MatterBotLiveComputerCtx,
  MatterBotLiveHostCtx,
  type MatterBotChatIdentity,
} from "./botChatPresentation";
import { BotTypingStepsToggle } from "./BotStepsToggle";

type GT = ReturnType<typeof useGT>;

/** Clean human-phrased fallback when the active run has no specific live step detail yet. */
export function botPhaseFallback(phase: MatterAiStatusPhase, host: string | null, gt: GT): string {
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
  if (!presentation) return null;
  const { bot } = presentation;
  const needsYou = phase === "input";
  const statusText =
    needsYou || phase === "compacting"
      ? botPhaseFallback(phase, host, gt)
      : (liveActivity ?? botPhaseFallback(phase, host, gt));
  return (
    <BotTypingFrame
      bot={bot}
      face={botChatLiveFace(presentation, phase)}
      needsYou={needsYou}
      after={
        computer && !needsYou ? <div className="mbc-typing-computer">{computer}</div> : undefined
      }
    >
      {needsYou ? <span className="mbc-typing-alert" aria-hidden="true" /> : null}
      <BotTypingStatus text={statusText} live={!needsYou} />
      {!needsYou ? <BotTypingStepsToggle row={row} /> : null}
    </BotTypingFrame>
  );
}

/** A bot's face beside its live line: this chat's typing row, and each answering bot's in a room. */
export function BotTypingFrame({
  bot,
  face,
  needsYou = false,
  after,
  children,
}: {
  bot: Pick<MatterBotChatIdentity, "id" | "avatar">;
  face: MatterBotAvatarState;
  needsYou?: boolean;
  after?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="mbc-typing" data-matter-bot-typing={needsYou ? "needs-you" : ""}>
      <span className="mbc-typing-face" aria-hidden="true">
        <MatterBotAvatar avatar={bot.avatar} identity={bot.id} state={face} size={28} />
      </span>
      <div className="mbc-typing-body">
        <div className="mbc-typing-line" data-matter-status-scope="">
          {children}
        </div>
        {after}
      </div>
    </div>
  );
}

/** The live phrase: it changes in place and shimmers while `live`. */
export function BotTypingStatus({
  text,
  spoken = text,
  live,
}: {
  text: string;
  /** What a screen reader hears instead of every phrase. */
  spoken?: string;
  live: boolean;
}) {
  return (
    <span className="mbc-typing-text" role="status">
      {/* Read once per phrase; the words that sweep and glide are for the eye. */}
      <span className="sr-only">{spoken}</span>
      <MatterStatusText
        key={live ? "live" : "still"}
        className="mbc-typing-status"
        text={text}
        live={live}
        data-mbc-motion={live ? "shimmer" : undefined}
      />
    </span>
  );
}
