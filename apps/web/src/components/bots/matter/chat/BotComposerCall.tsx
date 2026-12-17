import { useGT } from "gt-react";
import { use, type ReactNode } from "react";

import { openThreadVoiceMode, setVoiceModeOpen } from "../../../../island/voiceAssistantStore";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../../../ui/tooltip";
import type { MatterBotTalk } from "../MatterBotTalk";
import { MatterBotChatPresentationCtx } from "./botChatPresentation";

/** Starts Talk, or ends it while it runs: the header's Talk and the composer's call circle. */
export function toggleMatterBotTalk(talk: MatterBotTalk, onStart: () => void) {
  if (talk.active) {
    setVoiceModeOpen(false);
    return;
  }
  if (talk.blocked !== null) return;
  onStart();
  openThreadVoiceMode({
    environmentId: talk.environmentId,
    threadId: talk.threadId,
    title: talk.name,
  });
}

/**
 * The primary circle of a bot chat's composer: Send while there is something to send (`children`),
 * and a call to the bot while the draft is empty. Outside a bot chat it is always `children`.
 */
export function BotComposerPrimary({
  idle,
  children,
}: {
  /** Nothing to send, resume or update, and no send under way. */
  idle: boolean;
  children: ReactNode;
}) {
  const talk = use(MatterBotChatPresentationCtx)?.talk ?? null;
  if (!talk || !idle) return children;
  return <BotComposerCallButton talk={talk} />;
}

function BotComposerCallButton({ talk }: { talk: MatterBotTalk }) {
  const gt = useGT();
  const blocked = talk.blocked !== null && !talk.active;
  const label = talk.active ? gt`End the conversation` : gt`Call ${{ name: talk.name }}`;
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <button
            type="button"
            data-matter-bot-call={talk.active ? "active" : ""}
            className="flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-full bg-foreground text-background"
            aria-label={label}
            aria-disabled={blocked || undefined}
            // Keep the prompt's caret, as Send does.
            onPointerDown={(event) => event.preventDefault()}
            onClick={() => toggleMatterBotTalk(talk, () => undefined)}
          />
        }
      >
        <BotCallIcon />
      </TooltipTrigger>
      <TooltipPopup side="top">{blocked ? talk.blocked : label}</TooltipPopup>
    </Tooltip>
  );
}

/** A filled handset, drawn in the page colour on the ink circle. */
function BotCallIcon() {
  return (
    <svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor" aria-hidden="true">
      <path d="M6.6 10.8a15.2 15.2 0 0 0 6.6 6.6l2.2-2.2a1 1 0 0 1 1-.25 11.4 11.4 0 0 0 3.6.57 1 1 0 0 1 1 1V20a1 1 0 0 1-1 1A17 17 0 0 1 3 4a1 1 0 0 1 1-1h3.5a1 1 0 0 1 1 1c0 1.25.2 2.45.57 3.57a1 1 0 0 1-.25 1z" />
    </svg>
  );
}
