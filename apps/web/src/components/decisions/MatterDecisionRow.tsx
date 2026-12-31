import { decisionHeading } from "./decisionCopy";
import { DecisionVisuals } from "./DecisionVisuals";
import { DecisionPlanActions } from "./DecisionPlanActions";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { MatterDecision, MatterDecisionAction } from "@t3tools/contracts/matterDecisions";
import { useGT } from "gt-react";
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

/** A decision's details and answers, or, once answered, its reply waiting out the Undo window. */
export function MatterDecisionRow({
  item,
  thread,
  environmentId,
  onOpen,
  onAct,
  onAnswer,
  onArchive,
}: {
  item: MatterDecision;
  thread: string;
  environmentId: EnvironmentId;
  onOpen: () => void;
  onAct: (input: DecisionInput) => Promise<boolean>;
  onArchive: () => Promise<boolean>;
  onAnswer: (text: string) => Promise<boolean>;
}) {
  const gt = useGT();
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
        variant="outline"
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
  const heading = decisionHeading(item, gt);
  const excerpt = item.sourceExcerpt.trim();
  const source = [thread, item.meta?.branch].filter(Boolean).join(" · ");
  return (
    <div data-decision-row="" className="min-w-0 text-sm text-foreground">
      {source ? (
        <p data-mbi-note="" className="wrap-anywhere">
          {source}
        </p>
      ) : null}
      {item.contextLine && item.contextLine !== heading && item.contextLine !== excerpt ? (
        <p className="mt-1 text-sm text-muted-foreground wrap-anywhere">{item.contextLine}</p>
      ) : null}
      <DecisionVisuals item={item} environmentId={environmentId} />
      {excerpt && excerpt !== heading ? (
        <div className="my-3 max-h-64 overflow-auto border-l-2 border-border pl-3 whitespace-pre-wrap wrap-anywhere">
          {excerpt}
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
      <div data-mbi-actions="" className="mt-3 flex flex-wrap items-center gap-1.5">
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
                    {!native ? (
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
              ? "flex items-center gap-1.5"
              : "ms-auto flex items-center gap-1.5"
          }
        >
          <Button variant="outline" size="sm" data-decision-open="" onClick={onOpen}>
            {gt`Open chat`}
          </Button>
          {utility("snooze", gt`Snooze 1h`)}
          {utility("unsnooze", gt`Unsnooze`)}
          {!merge ? utility("dismiss", gt`Dismiss`) : null}
          {utility("restore", gt`Restore`)}
        </div>
        {canReply && (custom || picking) ? (
          <div className="ml-auto flex items-center gap-2">
            <Button
              variant="outline"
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
    </div>
  );
}
