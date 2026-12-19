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
import { MatterDecisionRow } from "./MatterDecisionRow";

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
  const rows = hosts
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
                environmentId,
                key: environmentId + "/" + item.id,
                thread: [parent.projectName, parent.title, target !== parent ? target?.title : null]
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
  const selected =
    rows.find((r) => r.key === focus && !r.item.pendingDispatch) ??
    rows.find((r) => !r.item.pendingDispatch);
  const native = later
    ? []
    : needsYouRows(
        model.items,
        parentsWithNeedsChild(indexChildrenByParent(model.children)),
      ).filter((t) => !covered.has(t.key) && (!project || project.key === t.projectKey));
  const botRows = project ? [] : bots.items.filter((b) => later === !!b.snoozedUntil);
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
        {rows.map(({ item, environmentId, key, thread }) => (
          <MatterDecisionRow
            key={key + item.revision + String(!!item.failedDraft)}
            item={writable.has(environmentId) ? item : { ...item, allowedActions: ["open"] }}
            selected={selected?.key === key}
            thread={thread}
            onSelect={() => setFocus(key)}
            onOpen={() => open(environmentId, item)}
            onArchive={async () =>
              (await settleThread(scopeThreadRef(environmentId, item.targetThreadId)))._tag ===
              "Success"
            }
            onAct={async (input) => {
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
            }}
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
        ))}
        {native.map((t) => (
          <button
            type="button"
            key={t.key}
            className="rounded-xl border border-border/70 bg-background px-4 py-3 text-left text-sm hover:bg-muted"
            onClick={() => model.actions.openThread(t)}
          >
            {t.projectName} · {t.title} ↗
          </button>
        ))}
        {botRows.map((b) => (
          <button
            type="button"
            key={b.id}
            className="rounded-xl border border-border/70 bg-background px-4 py-3 text-left text-sm hover:bg-muted"
            onClick={() => void navigate({ to: "/bots/inbox", search: { item: b.id } })}
          >
            {b.bot.name} · {botInboxItemTitle(b, gt)} ↗
          </button>
        ))}
        {!rows.length && !native.length && !botRows.length ? (
          <div className="py-16 text-center text-sm text-muted-foreground">
            {later ? gt`No snoozed or dismissed decisions` : gt`Nothing needs you`}
          </div>
        ) : null}
      </div>
    </div>
  );
}
