/* oxlint-disable shadcn/no-unknown-classes -- `mk-pill` comes from the Matter kit stylesheet (matter/kit.css), which loads outside Tailwind. */
import {
  matterBotMainThreadId,
  RuntimeRequestId,
  ThreadId,
  type ProviderApprovalDecision,
} from "@t3tools/contracts";
import { Link, linkOptions, useNavigate } from "@tanstack/react-router";
import { AsyncResult } from "effect/reactivity";
import { useGT } from "gt-react";
import { ChevronDownIcon, ChevronRightIcon, TriangleAlertIcon } from "lucide-react";
import {
  useEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from "react";

import { useNowMinute } from "../../../../hooks/useNowMinute";
import { threadEnvironment } from "../../../../state/threads";
import { useAtomCommand } from "../../../../state/use-atom-command";
import { useOrchestrationCommand } from "../../../../state/use-orchestration-command";
import { buildThreadRouteParams } from "../../../../threadRoutes";
import { MatterContentUnavailableGlyph } from "../../../matter/nativeMac/MatterContentUnavailableGlyph";
import { Alert, AlertAction, AlertDescription } from "../../../ui/alert";
import { Button } from "../../../ui/button";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "../../../ui/empty";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../../../ui/menu";
import { WorkspacePageContainer } from "../../../WorkspacePageContainer";
import { BotAvatar } from "../../BotAvatarRenderer";
import { CardButton, CardFooterExtra, kindLabel, OptionKey } from "../cards/botCardParts";
import { LiveCard } from "../cards/MatterBotCard";
import { matterBotLink, useMatterBotRoster } from "../matterBotHosts";
import { useBotsState } from "../../botsStore";
import { type BotInboxItem, type BotInboxModel, useBotInbox } from "./botInbox";
import { retryBotInbox, snoozeBotInboxItem } from "./botInboxStore";
import { compactAge } from "@t3tools/client-runtime/matter/timeline-feed";

type Gt = ReturnType<typeof useGT>;

/** Where Open in chat goes: Main or a topic on the bot's page, any other chat on its own. */
export function botInboxChatLink(item: Pick<BotInboxItem, "bot" | "botId" | "threadId">) {
  if (item.threadId === matterBotMainThreadId(item.botId)) return matterBotLink(item.bot);
  if (item.threadId.startsWith("matter-topic-"))
    return linkOptions({
      to: "/bots/matter/$botId",
      params: { botId: item.bot.remoteBotId },
      search: { environmentId: item.bot.environmentId, topic: item.threadId },
    });
  return linkOptions({
    to: "/$environmentId/$threadId",
    params: buildThreadRouteParams({
      environmentId: item.bot.environmentId,
      threadId: ThreadId.make(item.threadId),
    }),
  });
}

/** Snooze presets: an hour, tomorrow morning, next Monday morning (local time). */
function snoozeUntil(preset: "hour" | "tomorrow" | "week", nowMs: number): string {
  if (preset === "hour") return new Date(nowMs + 3_600_000).toISOString();
  const at = new Date(nowMs);
  at.setHours(9, 0, 0, 0);
  at.setDate(at.getDate() + (preset === "tomorrow" ? 1 : (8 - at.getDay()) % 7 || 7));
  return at.toISOString();
}

function approvalTitle(kind: string, appName: string | undefined, gt: Gt): string {
  if (appName) return appName;
  switch (kind) {
    case "command":
      return gt`Run a command`;
    case "file-change":
      return gt`Edit files`;
    case "file-read":
      return gt`Read files`;
    case "mcp":
      return gt`Use a tool`;
    default:
      return gt`Use a tool`;
  }
}

export function botInboxItemTitle(item: BotInboxItem, gt: Gt): string {
  switch (item.kind) {
    case "card":
      return item.card.title?.trim() || kindLabel(item.card.kind, gt);
    case "approval":
      return approvalTitle(item.approval.requestKind, item.approval.appName, gt);
    case "question":
      return item.input.questions[0]?.question ?? gt`A question`;
    case "signin":
      return gt`Sign in to ${{ site: item.site }}`;
  }
}

function itemKind(item: BotInboxItem, gt: Gt): string {
  switch (item.kind) {
    case "card":
      return item.card.state === "failed" ? gt`Not sent` : kindLabel(item.card.kind, gt);
    case "approval":
      return gt`Approval`;
    case "question":
      return gt`Question`;
    case "signin":
      return gt`Sign-in`;
  }
}

function itemDetail(item: BotInboxItem): string | null {
  if (item.kind === "approval") return item.approval.detail ?? item.approval.reason ?? null;
  // Main's title is the bot's own name, already on the row.
  if (item.kind === "question" && item.chatTitle !== item.bot.name) return item.chatTitle || null;
  return null;
}

// A closed menu can stay mounted (the thread kept behind this page has some), so only an open one counts.
const menuOpen = () =>
  Array.from(document.querySelectorAll<HTMLElement>("[data-slot=menu-popup]")).some((popup) =>
    popup.checkVisibility(),
  );

/** One line per computer whose inbox couldn't be read: its items aren't shown. */
function hostProblems(inbox: BotInboxModel, gt: Gt): string[] {
  return [...inbox.hosts.values()].flatMap((host) => {
    if (host.status !== "error" || host.failure === "disabled") return [];
    const name = inbox.bots.find((bot) => bot.environmentId === host.environmentId)?.hostLabel;
    if (host.failure === "outdated")
      return [
        name
          ? gt`${{ name }} needs a newer Matter to show its bots here.`
          : gt`Your bots' computer needs a newer Matter to show them here.`,
      ];
    return [
      name
        ? gt`Couldn't reach ${{ name }}, so its bots aren't shown.`
        : gt`Couldn't reach your bots' computer, so its bots aren't shown.`,
    ];
  });
}

const isTyping = (target: EventTarget | null) =>
  target instanceof HTMLElement &&
  (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName));

