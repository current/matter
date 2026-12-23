import { randomUUID } from "../../lib/utils";
import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { useEnvironments } from "../../state/environments";
import { useThreadActions } from "../../hooks/useThreadActions";
import { dismissMergeSettlePrompt } from "../chat/MatterMergeSettlePrompt.matter";
import { useEnvironmentsWithScope } from "../../state/session";
import {
  AuthOrchestrationOperateScope,
  type EnvironmentId,
  type MatterDecision,
  MessageId,
} from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import { AsyncResult } from "effect/reactivity";
import { useGT } from "gt-react";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { threadEnvironment } from "../../state/threads";
import { useOrchestrationCommand } from "../../state/use-orchestration-command";
import { buildThreadRouteParams } from "../../threadRoutes";
import { useBotInbox } from "../bots/matter/inbox/botInbox";
import { botInboxItemTitle } from "../bots/matter/inbox/MatterBotInbox";
import { requestMatterMessageReveal } from "../chat/matterMessageReply.matter";
import {
  parentsWithNeedsChild,
  indexChildrenByParent,
} from "../sidebar/matter/matterFinalSidebar.logic";
import { useMatterInboxProjectFilter } from "../sidebar/matter/matterSidebarStore";
import { needsYouRows } from "../sidebar/matter/matterTimelineSidebar.logic";
import { useMatterSidebarModel } from "../sidebar/matter/useMatterSidebarModel";
import { Button } from "../ui/button";
import { actOnDecision, useDecisionHosts } from "./decisionHosts";
import { DecisionDraft, DecisionTag, draftPreview } from "./DecisionVisuals";
import { RelativeTime } from "../RelativeTime";
import { MatterDecisionRow, type DecisionInput } from "./MatterDecisionRow";

