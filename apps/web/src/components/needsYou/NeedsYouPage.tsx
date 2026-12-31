import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import { useGT } from "gt-react";
import { ChevronDownIcon, ChevronRightIcon, TriangleAlertIcon } from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";

import { environmentCatalog } from "../../connection/catalog";
import { useNowMinute } from "../../hooks/useNowMinute";
import { useConnectedEnvironmentIds, useEnvironments } from "../../state/environments";
import { useEnvironmentsWithScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { BotAvatar } from "../bots/BotAvatarRenderer";
import {
  retryBotInbox,
  snoozeBotInboxItem,
  useBotInboxHosts,
} from "../bots/matter/inbox/botInboxStore";
import type { DecisionInput } from "../decisions/MatterDecisionRow";
import { ComputerUnavailable } from "../matter/ComputerUnavailable";
import { MatterContentUnavailableGlyph } from "../matter/nativeMac/MatterContentUnavailableGlyph";
import { Alert, AlertAction, AlertDescription } from "../ui/alert";
import { Button } from "../ui/button";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "../ui/empty";
import { WorkspacePageContainer } from "../WorkspacePageContainer";
import { NeedsYouBotRow } from "./NeedsYouBotRow";
import { NeedsYouChatRow } from "./NeedsYouChatRow";
import {
  NeedsYouDecision,
  type NeedsYouDecisionEntry,
  NeedsYouDecisionRow,
} from "./NeedsYouDecisionRow";
import { NeedsYouActions, NeedsYouItem, snoozeUntil } from "./NeedsYouItem";
import {
  type NeedsYouProblem,
  type NeedsYouWebEntry,
  type NeedsYouWebFeed,
  useNeedsYou,
} from "./needsYouStore";
import { NeedsYouWorkflowRow } from "./NeedsYouWorkflowRow";
import { actOnNeedsYouDecision, useOpenNeedsYou } from "./useNeedsYouActions";

type Gt = ReturnType<typeof useGT>;

const DAY_MS = 86_400_000;
const NOTHING: NeedsYouWebFeed = { waiting: [], optional: [], sending: [], later: [] };

const isTyping = (target: EventTarget | null) =>
  target instanceof HTMLElement &&
  (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName));

/** An open menu, list or dialog owns the keyboard. */
const layerOpen = () =>
  Array.from(
    document.querySelectorAll(
      '[role="menu"], [role="listbox"], [role="dialog"]:not([data-app-modal]), [role="alertdialog"]',
    ),
  ).some((element) => element.checkVisibility());

function problemText({ name, kind }: NeedsYouProblem, gt: Gt): string {
  return kind === "outdated"
    ? gt`${{ name }} needs a newer Matter to show everything that waits there.`
    : gt`Couldn't check ${{ name }}, so something there may be waiting.`;
}

