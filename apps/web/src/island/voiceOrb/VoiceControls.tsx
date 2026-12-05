import { useGT } from "gt-react";
import { MicIcon, MicOffIcon, XIcon } from "lucide-react";

import { cn } from "~/lib/utils";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../../components/ui/tooltip";
import type { VoiceException } from "../../../../../matter/voice-assistant/voiceOverlaySnapshot";

const circle =
  "flex shrink-0 cursor-pointer items-center justify-center rounded-full outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset disabled:pointer-events-none disabled:opacity-50";

/**
 * Mute as ChatGPT draws it: a quiet filled circle, red while the mic is off. The same circle in
 * the composer and on the card, so it never reads as the composer's Dictate.
 */
export function VoiceMuteButton(props: {
  readonly muted: boolean;
  readonly disabled?: boolean;
  readonly onToggle: () => void;
  readonly className?: string;
}) {
  const gt = useGT();
  const label = props.muted
    ? gt({ context: "verb, microphone" })`Unmute`
    : gt({ context: "verb, microphone" })`Mute`;
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <button
            type="button"
            data-voice-mute
            aria-label={label}
            aria-pressed={props.muted}
            disabled={props.disabled}
            onClick={props.onToggle}
            className={cn(
              circle,
              "[&_svg]:size-4",
              // Beats the composer's pressed-toggle fill, which would grey the muted state out.
              props.muted
                ? "bg-destructive! text-white! hover:bg-destructive/90!"
                : "bg-foreground/8! text-foreground! hover:bg-foreground/14!",
              props.className,
            )}
          />
        }
      >
        {props.muted ? <MicOffIcon /> : <MicIcon />}
      </TooltipTrigger>
      <TooltipPopup side="top">{label}</TooltipPopup>
    </Tooltip>
  );
}

export function VoiceEndButton(props: { readonly onEnd: () => void; readonly className?: string }) {
  const gt = useGT();
  const label = gt({ context: "verb, ends Voice Mode" })`End Voice Mode`;
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <button
            type="button"
            data-voice-end
            aria-label={label}
            onClick={props.onEnd}
            className={cn(
              circle,
              "bg-foreground text-background hover:bg-foreground/85 [&_svg]:size-4",
              props.className,
            )}
          />
        }
      >
        <XIcon />
      </TooltipTrigger>
      <TooltipPopup side="top">{label}</TooltipPopup>
    </Tooltip>
  );
}

/** The one line a state that needs you adds: what happened, and the button that answers it. */
export function VoiceExceptionLine(props: {
  readonly exception: VoiceException;
  readonly onAction: () => void;
  /** One line, the whole text in its tooltip: where the line's room is fixed. */
  readonly singleLine?: boolean;
  readonly className?: string;
}) {
  const { exception } = props;
  return (
    <div
      data-voice-exception={exception.tone}
      role={exception.tone === "neutral" ? "status" : "alert"}
      className={cn("flex min-w-0 items-center gap-2 text-sm", props.className)}
    >
      <span
        aria-hidden
        className={cn(
          "size-1.5 shrink-0 rounded-full",
          exception.tone === "danger" && "bg-destructive",
          exception.tone === "warning" && "bg-warning",
          exception.tone === "neutral" && "bg-muted-foreground",
        )}
      />
      <p
        title={props.singleLine ? exception.text : undefined}
        className={cn(
          "min-w-0 flex-1 text-foreground",
          props.singleLine ? "truncate" : "line-clamp-2",
        )}
      >
        {exception.text}
      </p>
      {exception.action ? (
        <button
          type="button"
          onClick={props.onAction}
          className={cn(
            "h-7 shrink-0 cursor-pointer rounded-full px-3 text-xs font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
            exception.tone === "neutral"
              ? "bg-muted text-foreground hover:bg-accent"
              : "bg-foreground text-background hover:bg-foreground/85",
          )}
        >
          {exception.action.label}
        </button>
      ) : null}
    </div>
  );
}
