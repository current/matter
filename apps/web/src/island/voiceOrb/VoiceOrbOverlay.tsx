import { useGT } from "gt-react";

import { cn } from "~/lib/utils";
import type {
  VoiceExceptionActionId,
  VoiceOverlaySnapshot,
} from "../../../../../matter/voice-assistant/voiceOverlaySnapshot";
import { VoiceEndButton, VoiceExceptionLine, VoiceMuteButton } from "./VoiceControls";
import { VoiceOrb } from "./VoiceOrb";

/** Paused keeps the orb's own colours, faded and still, so it never reads as Muted's grey. */
export const PAUSED_ORB = "opacity-60";

/**
 * Voice Mode away from its chat: the orb with the state, the newest words, Mute and End.
 * A click on the orb or the words opens the chat. Plain data in, callbacks out, so the web
 * page and the desktop's floating panel draw the same thing.
 */
export function VoiceOrbOverlay(props: {
  readonly snapshot: VoiceOverlaySnapshot;
  readonly onOpen: (() => void) | null;
  readonly onToggleMute: () => void;
  readonly onStop?: () => void;
  readonly onEnd: () => void;
  readonly onAction: (id: VoiceExceptionActionId) => void;
  readonly className?: string;
}) {
  const gt = useGT();
  const { snapshot } = props;
  const alerting = snapshot.exception !== null && snapshot.exception.tone !== "neutral";
  const head = (
    <>
      <span className={cn("flex shrink-0", snapshot.paused && PAUSED_ORB)}>
        <VoiceOrb
          style={snapshot.orbStyle}
          state={snapshot.orbState}
          level={snapshot.level}
          still={snapshot.paused}
          connecting={snapshot.connecting ?? false}
          size={44}
        />
      </span>
      <span className="flex min-w-0 flex-1 flex-col text-start">
        <span
          data-voice-label
          role={alerting ? "alert" : "status"}
          aria-live={alerting ? "assertive" : "polite"}
          className="truncate text-xs text-muted-foreground"
        >
          {snapshot.threadTitle ? `${snapshot.label} · ${snapshot.threadTitle}` : snapshot.label}
        </span>
        {snapshot.caption ? (
          <span
            data-voice-caption={snapshot.caption.role}
            // One line, so a caption that grows never changes the card's height.
            className={cn(
              "truncate text-sm leading-snug",
              snapshot.caption.role === "user" ? "text-muted-foreground" : "text-foreground",
            )}
          >
            {snapshot.caption.text}
          </span>
        ) : null}
      </span>
    </>
  );
  return (
    <div
      data-voice-overlay
      data-voice-orb-state={snapshot.orbState}
      className={cn(
        "pointer-events-auto flex w-[min(26rem,calc(100vw-2rem))] flex-col gap-2 rounded-3xl border border-border bg-popover p-2.5 text-popover-foreground shadow-lg",
        // Fades in, so the card never shows an empty slot while its orb's first frame draws.
        "transition-[opacity,translate] duration-200 ease-out starting:translate-y-1 starting:opacity-0 motion-reduce:transition-none",
        props.className,
      )}
    >
      <div className="flex min-w-0 items-center gap-2.5">
        {props.onOpen ? (
          <button
            type="button"
            aria-label={gt`Open the Voice Mode chat`}
            onClick={props.onOpen}
            className="flex min-w-0 flex-1 cursor-pointer items-center gap-2.5 rounded-2xl outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
          >
            {head}
          </button>
        ) : (
          <div className="flex min-w-0 flex-1 items-center gap-2.5">{head}</div>
        )}
        {snapshot.orbState === "speaking" && props.onStop ? (
          <button
            type="button"
            className="h-9 shrink-0 cursor-pointer rounded-full bg-foreground/8 px-3 text-xs font-medium outline-none hover:bg-foreground/14 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
            onClick={props.onStop}
          >{gt({ context: "verb, stops the spoken reply" })`Interrupt`}</button>
        ) : null}
        {snapshot.canMute ? (
          <VoiceMuteButton
            muted={snapshot.muted}
            onToggle={props.onToggleMute}
            className="size-9"
          />
        ) : null}
        <VoiceEndButton onEnd={props.onEnd} className="size-9" />
      </div>
      {snapshot.exception ? (
        <VoiceExceptionLine
          exception={snapshot.exception}
          compact
          className="ps-1"
          onAction={() =>
            snapshot.exception?.action && props.onAction(snapshot.exception.action.id)
          }
        />
      ) : null}
    </div>
  );
}