export function useDecisionKeys() {
  const root = useRef<HTMLDivElement>(null);
  const key = useEffectEvent((event: KeyboardEvent) => {
    if (
      event.defaultPrevented ||
      event.isComposing ||
      event.repeat ||
      event.ctrlKey ||
      event.metaKey ||
      event.altKey ||
      event.shiftKey ||
      Array.from(
        document.querySelectorAll(
          '[role="dialog"],[role="alertdialog"],[role="menu"],[role="listbox"]',
        ),
      ).some((element) => element.checkVisibility()) ||
      (event.target instanceof Element &&
        event.target.closest('input,textarea,select,[contenteditable=true],[role="textbox"]'))
    )
      return;
    const rows = Array.from(
      root.current?.querySelectorAll<HTMLElement>("[data-decision-row]") ?? [],
    );
    const i = rows.findIndex((row) => row.dataset.selected === "true");
    const row = rows[i];
    if (!row) return;
    const k = event.key.toLowerCase();
    if (k === "j" || k === "k") {
      const next = rows[i + (k === "j" ? 1 : -1)];
      next
        ?.querySelector<HTMLButtonElement>("[data-decision-open]")
        ?.focus({ preventScroll: true });
      next?.scrollIntoView({ block: "nearest" });
    } else {
      const selector =
        k === "e"
          ? "[data-decision-open]"
          : k === "s"
            ? '[data-decision-action="snooze"]'
            : /^[1-4]$/.test(k)
              ? `[data-decision-pick="${k}"]`
              : null;
      if (!selector) return;
      row.querySelector<HTMLButtonElement>(selector)?.click();
    }
    event.preventDefault();
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- triage keys are scoped to the mounted inbox
  useEffect(() => {
    const listener = (e: KeyboardEvent) => key(e);
    window.addEventListener("keydown", listener);
    return () => window.removeEventListener("keydown", listener);
  }, []);
  return root;
}
export function MatterDecisionInbox({ later }: { later: boolean }) {
  const gt = useGT();
  const model = useMatterSidebarModel();
  const [filter, setFilter] = useMatterInboxProjectFilter();
  const navigate = useNavigate();
  const respond = useOrchestrationCommand(threadEnvironment.respondToUserInput);
  const hosts = useDecisionHosts();
  const writable = useEnvironmentsWithScope(hosts, AuthOrchestrationOperateScope);
  const { settleThread } = useThreadActions();
  const { environments } = useEnvironments();
  const unavailable = environments.filter(({ environmentId, connection }) => {
    const host = hosts.find((h) => h.environmentId === environmentId);
    if (host) return host.status === "unavailable" || host.status === "outdated";
    return (
      ["error", "offline", "unsupported", "reconnecting"].includes(connection.phase) &&
      !connection.awaitingApproval &&
      model.items.some((t) => t.ref.environmentId === environmentId)
    );
  });
  const bots = useBotInbox(model.nowMs);
  const [focus, setFocus] = useState<string | null>(null);
  const root = useDecisionKeys();
  const index = new Map([...model.items, ...model.children].map((t) => [t.key, t]));
  const project = model.projects.find((p) => p.key === filter);
  const covered = new Set<string>();
  const decisions = hosts
    .flatMap((host) =>
      host.status !== "ready"
        ? []
        : (host.snapshot?.decisions ?? []).flatMap((item) => {
            const environmentId = host.environmentId;
            const target = index.get(
              scopedThreadKey(scopeThreadRef(environmentId, item.targetThreadId)),
            );
            const parent =
              index.get(scopedThreadKey(scopeThreadRef(environmentId, item.rootThreadId))) ??
              target;
            if (!parent || parent.botId) return [];
            if (item.urgency === "blocking" && item.source.kind !== "merge_settle")
              covered.add(parent.key);
            if (project && project.key !== parent.projectKey && !item.pendingDispatch) return [];
            if (!item.pendingDispatch && later !== !!(item.snoozedUntil || item.dismissed))
              return [];
            return [
              {
                item,
                review: [
                  "proposed_plan",
                  "approval",
                  "merge_settle",
                  "email_draft",
                  "message_draft",
                ].includes(item.source.kind),
                optional: item.urgency === "optional",
                stale:
                  item.urgency === "optional" &&
                  !item.failedDraft &&
                  !later &&
                  model.nowMs - Date.parse(item.createdAt) > 86_400_000,
                pending: !!item.pendingDispatch,
                environmentId,
                key: environmentId + "/" + item.id,
                thread: [
                  item.meta?.projectName ?? parent.projectName,
                  parent.title,
                  target !== parent ? target?.title : null,
                ]
                  .filter(Boolean)
                  .join(" · "),
              },
            ];
          }),
    )
    .sort(
      (a, b) =>
        Number(!!b.item.pendingDispatch) - Number(!!a.item.pendingDispatch) ||
        Number(a.item.urgency === "optional") - Number(b.item.urgency === "optional") ||
        b.item.updatedAt.localeCompare(a.item.updatedAt),
    );
  const waiting = later
    ? []
    : needsYouRows(
        model.items,
        parentsWithNeedsChild(indexChildrenByParent(model.children)),
      ).filter((t) => !covered.has(t.key) && (!project || project.key === t.projectKey));
  const botItems = project ? [] : bots.items.filter((b) => later === !!b.snoozedUntil);
  const act = async ({ environmentId, item }: (typeof decisions)[number], input: DecisionInput) => {
    const ok = await actOnDecision(environmentId, item.id, {
      ...input,
      revision: item.revision,
      actionId: randomUUID(),
    });
    if (
      ok &&
      item.source.kind === "merge_settle" &&
      (input.action === "dismiss" || input.action === "restore")
    ) {
      dismissMergeSettlePrompt(
        scopedThreadKey(scopeThreadRef(environmentId, item.targetThreadId)),
        Number(item.sourceAnchor),
        input.action === "dismiss",
      );
    }
    return ok;
  };
  const entries = [
    ...decisions.map((row) => ({ ...row, kind: "decision" as const })),
    ...waiting.map((t) => ({
      kind: "thread" as const,
      t,
      review: t.needsKind === "approval",
      optional: false,
      stale: false,
      pending: false,
    })),
    ...botItems.map((b) => ({
      kind: "bot" as const,
      b,
      review: b.kind === "approval" || (b.kind === "card" && !!draftPreview(b.card)),
      optional: false,
      stale: false,
      pending: false,
    })),
  ].sort(
    (a, b) =>
      Number(b.pending) - Number(a.pending) ||
      Number(a.optional) - Number(b.optional) ||
      Number(a.stale) - Number(b.stale),
  );
  const [tab, setTab] = useState<"all" | "blocking" | "reviews" | "optional">("all");
  const [showOlder, setShowOlder] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [failed, setFailed] = useState(false);
  const active = entries.filter((entry) => !entry.pending);
  const tabs = [
    ["all", gt`All`, active.length],
    ["blocking", gt`Blocking`, active.filter((entry) => !entry.optional).length],
    ["reviews", gt`Reviews`, active.filter((entry) => entry.review).length],
    ["optional", gt`Optional`, active.filter((entry) => entry.optional).length],
  ] as const;
  const showTabs = !later && active.length > 0;
  const current = showTabs && tabs.some(([id, , count]) => id === tab && count) ? tab : "all";
  const filtered = entries.filter(
    (entry) =>
      entry.pending ||
      current === "all" ||
      (current === "reviews"
        ? entry.review
        : current === "optional"
          ? entry.optional
          : !entry.optional),
  );
  const staleCount = filtered.filter((entry) => entry.stale && !entry.pending).length;
  const rows = filtered.filter(
    (entry) => entry.pending || !entry.stale || showOlder || current === "optional",
  );
  const selected =
    rows.find((r) => r.kind === "decision" && r.key === focus && !r.pending) ??
    rows.find((r) => r.kind === "decision" && !r.pending);
  const clearable = decisions.filter(
    (row) =>
      !later &&
      row.optional &&
      !row.pending &&
      writable.has(row.environmentId) &&
      row.item.allowedActions.includes("dismiss"),
  );
  const [cleared, setCleared] = useState<typeof decisions>([]);
  const clear = async (action: "dismiss" | "restore") => {
    const batch = action === "dismiss" ? clearable : cleared;
    setClearing(true);
    const results = await Promise.allSettled(batch.map((row) => act(row, { action })));
    setCleared(
      batch.filter((_, i) => {
        const result = results[i];
        const success = result?.status === "fulfilled" && result.value;
        return action === "dismiss" ? success : !success;
      }),
    );
    setFailed(results.some((r) => r.status === "rejected" || !r.value));
    setClearing(false);
    setTab("all");
  };
  const open = (environmentId: EnvironmentId, item: MatterDecision) => {
    const ref = scopeThreadRef(environmentId, item.targetThreadId);
    if (item.source.kind !== "merge_settle")
      requestMatterMessageReveal({ ...ref, messageId: MessageId.make(item.sourceAnchor) });
    void navigate({ to: "/$environmentId/$threadId", params: buildThreadRouteParams(ref) });
  };
  return (
    <div className="h-full min-h-0 overflow-y-auto scrollbar-gutter-both">
      <div ref={root} className="mx-auto flex max-w-3xl flex-col gap-3 px-5 py-6">
        {project ? (
          <div>
            <Button variant="ghost-muted" size="sm" onClick={() => setFilter(null)}>
              {project.name} ×
            </Button>
          </div>
        ) : null}
        {unavailable.map(({ environmentId, label }) => (
          <p
            key={environmentId}
            className="text-sm text-muted-foreground"
          >{gt`Decision inbox unavailable on ${{ host: label }}. Showing waiting threads.`}</p>
        ))}
        {showTabs || clearable.length ? (
          <div className="flex flex-wrap items-center gap-1">
            {showTabs
              ? tabs.map(([id, label, count]) => (
                  <Button
                    key={id}
                    size="sm-pill"
                    aria-pressed={current === id}
                    variant={current === id ? "secondary" : "ghost-muted"}
                    disabled={!count}
                    onClick={() => setTab(id)}
                  >
                    {label}
                    <span className="text-xs tabular-nums text-muted-foreground">{count}</span>
                  </Button>
                ))
              : null}
            {clearable.length ? (
              <div className="ms-auto">
                <Button
                  variant="ghost-muted"
                  size="compact"
                  disabled={clearing}
                  onClick={() => void clear("dismiss")}
                >{gt`Clear optional`}</Button>
              </div>
            ) : null}
          </div>
        ) : null}
        {!later && cleared.length ? (
          <div
            role="status"
            className="flex items-center justify-between rounded-lg border border-border bg-card px-3 py-2 text-sm"
          >
            {gt`Optional decisions cleared`}
            <Button
              size="sm"
              variant="outline"
              disabled={clearing}
              onClick={() => void clear("restore")}
            >{gt`Undo`}</Button>
          </div>
        ) : null}
        {failed ? (
          <p
            role="alert"
            className="text-xs text-destructive"
          >{gt`Already handled or unavailable. Refresh and try again.`}</p>
        ) : null}
        {rows.map((entry) => {
          if (entry.kind === "thread") {
            const { t } = entry;
            return (
              <button
                type="button"
                key={t.key}
                className="rounded-xl border border-border/70 bg-background px-4 py-3 text-left text-sm hover:bg-muted"
                onClick={() => model.actions.openThread(t)}
              >
                <span className="flex items-center gap-2">
                  <DecisionTag category={entry.review ? "approval" : "question"} />
                  <span className="truncate">
                    {t.projectName} · {t.title}
                  </span>
                  ↗
                </span>
              </button>
            );
          }
          if (entry.kind === "bot") {
            const { b } = entry;
            const draft = b.kind === "card" ? draftPreview(b.card) : undefined;
            return (
              <button
                type="button"
                key={b.id}
                className="rounded-xl border border-border/70 bg-background px-4 py-3 text-left text-sm hover:bg-muted"
                onClick={() => void navigate({ to: "/bots/inbox", search: { item: b.id } })}
              >
                <span className="flex items-center gap-2">
                  <DecisionTag
                    category={draft ? "draft" : b.kind === "approval" ? "approval" : "question"}
                  />
                  <span className="truncate">
                    {b.bot.name} · {botInboxItemTitle(b, gt)}
                  </span>
                  <span className="ms-auto shrink-0 text-xs text-muted-foreground">
                    <RelativeTime timestamp={b.createdAt} />
                  </span>
                  ↗
                </span>
                {draft ? <DecisionDraft draft={draft} /> : null}
              </button>
            );
          }
          const { item, environmentId, key, thread } = entry;
          return (
            <MatterDecisionRow
              key={key + item.revision + String(!!item.failedDraft)}
              item={writable.has(environmentId) ? item : { ...item, allowedActions: ["open"] }}
              selected={selected?.kind === "decision" && selected.key === key}
              thread={thread}
              environmentId={environmentId}
              onSelect={() => setFocus(key)}
              onOpen={() => open(environmentId, item)}
              onArchive={async () =>
                (await settleThread(scopeThreadRef(environmentId, item.targetThreadId)))._tag ===
                "Success"
              }
              onAct={(input) => act(entry, input)}
              onAnswer={async (text) => {
                const source = item.source;
                if (source.kind !== "user_input" || !source.questionId) return false;
                const result = await respond({
                  environmentId,
                  input: {
                    threadId: item.targetThreadId,
                    requestId: source.requestId,
                    answers: { [source.questionId]: text },
                  },
                });
                return AsyncResult.isSuccess(result);
              }}
            />
          );
        })}
        {staleCount > 0 && current !== "optional" ? (
          <div>
            <Button
              variant="ghost-muted"
              size="compact"
              aria-expanded={showOlder}
              onClick={() => setShowOlder(!showOlder)}
            >
              {current === "reviews" ? gt`Older reviews` : gt`Older decisions`} ({staleCount})
            </Button>
          </div>
        ) : null}
        {!rows.length && !staleCount ? (
          <div className="py-16 text-center text-sm text-muted-foreground" role="status">
            {hosts.some((host) => host.status === "connecting")
              ? gt`Checking what needs you…`
              : later
                ? gt`No snoozed or dismissed decisions`
                : gt`Nothing needs you`}
          </div>
        ) : null}
      </div>
    </div>
  );
}
