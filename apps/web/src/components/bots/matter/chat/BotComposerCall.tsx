import { useGT } from "gt-react";
import { use, type ReactNode } from "react";

import { MatterVoiceModeIcon } from "../../../chat/MatterComposerParts.matter";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../../../ui/tooltip";
import type { MatterBotTalk } from "../MatterBotTalk";
import { MatterBotChatPresentationCtx } from "./botChatPresentation";

/** Starts Talk, or ends it while it runs: the header's Talk and the composer's call circle. */
export function toggleMatterBotTalk(talk: MatterBotTalk, onStart: () => void) {
  if (talk.active) {
    void import("../../../../island/voiceAssistantStore").then((m) => m.setVoiceModeOpen(false));
    return;
  }
  if (talk.blocked !== null) return;
  onStart();
  void import("../../../../island/voiceAssistantStore").then((m) =>
    m.openThreadVoiceMode({
      environmentId: talk.environmentId,
      threadId: talk.threadId,
      title: talk.name,
    }),
  );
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
  if (!talk) return children;
  return (
    <span data-bot-primary="">
      <span inert={!idle}>
        <BotComposerCallButton talk={talk} />
      </span>
      <span inert={idle}>{children}</span>
    </span>
  );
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
        <MatterVoiceModeIcon />
      </TooltipTrigger>
      <TooltipPopup side="top">{blocked ? talk.blocked : label}</TooltipPopup>
    </Tooltip>
  );
}
