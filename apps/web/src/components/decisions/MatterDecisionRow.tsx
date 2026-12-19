import type { MatterDecision, MatterDecisionAction } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { ArrowUpRightIcon, ChevronDownIcon, ChevronRightIcon } from "lucide-react";
import { useState } from "react";
import { Button } from "../ui/button";
import { Textarea } from "../ui/textarea";

export type DecisionInput = Pick<
  MatterDecisionAction,
  "action" | "text" | "optionIds" | "pendingId"
>;
export function MatterDecisionRow({
  item,
  thread,
  selected,
  onSelect,
  onOpen,
  onAct,
  onAnswer,
}: {
  item: MatterDecision;
  thread: string;
  selected: boolean;
  onSelect: () => void;
  onOpen: () => void;
  onAct: (input: DecisionInput) => Promise<boolean>;
  onAnswer: (text: string) => Promise<boolean>;
}) {
  const gt = useGT();
  const [expanded, setExpanded] = useState(false);
  const [preview, setPreview] = useState<string | null>(null);
  const [custom, setCustom] = useState(!!item.failedDraft);
  const [draft, setDraft] = useState(item.failedDraft ?? "");
  const [picking, setPicking] = useState(false);
  const [picked, setPicked] = useState<string[]>([]);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState(false);
  const native = item.source.kind === "user_input";
  const canReply = item.allowedActions.includes(native ? "answer" : "reply");
  const picker = item.options.length > 4 || item.selectionMode === "multi";
  const exact = item.options
    .filter((o) => picked.includes(o.id))
    .map((o) => o.replyText)
    .join("\n");
  const submit = async (input: DecisionInput) => {
    if (sending) return;
    setError(false);
    setSending(true);
    try {
      const ok = await (input.action === "reply" && native
        ? onAnswer(
            input.text ?? item.options.find((o) => o.id === input.optionIds?.[0])?.replyText ?? "",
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
        size="compact"
        variant="ghost"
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
      className="min-w-0 rounded-xl border border-border/70 bg-background px-4 py-3 text-sm transition-colors data-[selected=true]:border-foreground/30 motion-reduce:transition-none"
    >
      <div className="flex items-center justify-between gap-4 text-xs text-muted-foreground">
        <span className="truncate">{thread}</span>
        <Button variant="ghost" size="compact" data-decision-open="" onClick={onOpen}>
          {gt`Open thread`}
          <ArrowUpRightIcon />
        </Button>
      </div>
      <button
        type="button"
        aria-expanded={expanded}
        disabled={!item.sourceExcerpt}
        className="flex w-full items-center gap-1.5 text-left font-medium"
        onClick={() => setExpanded(!expanded)}
      >
        <span className="truncate">{heading}</span>
        {item.sourceExcerpt ? (
          expanded ? (
            <ChevronDownIcon className="size-3.5" />
          ) : (
            <ChevronRightIcon className="size-3.5" />
          )
        ) : null}
      </button>
      {item.contextLine ? (
        <div className="mt-0.5 truncate text-muted-foreground">{item.contextLine}</div>
      ) : null}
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
            aria-label={gt`Custom reply`}
            value={draft}
            maxLength={8000}
            onChange={(e) => setDraft(e.target.value)}
          />
          <div className="flex justify-end gap-2">
            <Button variant="ghost" size="sm" onClick={() => setCustom(false)}>{gt`Cancel`}</Button>
            <Button
              size="sm"
              disabled={!draft.trim() || sending}
              onClick={() => void submit({ action: "reply", text: draft })}
            >{gt`Send`}</Button>
          </div>
        </div>
      ) : null}
      {canReply && picking && !custom ? (
        <div className="mt-3 flex flex-col gap-1.5">
          {item.options.map((o) => (
            <label key={o.id} className="flex items-start gap-2 rounded-md p-1 hover:bg-muted">
              <input
                type={item.selectionMode === "multi" ? "checkbox" : "radio"}
                name={item.id}
                checked={picked.includes(o.id)}
                onChange={(e) =>
                  setPicked(
                    !e.target.checked
                      ? picked.filter((id) => id !== o.id)
                      : item.selectionMode === "multi"
                        ? [...picked, o.id]
                        : [o.id],
                  )
                }
              />
              <span className="wrap-anywhere">{o.label}</span>
            </label>
          ))}
          {exact ? (
            <div className="whitespace-pre-wrap wrap-anywhere text-muted-foreground">{exact}</div>
          ) : null}
        </div>
      ) : null}
      <div className="mt-2 flex flex-wrap items-center gap-1.5">
        {canReply && !custom ? (
          <>
            {picker ? (
              <>
                <Button
                  variant="outline"
                  size="sm"
                  aria-expanded={picking}
                  onClick={() => setPicking(!picking)}
                >
                  {picking ? gt`Cancel` : gt`Choose…`}
                </Button>
                {picking ? (
                  <Button
                    size="sm"
                    disabled={!picked.length || sending}
                    onClick={() => void submit({ action: "reply", optionIds: picked })}
                  >{gt`Send`}</Button>
                ) : null}
              </>
            ) : (
              item.options.map((o, i) => (
                <Button
                  key={o.id}
                  variant="outline"
                  size="sm"
                  data-decision-pick={!native ? i + 1 : undefined}
                  disabled={sending}
                  onMouseEnter={() => setPreview(o.replyText)}
                  onFocus={() => setPreview(o.replyText)}
                  onBlur={() => setPreview(null)}
                  onMouseLeave={() => setPreview(null)}
                  onClick={() => void submit({ action: "reply", optionIds: [o.id] })}
                >
                  <span className="max-w-56 truncate">{o.label}</span>
                  {o.recommended ? gt`Recommended` : null}
                </Button>
              ))
            )}
            {item.freeformAllowed ? (
              <Button
                size="sm"
                variant="ghost"
                onClick={() => setCustom(true)}
              >{gt`Custom reply…`}</Button>
            ) : null}
          </>
        ) : null}
        <div className="ml-auto flex flex-wrap items-center">
          {utility("snooze", gt`Snooze 1h`)}
          {utility("unsnooze", gt`Unsnooze`)}
          {utility("dismiss", gt`Dismiss`)}
          {utility("restore", gt`Restore`)}
        </div>
      </div>
      {preview && !custom ? (
        <div
          role="tooltip"
          className="mt-2 text-xs whitespace-pre-wrap wrap-anywhere text-muted-foreground"
        >
          {preview}
        </div>
      ) : null}
    </article>
  );
}
