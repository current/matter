import { useGT } from "gt-react";
import { use, type PointerEvent } from "react";

import { MatterBotChatPresentationCtx } from "../bots/matter/chat/botChatPresentation";

import { MatterVoiceModeIcon } from "./MatterComposerParts.matter";
import { Button } from "../ui/button";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { matterOpenComposerTipAnchor } from "./matterComposerTip";

const keepFocus = (event: PointerEvent) => event.preventDefault();

/** Native composer trigger that opens hands-free Voice Mode scoped to the active thread. */
export function ComposerVoiceModeButton(props: {
  readonly disabled?: boolean;
  /** Compact matches the `xs` buttons beside text-field editors. */
  readonly size?: "default" | "compact";
  readonly onOpen: () => void;
}) {
  const gt = useGT();
  const label = gt`Start voice mode`;
  // A bot chat's composer calls the bot from its primary circle instead.
  if (use(MatterBotChatPresentationCtx)) return null;

  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            type="button"
            size={props.size === "compact" ? "icon-xs" : "icon-sm"}
            variant="ghost"
            aria-label={label}
            data-composer-voice-mode=""
            disabled={props.disabled}
            onPointerDown={keepFocus}
            onClick={() => {
              if (!props.disabled) props.onOpen();
            }}
            className="shrink-0"
          >
            <MatterVoiceModeIcon />
          </Button>
        }
      />
      <TooltipPopup side="top" anchor={matterOpenComposerTipAnchor}>{gt`Voice mode`}</TooltipPopup>
    </Tooltip>
  );
}
