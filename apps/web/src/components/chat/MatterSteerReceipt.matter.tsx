import { PROVIDER_DISPLAY_NAMES } from "@t3tools/contracts/model";
import type { SteerReceipt } from "@t3tools/client-runtime/matter/steer-receipt";
import type { TimestampFormat } from "@t3tools/contracts/settings";
import { useGT, useMessages } from "gt-react";
import { use } from "react";
import { cn } from "~/lib/utils";
import { useQuietThreadShell } from "../../state/entities";
import { useEnvironmentProviders } from "../../state/environments";
import { formatChatTimestampTooltip, formatShortTimestamp } from "../../timestampFormat";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { MatterBotChatPresentationCtx } from "../bots/matter/chat/botChatPresentation";
import { TimelineRowCtx, type TimelineRow } from "./timelineRowContext";

export function isSteerNotDelivered(row: Extract<TimelineRow, { kind: "message" }>): boolean {
  return row.steer != null && row.steer !== "earlier" && row.steer.kind === "not-delivered";
}

function formatSteerReceiptTime(atMs: number, timestampFormat: TimestampFormat): string {
  const at = new Date(atMs);
  const today = at.toDateString() === new Date().toDateString();
  if (today) {
    return formatShortTimestamp(at.toISOString(), timestampFormat);
  }
  return at.toLocaleTimeString([], {
    weekday: "short",
    hour: "numeric",
    minute: "2-digit",
    ...(timestampFormat === "locale" ? {} : { hour12: timestampFormat === "12-hour" }),
  });
}

export function MatterSteerReceipt({
  row,
  inline = false,
}: {
  readonly row: Extract<TimelineRow, { kind: "message" }>;
  readonly inline?: boolean;
}) {
  const botChat = use(MatterBotChatPresentationCtx) !== null;
  const steer = row.steer;
  if (botChat || steer == null) return null;
  return <MatterSteerReceiptInner row={row} steer={steer} inline={inline} />;
}

function MatterSteerReceiptInner({
  row,
  steer,
  inline,
}: {
  readonly row: Extract<TimelineRow, { kind: "message" }>;
  readonly steer: SteerReceipt | "earlier";
  readonly inline: boolean;
}) {
  const ctx = use(TimelineRowCtx);
  const gt = useGT();
  const m = useMessages();
  const providers = useEnvironmentProviders().get(ctx.activeThreadEnvironmentId);
  const shell = useQuietThreadShell(ctx.threadRef);
  const runInstanceId =
    row.message.runId != null
      ? ctx.runs.find((run) => run.id === row.message.runId)?.providerInstanceId
      : undefined;
  const instanceId = runInstanceId ?? shell?.modelSelection.instanceId;
  const agentDriver = providers?.find((provider) => provider.instanceId === instanceId)?.driver;
  const agentName =
    agentDriver === undefined ? null : (PROVIDER_DISPLAY_NAMES[agentDriver] ?? null);

  const label = gt({ context: "noun, a message that steers the running turn" })`Steer`;
  const status =
    steer === "earlier"
      ? null
      : steer.kind === "delivered"
        ? gt({ context: "steer receipt: the running turn has the message" })`Delivered`
        : steer.kind === "read"
          ? agentName === null
            ? gt({ context: "steer receipt: the agent read the message; its time follows" })`Seen`
            : gt({
                context: "steer receipt: the named agent read the message; its time follows",
              })`Seen by ${{ agent: agentName }}`
          : steer.kind === "not-delivered"
            ? gt({
                context: "steer receipt: Stop ended the turn before the agent read it",
              })`Not Delivered`
            : gt({
                context:
                  "steer receipt: the turn ended before the agent read it, so it started a new one",
              })`Sent as New Turn`;
  const time =
    steer !== "earlier" && steer.kind === "read"
      ? formatSteerReceiptTime(steer.atMs, ctx.timestampFormat)
      : null;
  const failed = steer !== "earlier" && steer.kind === "not-delivered";
  const intent = row.message.inputIntent ?? "steer";
  const isPending = row.projectedItem?.item.status === "pending";
  const tooltip =
    steer !== "earlier" && steer.kind === "read"
      ? formatChatTimestampTooltip(new Date(steer.atMs).toISOString(), ctx.timestampFormat, m)
      : steer !== "earlier" && steer.kind === "delivered" && isPending
        ? gt`Waiting for the agent to read this. It reads steers between steps, after a running command finishes.`
        : intent === "promoted_queued_to_steer"
          ? gt`Originally queued, then promoted to steer the active turn`
          : gt`Steered the active turn`;

  return (
    <SharedTooltipTrigger
      render={
        <div
          className={cn(
            "flex items-center justify-end text-xs leading-none text-muted-foreground tabular-nums",
            !inline && "me-1",
          )}
          data-user-message-intent={intent}
          data-matter-steer-receipt={steer === "earlier" ? "earlier" : steer.kind}
          data-grouped-next={row.groupedWithNext ? "" : undefined}
        />
      }
      label={tooltip}
    >
      <span key={`${label}|${status ?? ""}|${time ?? ""}`} data-matter-steer-receipt-text="">
        {status === null ? label : `${label} · `}
        {status === null ? null : (
          <span className={cn("font-semibold", failed && "text-destructive")}>{status}</span>
        )}
        {time === null ? null : ` ${time}`}
      </span>
    </SharedTooltipTrigger>
  );
}