export function MatterBotInbox({ focusKey }: { readonly focusKey?: string | undefined }) {
  const gt = useGT();
  const nowMs = Date.parse(`${useNowMinute()}:00Z`);
  const inbox = useBotInbox(nowMs);
  const { writable } = useMatterBotRoster(useBotsState());
  const awake = inbox.items.filter((item) => item.snoozedUntil === null);
  const snoozed = inbox.items.filter((item) => item.snoozedUntil !== null);
  const [picked, setPicked] = useState<string | null>(focusKey ?? null);
  // A notification click while the page is open names another item.
  const [followedKey, setFollowedKey] = useState(focusKey);
  if (followedKey !== focusKey) {
    setFollowedKey(focusKey);
    if (focusKey) setPicked(focusKey);
  }
  const rootRef = useRef<HTMLDivElement>(null);
  const problems = hostProblems(inbox, gt);
  const [showSnoozed, setShowSnoozed] = useState(false);
  const listRef = useRef<HTMLDivElement>(null);
  const visible = showSnoozed ? [...awake, ...snoozed] : awake;
  // Mail-like, one row is always open; answering or snoozing it opens its neighbour.
  const selected = visible.find((item) => item.id === picked) ?? visible[0] ?? null;
  const hosts = new Set(inbox.items.map((item) => item.environmentId)).size;

  const navigate = useNavigate();
  const select = (id: string) => {
    setPicked(id);
    requestAnimationFrame(() =>
      listRef.current
        ?.querySelector<HTMLElement>(`[data-mbi-key="${CSS.escape(id)}"] [data-mbi-row]`)
        ?.focus({ preventScroll: false }),
    );
  };
  const snooze = (item: BotInboxItem, until: string | null) => {
    if (until !== null && item.id === selected?.id) {
      const index = visible.indexOf(item);
      setPicked(visible[index + 1]?.id ?? visible[index - 1]?.id ?? null);
    }
    void snoozeBotInboxItem(item.environmentId, item.key, until);
  };
  const runPrimary = (item: BotInboxItem) => {
    const detail = listRef.current?.querySelector<HTMLElement>(
      `[data-mbi-key="${CSS.escape(item.id)}"] [data-mbi-detail]`,
    );
    const primary = detail?.querySelector<HTMLButtonElement>(
      '[data-mbc-button="primary"]:not(:disabled), [data-mbi-primary]:not(:disabled)',
    );
    if (primary) primary.click();
    else detail?.querySelector<HTMLElement>("button:not(:disabled), input, textarea")?.focus();
  };

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- page-wide j/k/↵/e/s keys, outside any one row
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return;
      if (isTyping(event.target) || menuOpen()) return;
      // Only the page's own keys: never behind a dialog (quick chat) or from elsewhere in the app.
      const target = event.target instanceof HTMLElement ? event.target : null;
      if (target?.closest("[role=dialog], [role=alertdialog], dialog")) return;
      if (target && target !== document.body && !rootRef.current?.contains(target)) return;
      const index = selected ? visible.indexOf(selected) : -1;
      if (event.key === "j" || event.key === "ArrowDown") {
        const next = visible[Math.min(visible.length - 1, index + 1)];
        if (next) select(next.id);
      } else if (event.key === "k" || event.key === "ArrowUp") {
        const next = visible[Math.max(0, index - 1)];
        if (next) select(next.id);
      } else if (event.key === "e" && selected) {
        void navigate(botInboxChatLink(selected));
      } else if (event.key === "s" && selected && selected.snoozedUntil === null) {
        snooze(selected, snoozeUntil("hour", Date.now()));
      } else if (event.key === "Enter" && selected) {
        // A focused button or link inside a row does its own thing.
        if (target?.closest("button, a") && !target.hasAttribute("data-mbi-row")) return;
        // On another row's header Enter opens that row, as in Mail; only the open row acts.
        const rowId = target?.hasAttribute("data-mbi-row")
          ? target.closest<HTMLElement>("[data-mbi-key]")?.dataset["mbiKey"]
          : undefined;
        if (rowId && rowId !== selected.id) setPicked(rowId);
        else {
          if (picked !== selected.id) setPicked(selected.id);
          runPrimary(selected);
        }
      } else return;
      event.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const retry = <Button size="sm" variant="outline" onClick={retryBotInbox}>{gt`Retry`}</Button>;
  if (inbox.items.length === 0)
    return (
      <Empty className="flex-1" data-matter-content-unavailable="">
        <EmptyHeader>
          <MatterContentUnavailableGlyph kind="inbox" />
          <EmptyTitle>
            {inbox.loading
              ? gt`Checking your bots…`
              : problems.length > 0 &&
                  ![...inbox.hosts.values()].some((host) => host.status === "ready")
                ? gt`Couldn't check your bots`
                : gt`Nothing needs you`}
          </EmptyTitle>
          {inbox.loading ? null : (
            <EmptyDescription>
              {problems.length > 0
                ? problems.join(" ")
                : gt`Drafts, approvals and questions from your bots show up here.`}
            </EmptyDescription>
          )}
        </EmptyHeader>
        {!inbox.loading && problems.length > 0 ? retry : null}
      </Empty>
    );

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
            {awake.length === 0
              ? gt`Nothing waiting`
              : hosts > 1
                ? gt`${{ count: awake.length }} waiting on ${{ hosts }} computers`
                : gt`${{ count: awake.length }} waiting`}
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
            <AlertDescription>{problems.join(" ")}</AlertDescription>
            <AlertAction>{retry}</AlertAction>
          </Alert>
        ) : null}
        <div ref={listRef} className="contents">
          {awake.length > 0 ? (
            <ul data-mbi-group="" aria-label={gt`Needs you`}>
              {awake.map((item) => (
                <InboxRow
                  key={item.id}
                  item={item}
                  nowMs={nowMs}
                  selected={selected?.id === item.id}
                  canOperate={writable.has(item.environmentId)}
                  config={inbox.hosts.get(item.environmentId)?.config ?? null}
                  onSelect={() => select(item.id)}
                  onSnooze={(until) => snooze(item, until)}
                />
              ))}
            </ul>
          ) : null}
          {snoozed.length > 0 ? (
            <section data-mbi-section="">
              <button
                type="button"
                data-mbi-fold=""
                aria-expanded={showSnoozed}
                onClick={() => setShowSnoozed((open) => !open)}
              >
                {showSnoozed ? <ChevronDownIcon aria-hidden /> : <ChevronRightIcon aria-hidden />}
                {gt`Snoozed`}
                <span data-mbi-count="">{snoozed.length}</span>
              </button>
              {showSnoozed ? (
                <ul data-mbi-group="" aria-label={gt`Snoozed`}>
                  {snoozed.map((item) => (
                    <InboxRow
                      key={item.id}
                      item={item}
                      nowMs={nowMs}
                      selected={selected?.id === item.id}
                      canOperate={writable.has(item.environmentId)}
                      config={inbox.hosts.get(item.environmentId)?.config ?? null}
                      onSelect={() => select(item.id)}
                      onSnooze={(until) => snooze(item, until)}
                    />
                  ))}
                </ul>
              ) : null}
            </section>
          ) : null}
        </div>
      </WorkspacePageContainer>
    </div>
  );
}

