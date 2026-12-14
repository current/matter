import { useGT } from "gt-react";
import { HandIcon } from "lucide-react";
import { use } from "react";

import { formatShortTimestamp } from "../../../../timestampFormat";
import { TimelineSystemDivider } from "../../../chat/TimelineSystemDivider";
import { TimelineRowCtx, type TimelineRow } from "../../../chat/timelineRowContext";
import { MatterBotChatPresentationCtx } from "../chat/botChatPresentation";

const NOTE_PREFIX = "[computer] ";
const SIGNED_IN = /^\[computer\] The user signed in to (.+) and gave control back\.$/;

/** The host's note to a bot that the user gave its computer back (`MatterBotService.computerSignedIn`). */
export function isMatterBotComputerNote(message: { readonly id: string; readonly text: string }) {
  return message.id.startsWith("matter-bot:") && message.text.startsWith(NOTE_PREFIX);
}

/**
 * Where control of the bot's computer came back, as a receipt line in its chat rather than a
 * message from the user: "You signed in to bank.com on Rex’s computer and gave control back".
 */
export function MatterBotComputerReceipt({
  row,
}: {
  readonly row: Extract<TimelineRow, { kind: "message" }>;
}) {
  const gt = useGT();
  const ctx = use(TimelineRowCtx);
  const name = use(MatterBotChatPresentationCtx)?.bot.name;
  const site = SIGNED_IN.exec(row.message.text)?.[1];
  // A note worded some other way still reads as the host's line, without its tag.
  const label = !site
    ? row.message.text.slice(NOTE_PREFIX.length)
    : name
      ? gt`You signed in to ${{ site }} on ${{ name }}’s computer and gave control back`
      : gt`You signed in to ${{ site }} and gave control back`;
  return (
    <div data-matter-bot-computer-receipt="">
      <TimelineSystemDivider
        label={label}
        icon={HandIcon}
        detail={formatShortTimestamp(row.message.createdAt, ctx.timestampFormat) || null}
      />
    </div>
  );
}
