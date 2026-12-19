import { DecisionMeta, DecisionVisuals } from "./DecisionVisuals";
import { DecisionPlanActions } from "./DecisionPlanActions";
import type { EnvironmentId, MatterDecision, MatterDecisionAction } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { ArrowUpRightIcon, ChevronDownIcon, ChevronRightIcon } from "lucide-react";
import { useState } from "react";
import { Button } from "../ui/button";
import { Checkbox } from "../ui/checkbox";
import { Radio, RadioGroup } from "../ui/radio-group";
import { Tooltip, TooltipTrigger, TooltipPopup } from "../ui/tooltip";
import { Textarea } from "../ui/textarea";

export type DecisionInput = Pick<
  MatterDecisionAction,
  "action" | "text" | "optionIds" | "pendingId"
>;
export function MatterDecisionRow({
  item,
  thread,
  environmentId,
  selected,
  onSelect,
  onOpen,
  onAct,
  onAnswer,
  onArchive,
}: {
  item: MatterDecision;
  thread: string;
  environmentId: EnvironmentId;
  selected: boolean;
  onSelect: () => void;
  onOpen: () => void;
  onAct: (input: DecisionInput) => Promise<boolean>;
  onArchive: () => Promise<boolean>;
  onAnswer: (text: string) => Promise<boolean>;
}) {
  const gt = useGT();
  const [expanded, setExpanded] = useState(false);
  const [custom, setCustom] = useState(!!item.failedDraft);
  const [draft, setDraft] = useState(item.failedDraft ?? "");
  const [picking, setPicking] = useState(false);
  const [picked, setPicked] = useState<string[]>([]);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState(false);
  const merge = item.source.kind === "merge_settle";
  const native = item.source.kind === "user_input";
  const canReply = item.allowedActions.includes(native ? "answer" : "reply");
  const picker = item.options.length > 4 || item.selectionMode === "multi";
  const exact = item.options
    .filter((o) => picked.includes(o.id))
    .map((o) => o.replyText)
    .join("\n");
  const submit = async (input: DecisionInput | { action: "archive" }) => {
    if (sending) return;
    setError(false);
    setSending(true);
    try {
      const ok = await (input.action === "archive"
        ? onArchive()
        : input.action === "reply" && native
          ? onAnswer(
              input.text ??
                item.options.find((o) => o.id === input.optionIds?.[0])?.replyText ??
                "",
            )
          : onAct(input));
      setError(!ok);
    } catch {
      setError(true);
    }
    setSending(false);
  };
  const utility = (action: MatterDecisionAction["action"], label: string) =>
    item.allowedActions.includes(action) ? (
      <Button
        size="sm"
        variant="ghost-muted"
        disabled={sending}
        data-decision-action={action}
        onClick={() =>
          void submit({
            action,
            ...(item.pendingDispatch ? { pendingId: item.pendingDispatch.id } : {}),
          })
        }
      >
        {label}
      </Button>
    ) : null;
  const pending = item.pendingDispatch;
  if (pending)
    return (
      <div
        role="status"
        className="flex flex-wrap items-center gap-2 rounded-lg bg-muted px-3 py-2 text-sm"
      >
        <span className="min-w-0 flex-1 truncate">
          {error ? gt`Already handled` : gt`Sending reply to ${{ thread }}`}
        </span>
        {utility("undo", gt`Undo`)}
        {utility("send_now", gt`Send now`)}
      </div>
    );
  const inlineActions = canReply || (merge && item.allowedActions.includes("dismiss"));
  const open = (
    <Button
      variant={inlineActions ? "ghost-muted" : "outline"}
      size="sm"
      data-decision-open=""
      onClick={onOpen}
    >
      {gt`Open thread`}
      <ArrowUpRightIcon />
    </Button>
  );
  const multi = item.selectionMode === "multi";
  const choices =
    picking &&
    item.options.map((o) => (
      <label key={o.id} className="flex items-center gap-2 rounded-md p-1 hover:bg-muted">
        {multi ? (
          <Checkbox
            variant="contrast"
            checked={picked.includes(o.id)}
            onCheckedChange={(checked) =>
              setPicked(checked ? [...picked, o.id] : picked.filter((id) => id !== o.id))
            }
          />
        ) : (
          <Radio value={o.id} />
        )}
        <span className="wrap-anywhere">{o.label}</span>
        {o.recommended ? (
          <span className="shrink-0 rounded-full bg-primary/10 px-1.5 py-0.5 text-3xs font-medium text-primary dark:bg-primary/20 dark:text-foreground">{gt`Recommended`}</span>
        ) : null}
      </label>
    ));
  const heading =
    item.source.kind === "merge_settle"
      ? gt`Pull request #${{ number: item.sourceAnchor }} merged`
      : item.source.kind === "secret_request"
        ? gt`Private input needed`
        : item.source.kind === "link_request"
          ? gt`Link computer`
          : item.source.kind === "failed_run"
            ? gt`Run failed`
            : item.source.kind === "proposed_plan"
              ? gt`Review plan`
              : item.source.kind === "approval"
                ? gt`Approval required`
                : item.source.kind === "orchestrate_wait"
                  ? gt`Decision needed`
                  : item.headline;
  return (
    <article
      data-decision-row=""
      data-selected={selected}
      onFocus={onSelect}
      onPointerDown={onSelect}
      className="min-w-0 rounded-xl border border-border/70 bg-card px-4 py-3 text-sm text-foreground data-[selected=true]:border-foreground/30"
    >
      <div className="mb-1.5 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
        <span
          className={
            item.urgency === "blocking"
              ? "size-1.5 shrink-0 rounded-full bg-warning"
              : "size-1.5 shrink-0 rounded-full border border-muted-foreground/60"
          }
          role="img"
          aria-label={item.urgency === "blocking" ? gt`Blocking` : gt`Optional`}
        />
        <DecisionMeta item={item} thread={thread} open={open} />
        {item.snoozedUntil ? (
          <span className="basis-full">{gt`Snoozed until ${{ time: new Date(item.snoozedUntil).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) }}`}</span>
        ) : item.dismissed ? (
          <span className="basis-full">{gt`Dismissed`}</span>
        ) : null}
      </div>
      <button
        type="button"
        aria-expanded={expanded}
        disabled={!item.sourceExcerpt}
        className="flex w-full items-center gap-1.5 text-left font-medium text-foreground"
        onClick={() => setExpanded(!expanded)}
      >
        <span className="wrap-anywhere">{heading}</span>
        {item.sourceExcerpt ? (
          expanded ? (
            <ChevronDownIcon className="size-3.5" />
          ) : (
            <ChevronRightIcon className="size-3.5" />
          )
        ) : null}
      </button>
      {item.contextLine && item.contextLine !== heading ? (
        <p className="mt-1 text-sm text-muted-foreground wrap-anywhere">{item.contextLine}</p>
      ) : null}
      <DecisionVisuals item={item} environmentId={environmentId} />
      {expanded ? (
        <div className="my-3 max-h-64 overflow-auto border-l-2 border-border pl-3 whitespace-pre-wrap wrap-anywhere">
          {item.sourceExcerpt}
        </div>
      ) : null}
      {item.failedDraft ? (
        <p
          role="alert"
          className="mt-2 text-destructive"
        >{gt`Could not send. Review your reply and try again.`}</p>
      ) : null}
      {error ? (
        <p
          role="alert"
          className="mt-2 text-destructive"
        >{gt`Already handled or unavailable. Refresh and try again.`}</p>
      ) : null}
      {canReply && custom ? (
        <div className="mt-3 flex flex-col gap-2">
          <Textarea
            aria-label={gt`Steer instead…`}
            autoFocus={!item.failedDraft}
            value={draft}
            maxLength={8000}
            onChange={(e) => setDraft(e.target.value)}
          />
        </div>
      ) : null}
      {canReply && picking && !custom ? (
        <div className="mt-3 flex flex-col gap-1.5">
          {multi ? (
            choices
          ) : (
            <RadioGroup
              aria-label={heading}
              value={picked[0] ?? null}
              onValueChange={(value) => setPicked([String(value)])}
            >
              {choices}
            </RadioGroup>
          )}
          {exact ? (
            <div className="mt-1 border-t border-border/70 pt-2">
              <div className="mb-1 text-xs font-medium text-muted-foreground">{gt`Will send:`}</div>
              <div className="whitespace-pre-wrap wrap-anywhere">{exact}</div>
            </div>
          ) : null}
        </div>
      ) : null}
      <div className="mt-2 flex flex-wrap items-center gap-1.5">
        {item.source.kind === "proposed_plan" &&
        item.planPreview &&
        item.allowedActions.includes("snooze") ? (
          <DecisionPlanActions
            item={item}
            environmentId={environmentId}
            planId={item.planPreview.planId}
          />
        ) : null}

        {merge && item.allowedActions.includes("dismiss") ? (
          <>
            <Button
              size="sm"
              variant="outline"
              disabled={sending}
              onClick={() => void submit({ action: "archive" })}
            >{gt`Settle`}</Button>
            <Button
              size="sm"
              variant="outline"
              disabled={sending}
              onClick={() => void submit({ action: "dismiss" })}
            >{gt`Keep open`}</Button>
          </>
        ) : null}
        {canReply && !custom && !picking ? (
          <>
            {picker ? (
              <Button
                variant="outline"
                size="sm"
                aria-expanded={picking}
                onClick={() => setPicking(true)}
              >{gt`Choose…`}</Button>
            ) : (
              item.options.map((o, i) => (
                <Tooltip key={o.id}>
                  <TooltipTrigger
                    render={
                      <Button
                        variant="outline"
                        size="sm-multiline"
                        className="max-w-full"
                        data-decision-pick={!native ? i + 1 : undefined}
                        disabled={sending}
                        onClick={() => void submit({ action: "reply", optionIds: [o.id] })}
                      />
                    }
                  >
                    {selected && !native ? (
                      <kbd
                        aria-hidden
                        className="shrink-0 rounded border border-border bg-muted px-1 font-mono text-2xs text-muted-foreground"
                      >
                        {i + 1}
                      </kbd>
                    ) : null}
                    <span className="min-w-0 text-left wrap-anywhere">{o.label}</span>
                    {o.recommended ? (
                      <span className="shrink-0 rounded-full bg-primary/10 px-1.5 py-0.5 text-3xs font-medium text-primary dark:bg-primary/20 dark:text-foreground">{gt`Recommended`}</span>
                    ) : null}
                  </TooltipTrigger>
                  <TooltipPopup role="tooltip" side="bottom">
                    <span className="whitespace-pre-wrap wrap-anywhere">{o.replyText}</span>
                  </TooltipPopup>
                </Tooltip>
              ))
            )}
            {item.freeformAllowed ? (
              <Button
                size="sm"
                variant="secondary"
                onClick={() => setCustom(true)}
              >{gt`Steer instead…`}</Button>
            ) : null}
          </>
        ) : null}
        <div
          className={
            canReply && (custom || picking)
              ? "-ms-2 flex items-center"
              : "ms-auto flex items-center"
          }
        >
          {utility("snooze", gt`Snooze 1h`)}
          {utility("unsnooze", gt`Unsnooze`)}
          {!merge ? utility("dismiss", gt`Dismiss`) : null}
          {utility("restore", gt`Restore`)}
        </div>
        {canReply && (custom || picking) ? (
          <div className="ml-auto flex items-center gap-2">
            <Button
              variant="ghost-muted"
              size="sm"
              onClick={() => {
                setCustom(false);
                setPicking(false);
              }}
            >{gt`Cancel`}</Button>
            <Button
              size="sm"
              disabled={sending || (custom ? !draft.trim() : !picked.length)}
              onClick={() =>
                void submit(
                  custom
                    ? { action: "reply", text: draft }
                    : { action: "reply", optionIds: picked },
                )
              }
            >{gt`Send`}</Button>
          </div>
        ) : null}
      </div>
    </article>
  );
}