function snoozeLabel(until: string, nowMs: number): string {
  const at = new Date(until);
  const today = at.toDateString() === new Date(nowMs).toDateString();
  return at.toLocaleString(undefined, {
    ...(today ? {} : { weekday: "short" }),
    hour: "numeric",
    minute: "2-digit",
  });
}

function InboxRow({
  item,
  nowMs,
  selected,
  canOperate,
  config,
  onSelect,
  onSnooze,
}: {
  readonly item: BotInboxItem;
  readonly nowMs: number;
  readonly selected: boolean;
  readonly canOperate: boolean;
  readonly config: Parameters<typeof LiveCard>[0]["config"] | null;
  readonly onSelect: () => void;
  readonly onSnooze: (until: string | null) => void;
}) {
  const gt = useGT();
  const detailId = `mbi-${item.id}`;
  const detail = itemDetail(item);
  const age = item.kind === "signin" ? "" : compactAge(item.createdAt, nowMs);
  const failed = item.kind === "card" && item.card.state === "failed";
  // A question's pick, sent by the bar's Submit as a choice card's is.
  const [pick, setPick] = useState<string | null>(null);
  const onRowKey = (event: ReactKeyboardEvent) => {
    // Space opens the row; Enter is the page's primary action.
    if (event.key === " ") {
      event.preventDefault();
      onSelect();
    }
  };
  return (
    <li
      data-mbi-item=""
      data-mbi-key={item.id}
      data-selected={selected ? "" : undefined}
      data-snoozed={item.snoozedUntil ? "" : undefined}
    >
      <button
        type="button"
        data-mbi-row=""
        aria-expanded={selected}
        aria-controls={selected ? detailId : undefined}
        onClick={onSelect}
        onKeyDown={onRowKey}
      >
        <span data-mbi-avatar="" aria-hidden>
          <BotAvatar bot={item.bot} size={28} activity={item.bot.status} still />
        </span>
        <span data-mbi-text="">
          <span data-mbi-line="">
            <span data-mbi-bot="">{item.bot.name}</span>
            {item.bot.hostLabel ? <span data-mbi-host="">{item.bot.hostLabel}</span> : null}
            <span data-mbi-age="">
              {item.snoozedUntil
                ? gt`Until ${{ time: snoozeLabel(item.snoozedUntil, nowMs) }}`
                : age}
            </span>
          </span>
          <span data-mbi-title="" dir="auto">
            {botInboxItemTitle(item, gt)}
          </span>
          <span data-mbi-line="">
            <span
              className="mk-pill"
              data-mbi-kind=""
              data-tone={failed ? "danger" : item.kind === "signin" ? "warning" : undefined}
            >
              {itemKind(item, gt)}
            </span>
            {detail ? (
              <span
                data-mbi-detail-line=""
                data-mbi-mono={item.kind === "approval" && item.approval.detail ? "" : undefined}
                dir="auto"
              >
                {detail}
              </span>
            ) : null}
          </span>
        </span>
      </button>
      {selected ? (
        <div data-mbi-detail="" id={detailId}>
          {/* A card's own footer takes Open in chat and Snooze, so the row keeps one bar. */}
          <CardFooterExtra value={<Utilities item={item} onSnooze={onSnooze} card />}>
            <InboxDetail
              item={item}
              canOperate={canOperate}
              config={config}
              pick={pick}
              onPick={setPick}
            />
          </CardFooterExtra>
          <ActionBar
            item={item}
            canOperate={canOperate}
            pick={pick}
            utilities={<Utilities item={item} onSnooze={onSnooze} />}
          />
        </div>
      ) : null}
    </li>
  );
}