/** Everything that waits on the user, on every computer, in one Mail-like list. */
export function NeedsYouPage({ focusKey }: { readonly focusKey?: string | undefined }) {
  const gt = useGT();
  const snapshot = useNeedsYou();
  const nowMs = Date.parse(`${useNowMinute()}:00Z`);
  const { waiting, optional, sending, later } = snapshot?.feed ?? NOTHING;
  const problems = snapshot?.problems ?? [];
  const loading = snapshot === null || snapshot.loading;
  const { environments } = useEnvironments();
  const connectedIds = useConnectedEnvironmentIds();
  const writable = useEnvironmentsWithScope(environments, AuthOrchestrationOperateScope);
  const hosts = useBotInboxHosts();
  const retryNow = useAtomCommand(environmentCatalog.retryNow, { reportFailure: false });
  const open = useOpenNeedsYou(snapshot?.openChat);

  // One nobody is blocked on stays folded once it has waited a day.
  const [optionalOpen, setOptionalOpen] = useState<boolean | null>(null);
  const showOptional =
    optionalOpen ?? optional.some((entry) => nowMs - Date.parse(entry.at) < DAY_MS);
  const [showLater, setShowLater] = useState(false);
  const visible = [...waiting, ...(showOptional ? optional : []), ...(showLater ? later : [])];

  // One row is always open, as in Mail. It keeps its place when something newer arrives, and the
  // one that takes its place opens once it is answered or snoozed.
  const [current, setCurrent] = useState<{ key: string; index: number } | null>(null);
  const [followed, setFollowed] = useState<string>();
  const wanted = focusKey !== followed ? visible.find(({ key }) => key === focusKey) : undefined;
  const selected =
    wanted ??
    visible.find(({ key }) => key === current?.key) ??
    visible[Math.min(current?.index ?? 0, visible.length - 1)] ??
    null;
  const selectedIndex = selected ? visible.indexOf(selected) : -1;
  if (wanted) setFollowed(focusKey);
  if (selected && (current?.key !== selected.key || current.index !== selectedIndex))
    setCurrent({ key: selected.key, index: selectedIndex });

  const rootRef = useRef<HTMLDivElement>(null);
  const rowOf = (key: string, part: string) =>
    rootRef.current?.querySelector<HTMLElement>(`[data-mbi-key="${CSS.escape(key)}"] ${part}`);
  const pick = (entry: NeedsYouWebEntry | undefined) => {
    if (entry) setCurrent({ key: entry.key, index: visible.indexOf(entry) });
  };
  const select = (entry: NeedsYouWebEntry) => {
    pick(entry);
    requestAnimationFrame(() => rowOf(entry.key, "[data-mbi-row]")?.focus());
  };
  const leave = (entry: NeedsYouWebEntry) => {
    if (entry.key === selected?.key) pick(visible[selectedIndex + 1] ?? visible[selectedIndex - 1]);
  };
  const snoozeBot = (entry: Extract<NeedsYouWebEntry, { kind: "bot" }>, until: string | null) => {
    if (until !== null) leave(entry);
    void snoozeBotInboxItem(entry.environmentId, entry.item.key, until);
  };
  const act = async (entry: NeedsYouDecisionEntry, input: DecisionInput) => {
    const ok = await actOnNeedsYouDecision(entry, input);
    if (ok && (input.action === "snooze" || input.action === "dismiss")) leave(entry);
    return ok;
  };

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- page-wide j/k/↵/e/s keys, outside any one row
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || event.repeat) return;
      if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
      if (isTyping(event.target) || layerOpen() || !selected) return;
      const target = event.target instanceof HTMLElement ? event.target : null;
      // The page's own frame takes focus as it opens; a control outside the list keeps its keys.
      const root = rootRef.current;
      if (!root || (target && !root.contains(target) && !target.contains(root))) return;
      const press = (part: string) => {
        const button = rowOf(selected.key, `[data-mbi-detail] ${part}`);
        button?.click();
        return button != null;
      };
      if (event.key === "j" || event.key === "ArrowDown") {
        select(visible[selectedIndex + 1] ?? selected);
      } else if (event.key === "k" || event.key === "ArrowUp") {
        select(visible[selectedIndex - 1] ?? selected);
      } else if (event.key === "e") {
        open(selected);
      } else if (event.key === "s") {
        if (selected.kind === "bot") {
          if (selected.snoozedUntil === null) snoozeBot(selected, snoozeUntil("hour", Date.now()));
        } else if (!press('[data-decision-action="snooze"]:not(:disabled)')) return;
      } else if (/^[1-4]$/.test(event.key)) {
        if (!press(`[data-decision-pick="${event.key}"]:not(:disabled)`)) return;
      } else if (event.key === "Enter") {
        // A focused button or link inside a row does its own thing.
        if (target?.closest("button, a") && !target.hasAttribute("data-mbi-row")) return;
        // On another row's header Enter opens that row, as in Mail; only the open row acts.
        const key = target?.hasAttribute("data-mbi-row")
          ? target.closest<HTMLElement>("[data-mbi-key]")?.dataset["mbiKey"]
          : undefined;
        const other = key === selected.key ? undefined : visible.find((row) => row.key === key);
        if (other) pick(other);
        else if (
          !press('[data-mbc-button="primary"]:not(:disabled)') &&
          !press("[data-mbi-primary]:not(:disabled)")
        )
          rowOf(
            selected.key,
            "[data-mbi-detail] :is(button:not(:disabled), input, textarea)",
          )?.focus();
      } else return;
      event.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const problemLine = problems.map((problem) => problemText(problem, gt)).join(" ");
  const retry = (
    <Button
      size="sm"
      variant="outline"
      onClick={() => {
        retryBotInbox();
        for (const { environmentId } of problems) void retryNow(environmentId);
      }}
    >
      {gt`Retry`}
    </Button>
  );
  if (waiting.length + optional.length + sending.length + later.length === 0) {
    // With several computers away, naming each one says more than the first one's state.
    if (connectedIds.length === 0 && problems.length < 2)
      return (
        <ComputerUnavailable
          offline={gt`It may be asleep. What needs you shows once it is back.`}
          none={gt`Connect a machine to see what needs you.`}
        />
      );
    return (
      <Empty className="flex-1" data-matter-content-unavailable="">
        <EmptyHeader>
          <MatterContentUnavailableGlyph kind="inbox" />
          <EmptyTitle>
            {loading
              ? gt`Checking your machines…`
              : problems.length > 0
                ? gt`Couldn't check every machine`
                : gt`Nothing needs you`}
          </EmptyTitle>
          {loading ? null : (
            <EmptyDescription>
              {problems.length > 0
                ? problemLine
                : gt`Chats, bots, decisions and workflows that wait for you show up here.`}
            </EmptyDescription>
          )}
        </EmptyHeader>
        {!loading && problems.length > 0 ? retry : null}
      </Empty>
    );
  }

  const labels = new Map(environments.map(({ environmentId, label }) => [environmentId, label]));
  const waitingHosts = new Set(waiting.map(({ environmentId }) => environmentId)).size;
  const row = (entry: NeedsYouWebEntry) => {
    const shared = {
      host: labels.size > 1 ? (labels.get(entry.environmentId) ?? null) : null,
      nowMs,
      selected: selected?.key === entry.key,
      canOperate: writable.has(entry.environmentId),
      onSelect: () => select(entry),
      onOpen: () => open(entry),
    };
    const projectOf = (key: string | null) =>
      snapshot?.projects.find((project) => project.key === key);
    switch (entry.kind) {
      case "chat": {
        const { item } = entry;
        return (
          <NeedsYouChatRow
            key={entry.key}
            {...shared}
            item={item}
            asking={
              item.attention === "needs"
                ? undefined
                : snapshot?.children.find(
                    (child) => child.ancestorKey === item.key && child.attention === "needs",
                  )
            }
            project={projectOf(item.projectKey)}
          />
        );
      }
      case "bot":
        return (
          <NeedsYouBotRow
            key={entry.key}
            {...shared}
            item={entry.item}
            config={hosts.get(entry.environmentId)?.config ?? null}
            onSnooze={(until) => snoozeBot(entry, until)}
          />
        );
      case "waitingBot": {
        const { bot, displayName } = entry.bot.row;
        return (
          <NeedsYouItem
            key={entry.key}
            id={entry.key}
            lead={<BotAvatar bot={bot} size={28} activity={bot.status} />}
            name={displayName}
            host={shared.host}
            age=""
            title={gt`Waiting for you`}
            kind={gt`Bot`}
            detail={null}
            selected={shared.selected}
            onSelect={shared.onSelect}
          >
            <NeedsYouActions>
              <Button size="sm" data-mbi-primary="" onClick={shared.onOpen}>
                {gt`Open chat`}
              </Button>
            </NeedsYouActions>
          </NeedsYouItem>
        );
      }
      case "decision":
        return (
          <NeedsYouDecisionRow
            key={entry.key}
            {...shared}
            entry={entry}
            project={projectOf(entry.chat.projectKey)}
            onAct={(input) => act(entry, input)}
          />
        );
      case "question":
      case "run":
        return <NeedsYouWorkflowRow key={entry.key} {...shared} entry={entry} />;
    }
  };

  return (
    <div
      ref={rootRef}
      data-mla-settings=""
      data-matter-bot-inbox=""
      className="min-h-0 flex-1 overflow-y-auto"
    >
      <WorkspacePageContainer width="readable" className="max-w-2xl gap-5">
        <div data-mbi-toolbar="">
          <p data-mbi-summary="">
            {waiting.length === 0
              ? gt`Nothing waiting`
              : waitingHosts > 1
                ? gt`${{ count: waiting.length }} waiting on ${{ hosts: waitingHosts }} machines`
                : gt`${{ count: waiting.length }} waiting`}
          </p>
          <p data-mbi-keys="" aria-hidden>
            <kbd>J</kbd>
            <kbd>K</kbd> {gt`move`} <kbd>↵</kbd> {gt`act`} <kbd>E</kbd> {gt`open`} <kbd>S</kbd>{" "}
            {gt`snooze`}
          </p>
        </div>
        {problems.length > 0 ? (
          <Alert variant="warning" size="compact">
            <TriangleAlertIcon />
            <AlertDescription>{problemLine}</AlertDescription>
            <AlertAction>{retry}</AlertAction>
          </Alert>
        ) : null}
        {sending.map((entry) =>
          entry.kind === "decision" ? (
            <NeedsYouDecision
              key={entry.key}
              entry={entry}
              canOperate={writable.has(entry.environmentId)}
              onOpen={() => open(entry)}
              onAct={(input) => act(entry, input)}
            />
          ) : null,
        )}
        {waiting.length > 0 ? (
          <ul data-mbi-group="" aria-label={gt`Needs you`}>
            {waiting.map(row)}
          </ul>
        ) : null}
        <OptionalSection
          entries={optional}
          open={showOptional}
          onOpenChange={setOptionalOpen}
          writable={writable}
        >
          {optional.map(row)}
        </OptionalSection>
        {later.length > 0 ? (
          <Fold
            label={
              later.some((entry) => entry.kind === "decision" && entry.decision.dismissed)
                ? gt`Snoozed and dismissed`
                : gt`Snoozed`
            }
            count={later.length}
            open={showLater}
            onOpenChange={setShowLater}
          >
            {later.map(row)}
          </Fold>
        ) : null}
      </WorkspacePageContainer>
    </div>
  );
}