/** Open in chat and Snooze (or Wake), as push buttons or, inside a card's footer, as its buttons. */
function Utilities({
  item,
  onSnooze,
  card = false,
}: {
  readonly item: BotInboxItem;
  readonly onSnooze: (until: string | null) => void;
  readonly card?: boolean;
}) {
  const gt = useGT();
  const link = botInboxChatLink(item);
  return (
    <>
      {card ? (
        <Link {...link} data-mbc-button="secondary">
          {gt`Open in chat`}
        </Link>
      ) : (
        <Button variant="outline" size="sm" render={<Link {...link} />}>
          {gt`Open in chat`}
        </Button>
      )}
      {item.snoozedUntil === null ? (
        <SnoozeMenu onSnooze={onSnooze} card={card} />
      ) : card ? (
        <CardButton variant="secondary" onClick={() => onSnooze(null)}>
          {gt`Wake`}
        </CardButton>
      ) : (
        <Button variant="outline" size="sm" onClick={() => onSnooze(null)}>
          {gt`Wake`}
        </Button>
      )}
    </>
  );
}

function SnoozeMenu({
  onSnooze,
  card,
}: {
  readonly onSnooze: (until: string) => void;
  readonly card: boolean;
}) {
  const gt = useGT();
  const pick = (preset: "hour" | "tomorrow" | "week") => onSnooze(snoozeUntil(preset, Date.now()));
  return (
    <Menu>
      {/* The trigger keeps the button's slot, so Native Mac draws it as the same push button. */}
      <MenuTrigger
        {...(card
          ? { "data-mbc-button": "secondary" }
          : { "data-slot": "button", render: <Button variant="outline" size="sm" /> })}
      >
        {gt`Snooze`}
        <ChevronDownIcon aria-hidden />
      </MenuTrigger>
      <MenuPopup align="end">
        <MenuItem onClick={() => pick("hour")}>{gt`For an hour`}</MenuItem>
        <MenuItem onClick={() => pick("tomorrow")}>{gt`Until tomorrow`}</MenuItem>
        <MenuItem onClick={() => pick("week")}>{gt`Until next week`}</MenuItem>
      </MenuPopup>
    </Menu>
  );
}

function InboxDetail({
  item,
  canOperate,
  config,
  pick,
  onPick,
}: {
  readonly item: BotInboxItem;
  readonly canOperate: boolean;
  readonly config: Parameters<typeof LiveCard>[0]["config"] | null;
  readonly pick: string | null;
  readonly onPick: (value: string) => void;
}) {
  const gt = useGT();
  switch (item.kind) {
    case "card":
      return config ? (
        <div data-mbi-card="">
          <LiveCard
            card={item.card}
            config={config}
            botId={item.botId}
            environmentId={item.environmentId}
            canOperate={canOperate}
          />
        </div>
      ) : null;
    case "approval":
      return (
        <div data-mbi-body="">
          {item.approval.reason ? <p data-mbi-reason="">{item.approval.reason}</p> : null}
          {item.approval.detail ? <pre data-mbi-well="">{item.approval.detail}</pre> : null}
          {item.chatTitle !== item.bot.name ? (
            <p data-mbi-note="">{gt`Asked in ${{ chat: item.chatTitle || gt`a chat` }}`}</p>
          ) : null}
        </div>
      );
    case "question":
      return <QuestionBody item={item} canOperate={canOperate} pick={pick} onPick={onPick} />;
    case "signin":
      return (
        <div data-mbi-body="">
          <p data-mbi-reason="">
            {gt`${{ name: item.bot.name }}'s browser waits for you to sign in to ${{ site: item.site }}. Its work is paused until then.`}
          </p>
        </div>
      );
  }
}

/** One plain pick is answered here; anything longer is answered on the chat's own card. */
function answerableQuestion(
  item: Extract<BotInboxItem, { kind: "question" }>,
  canOperate: boolean,
) {
  const { questions } = item.input;
  const only = questions.length === 1 ? questions[0] : undefined;
  return only !== undefined &&
    !only.multiSelect &&
    only.options.length > 0 &&
    canOperate &&
    item.input.responseCapability !== "not_resumable"
    ? only
    : null;
}

function QuestionBody({
  item,
  canOperate,
  pick,
  onPick,
}: {
  readonly item: Extract<BotInboxItem, { kind: "question" }>;
  readonly canOperate: boolean;
  readonly pick: string | null;
  readonly onPick: (value: string) => void;
}) {
  const gt = useGT();
  const { questions } = item.input;
  const only = answerableQuestion(item, canOperate);
  return (
    <div data-mbi-body="">
      {/* A lone question is already the row's title. */}
      {(questions.length === 1 ? [] : questions).map((question) => (
        <div key={question.id} data-mbi-question="">
          {question.header ? <p data-mbi-note="">{question.header}</p> : null}
          <p data-mbi-reason="" dir="auto">
            {question.question}
          </p>
        </div>
      ))}
      {only ? (
        <div data-matter-qp-options="" data-mbi-options="" role="group" aria-label={only.question}>
          {only.options.map((option, index) => {
            const value = option.value ?? option.label;
            const picked = pick === value;
            return (
              <button
                key={option.label}
                type="button"
                data-matter-qp-option=""
                data-selected={picked ? "" : undefined}
                aria-pressed={picked}
                onClick={() => onPick(value)}
              >
                <OptionKey index={index} />
                <span data-matter-qp-option-text="">
                  <span dir="auto">{option.label}</span>
                  {option.description ? (
                    <span data-matter-qp-option-description="" dir="auto">
                      {option.description}
                    </span>
                  ) : null}
                </span>
              </button>
            );
          })}
        </div>
      ) : (
        <p data-mbi-note="">
          {canOperate
            ? gt`Answer this on its card in the chat.`
            : gt`You can read this but not answer it from this device.`}
        </p>
      )}
    </div>
  );
}