function Fold({
  label,
  count,
  open,
  onOpenChange,
  action,
  children,
}: {
  readonly label: string;
  readonly count: number;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly action?: ReactNode;
  readonly children: ReactNode;
}) {
  return (
    <section data-mbi-section="">
      <div data-mbi-fold-line="">
        <button
          type="button"
          data-mbi-fold=""
          aria-expanded={open}
          onClick={() => onOpenChange(!open)}
        >
          {open ? <ChevronDownIcon aria-hidden /> : <ChevronRightIcon aria-hidden />}
          {label}
          <span data-mbi-count="">{count}</span>
        </button>
        {action}
      </div>
      {open ? (
        <ul data-mbi-group="" aria-label={label}>
          {children}
        </ul>
      ) : null}
    </section>
  );
}

/** Decisions nobody is blocked on, which can be cleared together and brought back. */
function OptionalSection({
  entries,
  open,
  onOpenChange,
  writable,
  children,
}: {
  readonly entries: ReadonlyArray<NeedsYouWebEntry>;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly writable: ReadonlySet<string>;
  readonly children: ReactNode;
}) {
  const gt = useGT();
  const [cleared, setCleared] = useState<ReadonlyArray<NeedsYouDecisionEntry>>([]);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const clearable = entries.filter(
    (entry): entry is NeedsYouDecisionEntry =>
      entry.kind === "decision" &&
      writable.has(entry.environmentId) &&
      entry.decision.allowedActions.includes("dismiss"),
  );
  const apply = async (action: "dismiss" | "restore") => {
    const batch = action === "dismiss" ? clearable : cleared;
    setBusy(true);
    const results = await Promise.allSettled(
      batch.map((entry) => actOnNeedsYouDecision(entry, { action })),
    );
    const done = results.map((result) => result.status === "fulfilled" && result.value);
    setCleared(batch.filter((_, index) => done[index] === (action === "dismiss")));
    setFailed(done.includes(false));
    setBusy(false);
  };
  return (
    <>
      {entries.length > 0 ? (
        <Fold
          label={gt`Optional`}
          count={entries.length}
          open={open}
          onOpenChange={onOpenChange}
          action={
            clearable.length > 0 ? (
              <Button
                variant="ghost-muted"
                size="compact"
                disabled={busy}
                onClick={() => void apply("dismiss")}
              >
                {gt`Clear optional`}
              </Button>
            ) : null
          }
        >
          {children}
        </Fold>
      ) : null}
      {cleared.length > 0 ? (
        <div role="status" className="flex items-center justify-between px-4 text-sm">
          <span>{gt`Optional decisions cleared`}</span>
          <Button
            size="sm"
            variant="outline"
            disabled={busy}
            onClick={() => void apply("restore")}
          >{gt`Undo`}</Button>
        </div>
      ) : null}
      {failed ? (
        <p role="alert" className="px-4 text-xs text-destructive-foreground">
          {gt`Already handled or unavailable. Refresh and try again.`}
        </p>
      ) : null}
    </>
  );
}