/** The open row's one bar: Skip leading, then Open in chat, Snooze, any other decision and the
 * default rightmost, as a Mac alert orders them. */
function ActionBar({
  item,
  canOperate,
  pick,
  utilities,
}: {
  readonly item: BotInboxItem;
  readonly canOperate: boolean;
  readonly pick: string | null;
  readonly utilities: ReactNode;
}) {
  const gt = useGT();
  const respondApproval = useOrchestrationCommand(threadEnvironment.respondToApproval);
  const respondInput = useOrchestrationCommand(threadEnvironment.respondToUserInput);
  const dismiss = useAtomCommand(threadEnvironment.dismissUserInput);
  const navigate = useNavigate();
  const [sending, setSending] = useState(false);
  let leading: ReactNode = null;
  let secondary: ReactNode = null;
  let primary: ReactNode = null;
  if (item.kind === "approval") {
    const live = canOperate && item.approval.responseCapability === "live";
    const options =
      item.approval.options && item.approval.options.length > 0
        ? item.approval.options.map((option) => ({
            decision: option.decision,
            label: option.label,
          }))
        : ([
            { decision: "accept", label: gt`Allow` },
            { decision: "decline", label: gt`Deny` },
          ] satisfies ReadonlyArray<{ decision: ProviderApprovalDecision; label: string }>);
    const decide = async (decision: ProviderApprovalDecision) => {
      setSending(true);
      const result = await respondApproval({
        environmentId: item.environmentId,
        input: {
          threadId: item.threadId,
          requestId: RuntimeRequestId.make(item.approval.requestId),
          decision,
        },
      });
      if (AsyncResult.isFailure(result)) setSending(false);
    };
    const [first, ...rest] = options;
    // The other decisions sit beside the default, as in the chat's approval panel.
    secondary = rest.map((option) => (
      <Button
        key={option.decision}
        variant="outline"
        size="sm"
        disabled={!live || sending}
        onClick={() => void decide(option.decision)}
      >
        {option.label}
      </Button>
    ));
    primary = first ? (
      <Button
        variant="default"
        size="sm"
        disabled={!live || sending}
        data-mbi-primary=""
        onClick={() => void decide(first.decision)}
      >
        {first.label}
      </Button>
    ) : null;
  } else if (item.kind === "question") {
    const only = answerableQuestion(item, canOperate);
    if (only)
      primary = (
        <Button
          variant="default"
          size="sm"
          disabled={pick === null || sending}
          data-mbi-primary=""
          onClick={() => {
            if (pick === null) return;
            setSending(true);
            void respondInput({
              environmentId: item.environmentId,
              input: {
                threadId: item.threadId,
                requestId: RuntimeRequestId.make(item.input.requestId),
                answers: { [only.id]: pick },
              },
            }).then((result) => {
              if (AsyncResult.isFailure(result)) setSending(false);
            });
          }}
        >
          {gt`Submit`}
        </Button>
      );
  }
  if (item.kind === "question" && item.input.dismissible && canOperate) {
    leading = (
      <Button
        variant="outline"
        size="sm"
        disabled={sending}
        onClick={() => {
          setSending(true);
          void dismiss({
            environmentId: item.environmentId,
            input: {
              threadId: item.threadId,
              requestId: RuntimeRequestId.make(item.input.requestId),
            },
          }).finally(() => setSending(false));
        }}
      >
        {gt`Skip`}
      </Button>
    );
  } else if (item.kind === "signin") {
    primary = (
      <Button
        variant="default"
        size="sm"
        data-mbi-primary=""
        onClick={() => void navigate(matterBotLink(item.bot, "computer"))}
      >
        {gt`Sign in…`}
      </Button>
    );
  }
  return (
    <div data-mbi-actions="">
      {leading}
      <span data-mbi-spacer="" />
      {utilities}
      {secondary}
      {primary}
    </div>
  );
}
