import { APP_DISPLAY_NAME } from "~/branding";
import { useBroadcastModeEnabled } from "~/hooks/useBroadcastMode";
import { GuestMessageId } from "@t3tools/contracts/baseSchemas";
import {
  GUEST_MESSAGE_MAX_LENGTH,
  GUEST_HISTORY_ROUTE,
  GUEST_NAME_MAX_LENGTH,
  GUEST_ROUTE_PREFIX,
  GUEST_SHARE_PARAM,
  type GuestRedeemRequest,
  type GuestRespondRequest,
  type GuestStopRequest,
  type ThreadGuestMessage,
  type ThreadGuestMessageStatus,
  type ThreadGuestShareAccess,
} from "@t3tools/contracts/guestShare";
import type { GuestShareView, GuestThreadModel } from "@t3tools/contracts/guestStream";
import {
  OrchestrationV2ThreadHistoryPage,
  type OrchestrationV2ThreadProjection,
} from "@t3tools/contracts/orchestrationV2";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { formatAttachmentSize } from "@t3tools/client-runtime/state/attachments";
import {
  EMPTY_EARLIER_HISTORY_CONTINUATION_BUDGET,
  nextEarlierHistoryContinuationBudget,
} from "@t3tools/client-runtime/state/thread-history-merge";
import { useFormattingLocale } from "~/i18n/I18nProvider";
import { ArrowUpIcon, PaperclipIcon, XIcon } from "lucide-react";
import {
  useEffect,
  useReducer,
  useRef,
  useState,
  type ClipboardEvent,
  type FormEvent,
  type KeyboardEvent,
} from "react";
import { getMessages, msg, T, useGT, useMessages, type Msg } from "gt-react";

import { useDeadlinePassed } from "~/hooks/useDeadline";
import { useNowMinute } from "~/hooks/useNowMinute";
import { useStableCallback } from "~/hooks/useStableCallback";
import { useTheme } from "~/hooks/useTheme";
import { cn } from "~/lib/utils";
import { markdownProseDirection, textDirection } from "~/textDirection";
import { ComposerControl, ComposerControlIcon } from "../chat/ComposerControl";
import type { ExpandedImagePreview } from "../chat/ExpandedImagePreview";
import { GuestMessageAttachments } from "../chat/GuestMessageAttachments";
import { HostImageUrlContext } from "../chat/hostImageUrl";
import { PierreEntryIcon } from "../chat/PierreEntryIcon";
import { GuestMessageName, guestBubbleClassName } from "../chat/guestMessageStyle";
import type { MessagesTimelineHistoryControls } from "../chat/MessagesTimeline";
import type { ChatScrollView } from "../chat/chatScrollView";
import { ReadOnlyThreadTimeline } from "../chat/ReadOnlyThreadTimeline";
import { OwnerMessageAuthorContext } from "../chat/TimelineRowParts";
import { ProviderInstanceIcon } from "../chat/ProviderInstanceIcon";
import { getDisplayModelName, getTriggerDisplayModelName } from "../chat/providerIconUtils";
import { TimelineReconnectingCtx, type TimelineRow } from "../chat/timelineRowContext";
import { GuestHtmlRender } from "./GuestHtmlRender";
import { GuestPendingRequests } from "./GuestPendingRequests";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Alert, AlertDescription } from "../ui/alert";
import { StandalonePage, StandalonePageHeader } from "../ui/standalone-page";
import { T3Wordmark } from "../T3Wordmark";
import { StopGenerationButton } from "../chat/ComposerPrimaryActions";
import { MatterContentUnavailableGlyph } from "../matter/nativeMac/MatterContentUnavailableGlyph";
import {
  applyGuestStreamEvent,
  formatGuestExpiry,
  guestAttachmentUrl,
  guestMediaUrl,
  createGuestAttachmentUrls,
  guestFilesProblem,
  initialGuestStreamState,
  inviteShareId,
  type GuestStreamState,
  parseGuestStreamEvent,
  queuedGuestMessages,
  unplacedGuestMessages,
} from "./guestStream.logic";
import {
  checkGuestSession,
  connectGuestStream,
  type GuestConnection,
  guestFetch,
  isGuestLinkEnded,
  readGuestError,
  waitBeforeGuestRetry,
} from "./guestConnection";
import { guestTurnItemSource } from "./guestTurnItemSource";

interface GuestEntry {
  /** Unspent invite from the URL hash, if this load came from a link. */
  readonly credential: string | null;
  readonly shareId: string | null;
}

let capturedEntry: GuestEntry | null = null;

// A reload keeps the tab's session, so it keeps which messages still wait for a row too.
const AWAITING_ROWS_KEY = "mattr:guest-awaiting-rows";
const AWAITING_ROWS_LIMIT = 50;
// Remember the collaborator's display name across shared threads on this browser.
const GUEST_NAME_STORAGE_KEY = "mattr:guest-name:v1";

function readSavedGuestName(): string {
  try {
    return (localStorage.getItem(GUEST_NAME_STORAGE_KEY) ?? "").slice(0, GUEST_NAME_MAX_LENGTH);
  } catch {
    return "";
  }
}

function writeSavedGuestName(name: string) {
  try {
    localStorage.setItem(GUEST_NAME_STORAGE_KEY, name);
  } catch {}
}

function readAwaitingRowIds(): ReadonlySet<GuestMessageId> {
  try {
    const stored: unknown = JSON.parse(sessionStorage.getItem(AWAITING_ROWS_KEY) ?? "[]");
    return new Set(
      Array.isArray(stored)
        ? stored.filter((id) => typeof id === "string").map((id) => GuestMessageId.make(id))
        : [],
    );
  } catch {
    return new Set();
  }
}

function writeAwaitingRowIds(ids: ReadonlySet<GuestMessageId>) {
  try {
    sessionStorage.setItem(AWAITING_ROWS_KEY, JSON.stringify([...ids].slice(-AWAITING_ROWS_LIMIT)));
  } catch {}
}

/**
 * The invite credential travels in the URL hash so it never reaches a server log. It is read
 * once and removed from history, so it lives only in memory.
 */
function takeGuestEntry(): GuestEntry {
  // A malformed fragment is an invalid link, not a crash.
  let credential = "";
  try {
    credential = decodeURIComponent(window.location.hash.slice(1)).trim();
  } catch {}
  const searchShareId = new URLSearchParams(window.location.search).get(GUEST_SHARE_PARAM);
  if (capturedEntry !== null && credential === "" && capturedEntry.shareId === searchShareId) {
    return capturedEntry;
  }
  const shareId = credential !== "" ? inviteShareId(credential) : searchShareId;
  // The share stays in the URL, so a reload or bookmark finds this browser's session for it.
  window.history.replaceState(
    window.history.state,
    "",
    shareId === null
      ? window.location.pathname
      : `${window.location.pathname}?${GUEST_SHARE_PARAM}=${encodeURIComponent(shareId)}`,
  );
  capturedEntry = { credential: credential === "" ? null : credential, shareId };
  return capturedEntry;
}

const decodeHistoryPage = Schema.decodeUnknownOption(
  Schema.toCodecJson(OrchestrationV2ThreadHistoryPage),
);

/** Resolves to the page, or to a message the guest can read. */
async function fetchGuestHistoryPage(
  shareId: string,
  cursor: string,
): Promise<OrchestrationV2ThreadHistoryPage | string> {
  const m = await getMessages();
  const failed = m(msg("Could not load earlier turns. Try again."));
  try {
    const response = await fetch(
      `${GUEST_HISTORY_ROUTE}?${GUEST_SHARE_PARAM}=${encodeURIComponent(shareId)}&cursor=${encodeURIComponent(cursor)}&compactIds=1&compactItemBodies=1`,
    );
    if (!response.ok) return (await readGuestError(response))?.message ?? failed;
    const json: unknown = await response.json().catch(() => null);
    return Option.getOrElse(decodeHistoryPage(json), () => failed);
  } catch {
    return m(msg("Could not reach the server."));
  }
}

/** Why a guest's request failed, in words they can read. */
interface GuestFailure {
  readonly message: string;
  /** Nobody on the owner's computer answered, so it says nothing about the link. */
  readonly unreachable: boolean;
}

/** Resolves to null on success. */
async function postGuest(
  path: "redeem" | `${"messages" | "stop" | "respond"}?${string}`,
  body:
    | typeof GuestRedeemRequest.Encoded
    | typeof GuestStopRequest.Encoded
    | typeof GuestRespondRequest.Encoded
    | FormData,
): Promise<GuestFailure | null> {
  const m = await getMessages();
  const unreachable = { message: m(msg("Could not reach the server.")), unreachable: true };
  try {
    const response = await fetch(
      `${GUEST_ROUTE_PREFIX}/${path}`,
      body instanceof FormData
        ? { method: "POST", body }
        : {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify(body),
          },
    );
    if (response.ok) return null;
    // The tunnel answers for a computer that is away with a page of its own.
    const error = await readGuestError(response);
    return error === null || error.reason === "away"
      ? unreachable
      : { message: error.message, unreachable: false };
  } catch {
    return unreachable;
  }
}

/** A guest route for the share the page shows. */
const guestPath = <Route extends "messages" | "stop" | "respond">(route: Route, shareId: string) =>
  `${route}?${GUEST_SHARE_PARAM}=${encodeURIComponent(shareId)}` as const;

const STATUS_LABEL: Record<ThreadGuestMessageStatus, string | Msg> = {
  pending: msg("Waiting for approval"),
  sent: msg({ context: "message status" })`Sent`,
  dismissed: msg("Not sent"),
};

/** Same column as the owner's timeline, so both views wrap text at the same width. */
const LANE = "chat-content-lane px-4";

type GuestAccess = "checking" | "away" | "session" | "none" | { readonly name: GuestLinkOpens };
/** What a link opens, as the server tells it before the guest joins. */
type GuestLinkOpens = Pick<GuestShareView, "access"> & { readonly hidesEarlier: boolean };

/** Uses this browser's session or the invite, or says why the page can't go in yet. */
async function resolveGuestAccess(shareId: string, credential: string): Promise<GuestAccess> {
  if ((await checkGuestSession(shareId)) === "open") return "session";
  try {
    const response = await guestFetch("redeem", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ credential }),
    });
    if (response.ok) return "session";
    const error = await readGuestError(response);
    if (error?.reason === "name_required") {
      return { name: error.link ?? { access: "full", hidesEarlier: false } };
    }
    return isGuestLinkEnded(error?.reason) ? "none" : "away";
  } catch {
    return "away";
  }
}

export function GuestPage() {
  const gt = useGT();
  // The pages with no chat on them follow a switch between light and dark too.
  useTheme();
  const [{ credential, shareId }] = useState(takeGuestEntry);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- sets default document.title before a thread title loads
  useEffect(() => {
    document.title = APP_DISPLAY_NAME;
  }, []);
  // A browser that already joined this share goes straight back in; a view-only link auto-redeems
  // silently without asking for a name; a collaborative link shows the minimal Join thread card.
  const [access, setAccess] = useState<GuestAccess>(
    shareId === null ? "none" : credential === null ? "session" : "checking",
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- checks existing session or auto-redeems view-only invite and ignores result after cleanup
  useEffect(() => {
    if (shareId === null || credential === null) return;
    const left = new AbortController();
    const enter = async () => {
      for (let attempt = 0; ; attempt++) {
        const next = await resolveGuestAccess(shareId, credential);
        if (left.signal.aborted) return;
        if (next === "session") capturedEntry = { credential: null, shareId };
        setAccess(next);
        if (next !== "away") return;
        await waitBeforeGuestRetry(attempt, left.signal);
        if (left.signal.aborted) return;
      }
    };
    void enter();
    return () => left.abort();
  }, [credential, shareId]);
  // Pasting another guest link into this tab changes only the hash, which does not reload the
  // page; reload so the new invite is read instead of the one already captured.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- hashchange listener reloads the page when another guest link is pasted into this tab
  useEffect(() => {
    const onHashChange = () => {
      if (window.location.hash !== "") window.location.reload();
    };
    window.addEventListener("hashchange", onHashChange);
    return () => window.removeEventListener("hashchange", onHashChange);
  }, []);

  return (
    <div
      data-matter-standalone="page"
      className="flex h-dvh flex-col bg-background text-foreground"
    >
      {access === "checking" ? (
        <Notice title={gt`Connecting...`} />
      ) : access === "away" ? (
        <AwayNotice />
      ) : typeof access === "object" && credential !== null ? (
        <NameForm
          opens={access.name}
          credential={credential}
          onJoined={() => {
            capturedEntry = { credential: null, shareId };
            setAccess("session");
          }}
        />
      ) : access === "session" && shareId !== null ? (
        <GuestSession shareId={shareId} />
      ) : (
        <Notice
          title={gt`This link has ended or is not valid`}
          detail={gt`Ask the owner for a new link.`}
        />
      )}
    </div>
  );
}

function GuestSession({ shareId }: { readonly shareId: string }) {
  const m = useMessages();
  const gt = useGT();
  const [stream, dispatch] = useReducer(applyGuestStreamEvent, null, () => ({
    ...initialGuestStreamState,
    awaitingRowIds: readAwaitingRowIds(),
  }));
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- persists the awaiting row ids to sessionStorage so a reload keeps them
  useEffect(() => writeAwaitingRowIds(stream.awaitingRowIds), [stream.awaitingRowIds]);
  // `opens` counts the times the chat arrived, so what went wrong before the last one is over.
  const [link, setLink] = useState<{
    readonly state: "opening" | "live" | "lost" | "ended";
    readonly opens: number;
  }>({ state: "opening", opens: 0 });
  const connectionRef = useRef<GuestConnection | null>(null);
  const recheck = useStableCallback(() => connectionRef.current?.recheck());
  // A minute early, so a guest whose clock runs behind still reads why the server ended it.
  const expiresAt = stream.view?.expiresAt ?? null;
  const expired = useDeadlinePassed(expiresAt === null ? null : Date.parse(expiresAt) - 60_000);
  // The server ends the link at its time. While nobody can hear it, the page does.
  const outlived = useDeadlinePassed(expiresAt === null ? null : Date.parse(expiresAt));
  if (outlived && link.state === "lost") setLink({ ...link, state: "ended" });
  const linkEnded = link.state === "ended";

  const [historyLoad, setHistoryLoad] = useState<{
    readonly cursor: string;
    readonly error: string | null;
  } | null>(null);
  const snapshotGenRef = useRef(0);
  const historyCursor = stream.historyCursor;
  // A load for an older cursor is stale: a page or a reconnect snapshot moved the cursor on.
  const currentLoad = historyLoad?.cursor === historyCursor ? historyLoad : null;
  const loadingHistory = currentLoad !== null && currentLoad.error === null;
  const historyError = currentLoad?.error ?? null;
  const loadEarlier = async () => {
    if (historyCursor === null || loadingHistory) return;
    const startGen = snapshotGenRef.current;
    let cursor = historyCursor;
    let continuationBudget = EMPTY_EARLIER_HISTORY_CONTINUATION_BUDGET;
    while (true) {
      const request = { cursor, error: null };
      setHistoryLoad(request);
      const result = await fetchGuestHistoryPage(shareId, cursor);
      if (snapshotGenRef.current !== startGen) return;
      if (typeof result === "string") {
        setHistoryLoad((current) =>
          current === request ? { ...request, error: result } : current,
        );
        return;
      }
      if (result.hasMoreHistory && result.nextCursor === cursor) {
        const error = m(msg("Could not load earlier turns. Try again."));
        setHistoryLoad((current) => (current === request ? { ...request, error } : current));
        return;
      }
      dispatch({ type: "history-page", cursor, page: result });
      const nextBudget = nextEarlierHistoryContinuationBudget(result, continuationBudget);
      if (nextBudget === null || result.nextCursor === null) {
        setHistoryLoad((current) => (current === request ? null : current));
        return;
      }
      continuationBudget = nextBudget;
      cursor = result.nextCursor;
    }
  };
  const onLoadEarlier = useStableCallback(() => void loadEarlier());
  const historyControls: MessagesTimelineHistoryControls | undefined =
    historyCursor === null
      ? undefined
      : {
          hasMoreHistory: true,
          loading: loadingHistory,
          error: historyError,
          onLoadEarlier,
        };

  const broadcasting = useBroadcastModeEnabled();
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- sets document.title to the shared thread's title
  useEffect(() => {
    if (stream.view) {
      document.title = broadcasting
        ? APP_DISPLAY_NAME
        : stream.view.hidesEarlier
          ? gt`Shared chat`
          : stream.view.title;
    }
  }, [broadcasting, gt, stream.view]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- opens the guest EventSource stream and closes it on cleanup
  useEffect(() => {
    if (linkEnded) return;
    const connection = connectGuestStream({
      shareId,
      url: `${GUEST_ROUTE_PREFIX}/stream?${GUEST_SHARE_PARAM}=${encodeURIComponent(shareId)}&compactTurnItems=1&dedupeBodies=1&compactIds=1&textDeltas=1&compactItemBodies=1&pruneOffWindowMessages=1`,
      onMessage: (data) => {
        const event = parseGuestStreamEvent(data);
        if (event === null) return "opening";
        const snapshot = event.type === "thread" && event.item.kind === "snapshot";
        if (snapshot) {
          snapshotGenRef.current += 1;
          setHistoryLoad(null);
        }
        dispatch(event);
        return event.type === "ended" ? "ended" : snapshot ? "live" : "opening";
      },
      onState: (state) =>
        setLink(({ opens }) => ({ state, opens: state === "live" ? opens + 1 : opens })),
    });
    connectionRef.current = connection;
    return () => {
      snapshotGenRef.current += 1;
      connectionRef.current = null;
      connection.close();
    };
  }, [linkEnded, shareId]);

  if (stream.ended || (linkEnded && stream.view !== null)) {
    return (
      <Notice
        title={gt`This link has ended`}
        detail={
          expired
            ? gt`It reached its end date. Ask the owner for a new link.`
            : gt`The owner stopped sharing this chat.`
        }
      />
    );
  }
  if (stream.view !== null) {
    if (stream.projection === null) {
      return link.state === "lost" ? <AwayNotice /> : <Notice title={gt`Connecting...`} />;
    }
    return (
      <GuestThread
        view={stream.view}
        projection={stream.projection}
        awaitingRowIds={stream.awaitingRowIds}
        historyControls={historyControls}
        link={{ lost: link.state === "lost", opens: link.opens, recheck }}
      />
    );
  }
  if (link.state === "lost") return <AwayNotice />;
  if (!linkEnded) return <Notice title={gt`Connecting...`} />;
  return (
    <Notice
      title={gt`This link has ended or is not valid`}
      detail={gt`Ask the owner for a new link.`}
    />
  );
}

/** How the page stands with the owner's computer. */
interface GuestLink {
  readonly lost: boolean;
  /** Goes up each time the chat arrives again. */
  readonly opens: number;
  readonly recheck: () => void;
}

/** Nothing to show yet and nobody answers; the page keeps trying behind it. */
function AwayNotice() {
  const gt = useGT();
  return (
    <Notice
      glyph="computer"
      title={gt`Can’t connect to the chat right now`}
      detail={gt`This page keeps trying and opens the chat when the connection is back.`}
    />
  );
}

function Notice({
  title,
  detail,
  glyph = "linkOff",
}: {
  readonly title: string;
  readonly detail?: string;
  readonly glyph?: "linkOff" | "computer";
}) {
  return (
    <main
      className="m-auto flex max-w-sm flex-col gap-1 p-6 text-center"
      data-matter-content-unavailable={detail ? "" : undefined}
    >
      {detail ? <MatterContentUnavailableGlyph kind={glyph} /> : null}
      <p className="text-sm font-medium" data-slot="empty-title">
        {title}
      </p>
      {detail ? (
        <p className="text-xs text-muted-foreground" data-slot="empty-description">
          {detail}
        </p>
      ) : null}
    </main>
  );
}

/** What a guest gets from the link, in one sentence. */
function useGuestLinkSentence(access: ThreadGuestShareAccess): string {
  const gt = useGT();
  switch (access) {
    case "view":
      return gt`This is the owner’s chat with an AI agent. You can read along.`;
    case "propose":
      return gt`This is the owner’s chat with an AI agent. You can read along and suggest messages, which the owner approves first.`;
    case "full":
      return gt`This is the owner’s chat with an AI agent. You can read along and write to the agent.`;
  }
}

function NameForm({
  opens,
  credential,
  onJoined,
}: {
  readonly opens: GuestLinkOpens;
  readonly credential: string;
  readonly onJoined: () => void;
}) {
  const gt = useGT();
  const [name, setName] = useState(readSavedGuestName);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const trimmed = name.trim();
    if (trimmed === "" || submitting) return;
    setSubmitting(true);
    const failure = await postGuest("redeem", { credential, name: trimmed });
    setSubmitting(false);
    if (failure === null) {
      writeSavedGuestName(trimmed);
      onJoined();
    } else {
      setError(failure.message);
    }
  };
  const sentence = useGuestLinkSentence(opens.access);
  return (
    <StandalonePage>
      <StandalonePageHeader
        title={gt`Join a shared chat`}
        description={
          <>
            {sentence}
            {opens.hidesEarlier ? (
              <span className="mt-2 block" data-matter-guest-hides-earlier="">
                <T>The chat is already under way. Earlier messages are hidden.</T>
              </span>
            ) : null}
          </>
        }
      />
      <form className="mt-6 space-y-4" onSubmit={submit}>
        <div className="space-y-2">
          <label className="text-sm font-medium" htmlFor="guest-name">
            <T>Your name</T>
          </label>
          <Input
            id="guest-name"
            autoFocus
            autoComplete="name"
            maxLength={GUEST_NAME_MAX_LENGTH}
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
          <p className="text-xs text-muted-foreground">
            <T>Your name appears beside messages you send.</T>
          </p>
        </div>
        {error !== null ? (
          <Alert variant="error">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        ) : null}
        <div className="flex flex-wrap gap-2">
          <Button type="submit" size="sm" disabled={submitting || name.trim() === ""}>
            <T context="verb, join a shared thread">Join</T>
          </Button>
        </div>
      </form>
    </StandalonePage>
  );
}

/** A turn the owner's Stop would end: one that is starting, running, or waiting. */
const hasLiveRun = (projection: OrchestrationV2ThreadProjection) =>
  projection.runs.some(
    (run) =>
      run.status === "preparing" ||
      run.status === "starting" ||
      run.status === "running" ||
      run.status === "waiting",
  );

/** What a guest reads under a message whose turn hasn't begun. */
function waitingLabel(input: {
  readonly state: "waiting" | "held" | undefined;
  readonly isNextOwn: boolean;
}): string | Msg | undefined {
  if (input.state === undefined) return undefined;
  if (input.state === "held") return msg("Waiting for the owner to resume the agent.");
  return input.isNextOwn
    ? msg("The agent is finishing something else. Your message is next.")
    : msg({ context: "message status" })`Waiting`;
}

/** The owner's timeline, read-only, with the guest's own messages and composer below it. */
function GuestThread({
  view: { shareId, title, guestName, expiresAt, messages, model, access, hidesEarlier },
  projection,
  awaitingRowIds,
  historyControls,
  link,
}: {
  readonly view: GuestShareView;
  readonly projection: OrchestrationV2ThreadProjection;
  readonly awaitingRowIds: GuestStreamState["awaitingRowIds"];
  readonly historyControls: MessagesTimelineHistoryControls | undefined;
  readonly link: GuestLink;
}) {
  const gt = useGT();
  const about = useGuestLinkSentence(access);
  const [guest] = useState({ name: guestName });
  // Files load through the guest route.
  const [attachmentUrls] = useState(() => createGuestAttachmentUrls(shareId));
  // Expanded rows read detail and command output through the guest routes.
  const [turnItemSource] = useState(() => guestTurnItemSource(shareId));
  const openFile = useStableCallback((file: { readonly id: string }) =>
    openInNewTab(guestAttachmentUrl(shareId, file.id)),
  );
  const hostImageUrl = useStableCallback((path: string) => guestMediaUrl(shareId, path));
  const renderHtmlRender = useStableCallback(
    (row: Extract<TimelineRow, { kind: "html-render" }>) => (
      <GuestHtmlRender itemId={row.id} reference={row.htmlRender} shareId={shareId} />
    ),
  );
  return (
    <OwnerMessageAuthorContext
      value={gt({ context: "author of the thread owner's messages, on the guest page" })`Owner`}
    >
      <header className="flex shrink-0 items-center gap-3 border-b border-border px-4 py-2.5">
        <T3Wordmark className="size-5 shrink-0" role="img" aria-label="Matter" />
        <div className="min-w-0 flex-1">
          <h1 className="truncate text-sm font-medium" dir={textDirection(title)}>
            {hidesEarlier ? <T>Shared chat</T> : title}
          </h1>
          <p className="text-xs text-pretty text-muted-foreground" data-matter-guest-about="">
            {about}
          </p>
        </div>
        {link.lost ? (
          <span
            role="status"
            className={cn(
              "shrink-0 text-xs text-warning-foreground",
              // The message box says it on a phone, where a wider word here would rewrap the header.
              access !== "view" && "max-sm:sr-only",
            )}
          >
            <T>Reconnecting…</T>
          </span>
        ) : null}
        <ExpiryLabel
          expiresAt={expiresAt}
          className={
            !link.lost
              ? undefined
              : access === "view" || expiresAt === null
                ? "hidden"
                : "sm:hidden"
          }
        />
      </header>
      <main className="flex min-h-0 flex-1 flex-col">
        {hidesEarlier ? (
          <p
            className={cn(LANE, "shrink-0 pt-4 pb-3 text-center text-xs text-muted-foreground")}
            data-matter-guest-hides-earlier=""
          >
            <T>You’re joining a chat already under way. Earlier messages are hidden.</T>
          </p>
        ) : null}
        <TimelineReconnectingCtx value={link.lost}>
          <HostImageUrlContext value={hostImageUrl}>
            <ReadOnlyThreadTimeline
              // No ":" so the timeline finds no environment thread behind the key.
              threadKey={`guest-${shareId}`}
              projection={projection}
              historyControls={historyControls}
              turnItemSource={turnItemSource}
              attachmentUrls={attachmentUrls}
              onImageExpand={openExpandedImage}
              onFileOpen={openFile}
              renderHtmlRender={renderHtmlRender}
              hideEmptyPlaceholder={hidesEarlier === true}
              guest={guest}
              renderFooter={(items) => {
                const unplaced = unplacedGuestMessages(messages, items, awaitingRowIds);
                const queued = queuedGuestMessages(projection);
                const next = unplaced.find((message) => queued.has(message.id));
                return unplaced.length === 0 ? null : (
                  <ol className="chat-content-lane flex flex-col gap-4 pb-4">
                    {unplaced.map((message) => (
                      <li key={message.id}>
                        <UnplacedGuestMessage
                          shareId={shareId}
                          message={message}
                          viewerName={guestName}
                          waiting={waitingLabel({
                            state: queued.get(message.id),
                            isNextOwn: message === next && isOwnMessage(message, guestName),
                          })}
                        />
                      </li>
                    ))}
                  </ol>
                );
              }}
            >
              {({ scroll }) => (
                <div
                  className={cn(LANE, "flex shrink-0 flex-col gap-2 pb-4")}
                  data-matter-guest-composer=""
                >
                  {access === "full" ? (
                    <GuestPendingRequests
                      projection={projection}
                      respond={async (body) => {
                        const failure = await postGuest(guestPath("respond", shareId), {
                          shareId,
                          ...body,
                        });
                        if (failure?.unreachable) link.recheck();
                        return failure?.message ?? null;
                      }}
                    />
                  ) : null}
                  {access === "view" ? (
                    <p
                      className="rounded-2xl border border-border px-4 py-3 text-center text-xs text-muted-foreground"
                      data-matter-guest-view-only=""
                    >
                      <T>You have view-only access to this chat.</T>
                    </p>
                  ) : (
                    <GuestComposer
                      guestName={guestName}
                      shareId={shareId}
                      model={model}
                      access={access}
                      running={hasLiveRun(projection)}
                      scroll={scroll}
                      link={link}
                    />
                  )}
                </div>
              )}
            </ReadOnlyThreadTimeline>
          </HostImageUrlContext>
        </TimelineReconnectingCtx>
      </main>
    </OwnerMessageAuthorContext>
  );
}

function ExpiryLabel({
  expiresAt,
  className,
}: {
  readonly expiresAt: string | null;
  readonly className?: string | undefined;
}) {
  const expired = useDeadlinePassed(expiresAt === null ? null : Date.parse(expiresAt));
  const nowMinute = useNowMinute();
  const m = useMessages();
  return (
    <span className={cn("shrink-0 text-xs text-muted-foreground tabular-nums", className)}>
      {expiresAt === null
        ? m(msg({ context: "shared thread status, live updates without expiry" })`Live`)
        : expired
          ? m(msg("Expired"))
          : formatGuestExpiry(expiresAt, Date.parse(`${nowMinute}Z`), m)}
    </span>
  );
}

const BUBBLE =
  "flex min-w-0 max-w-[80%] flex-col gap-2 rounded-2xl p-3 text-sm whitespace-pre-wrap [overflow-wrap:anywhere]";

const openInNewTab = (url: string) => window.open(url, "_blank", "noopener,noreferrer");
/** Guests have no image viewer; the browser shows the picture in its own tab. */
const openExpandedImage = (preview: ExpandedImagePreview) => {
  const src = preview.images[preview.index]?.src;
  if (src) openInNewTab(src);
};

const isOwnMessage = (message: ThreadGuestMessage, viewerName: string | null) =>
  message.guestName === undefined || message.guestName === viewerName;

/** A guest message the owner has not sent yet, or chose not to send. */
function UnplacedGuestMessage({
  shareId,
  message,
  viewerName,
  waiting,
}: {
  readonly shareId: GuestShareView["shareId"];
  readonly message: ThreadGuestMessage;
  readonly viewerName: string | null;
  /** Said in place of "Sent" while its turn waits. */
  readonly waiting: string | Msg | undefined;
}) {
  // A dismissed message's files are deleted, so only their names remain.
  const served = message.status !== "dismissed";
  const gt = useGT();
  const m = useMessages();
  const url = (attachment: { readonly id: string }) => guestAttachmentUrl(shareId, attachment.id);
  const authorLabel =
    message.guestName !== undefined && !isOwnMessage(message, viewerName)
      ? message.guestName
      : gt({ context: "the guest's own messages" })`You`;
  return (
    <div className="flex flex-col items-end gap-1">
      <GuestMessageName name={authorLabel} />
      <div
        className={cn(
          BUBBLE,
          guestBubbleClassName(message.status !== "sent"),
          message.status === "dismissed" ? "text-muted-foreground" : "text-message-foreground",
        )}
      >
        <GuestMessageAttachments
          attachments={message.attachments ?? []}
          imageUrl={(attachment) => (served ? url(attachment) : undefined)}
          onOpenImage={(attachment) => openInNewTab(url(attachment))}
          {...(served ? { fileHref: url } : {})}
        />
        {message.text ? <span>{message.text}</span> : null}
      </div>
      <p
        className="me-1 text-2xs text-muted-foreground"
        role={waiting === undefined ? undefined : "status"}
      >
        {m(waiting ?? STATUS_LABEL[message.status])}
      </p>
    </div>
  );
}

/** The thread's model, labeled as the owner's composer labels it, with no way to change it. */
function GuestModelLabel({ model }: { readonly model: GuestThreadModel }) {
  const label = getTriggerDisplayModelName({ slug: model.name, ...model }, model.driver);
  const fullLabel = getDisplayModelName({ slug: model.name, ...model });
  const gt = useGT();
  return (
    <ComposerControl
      render={<span />}
      aria-label={gt`Model: ${{ model: fullLabel }}`}
      className="pointer-events-none min-w-0 shrink"
    >
      {model.driver === null ? null : (
        <ProviderInstanceIcon
          driverKind={model.driver}
          displayName={label}
          className="size-4"
          iconClassName="size-4"
        />
      )}
      <span className="min-w-0 truncate" data-chat-provider-model-picker-label="true">
        {label}
      </span>
    </ComposerControl>
  );
}

/** Beside the buttons, or on a line of its own over them where a phone has no room for it. */
const HINT = "min-w-0 flex-1 text-xs max-sm:-order-1 max-sm:basis-full";

interface StagedFile {
  readonly key: string;
  readonly file: File;
}

/** A staged image's thumbnail; its object URL lives as long as the element. */
function StagedImage({ file }: { readonly file: File }) {
  return (
    <img
      alt={file.name}
      className="size-full object-cover"
      ref={(image) => {
        if (!image) return;
        const url = URL.createObjectURL(file);
        image.src = url;
        return () => URL.revokeObjectURL(url);
      }}
    />
  );
}

function GuestComposer({
  guestName,
  shareId,
  model,
  access,
  running,
  scroll,
  link,
}: {
  readonly shareId: GuestShareView["shareId"];
  readonly model: GuestThreadModel;
  readonly access: Exclude<ThreadGuestShareAccess, "view">;
  /** A full-access guest can stop the turn that is running. */
  readonly running: boolean;
  readonly guestName: GuestShareView["guestName"];
  readonly scroll: ChatScrollView;
  readonly link: GuestLink;
}) {
  const gt = useGT();
  const m = useMessages();
  const locale = useFormattingLocale();
  const [text, setText] = useState("");
  const [files, setFiles] = useState<ReadonlyArray<StagedFile>>([]);
  const [sending, setSending] = useState(false);
  // `until` is the arrival of the chat that settles it: a lost connection is over once it's back.
  const [problem, setProblem] = useState<{
    readonly message: string;
    readonly until: number | null;
  } | null>(null);
  const error = problem?.until === null || link.opens < (problem?.until ?? 0) ? problem : null;
  const setError = (message: string | null) =>
    setProblem(message === null ? null : { message, until: null });
  const report = (failure: GuestFailure | null) => {
    setProblem(
      failure && {
        message: failure.message,
        until: failure.unreachable ? link.opens + 1 : null,
      },
    );
    if (failure?.unreachable) link.recheck();
  };
  const fileInputRef = useRef<HTMLInputElement>(null);
  const nextFileKey = useRef(0);
  const textEdits = useRef(0);
  const { resolvedTheme } = useTheme();
  const addFiles = (added: ReadonlyArray<File>) => {
    if (added.length === 0) return;
    const next = [
      ...files,
      ...added.map((file) => ({ key: `staged-${nextFileKey.current++}`, file })),
    ];
    const problem = guestFilesProblem(
      next.map((staged) => staged.file),
      m,
    );
    setError(problem);
    if (problem === null) setFiles(next);
  };
  const send = async () => {
    const trimmed = text.trim();
    if ((trimmed === "" && files.length === 0) || sending || link.lost) return;
    setSending(true);
    const sentFiles = files;
    const sentTextEdit = textEdits.current;
    const form = new FormData();
    form.append("shareId", shareId);
    form.append("text", trimmed);
    for (const staged of sentFiles) form.append("file", staged.file, staged.file.name);
    const cancel =
      guestName && scroll.expectGuest(guestName, trimmed, access !== "full" || running);
    const failure = await postGuest(guestPath("messages", shareId), form);
    setSending(false);
    report(failure);
    // Keep anything typed or attached while the request was in flight.
    if (failure === null) {
      if (textEdits.current === sentTextEdit) setText("");
      setFiles((current) => current.filter((staged) => !sentFiles.includes(staged)));
    } else if (cancel) cancel();
  };
  const [stopping, setStopping] = useState(false);
  const stop = async () => {
    setStopping(true);
    report(await postGuest(guestPath("stop", shareId), { shareId }));
    setStopping(false);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    // Same as the app composer: Enter sends, Shift/Alt+Enter and IME composition are left alone.
    if (
      event.key === "Enter" &&
      !event.shiftKey &&
      !event.altKey &&
      !event.nativeEvent.isComposing
    ) {
      event.preventDefault();
      if (!event.repeat) void send();
    }
  };
  // As in the app composer: pasted images attach, and other files attach when no text came along.
  const onPaste = (event: ClipboardEvent<HTMLTextAreaElement>) => {
    const pasted = Array.from(event.clipboardData.files);
    const hasImage = pasted.some((file) => file.type.startsWith("image/"));
    if (pasted.length === 0 || (!hasImage && event.clipboardData.getData("text/plain") !== "")) {
      return;
    }
    event.preventDefault();
    addFiles(pasted);
  };
  return (
    <form
      className="flex flex-col gap-2 rounded-3xl border border-border bg-card px-4 pt-3 pb-2.5 shadow-composer dark:shadow-composer-dark"
      onSubmit={(event) => {
        event.preventDefault();
        void send();
      }}
      onDragOver={(event) => {
        if (event.dataTransfer.types.includes("Files")) event.preventDefault();
      }}
      onDrop={(event) => {
        if (event.dataTransfer.files.length === 0) return;
        event.preventDefault();
        addFiles(Array.from(event.dataTransfer.files));
      }}
    >
      {files.length > 0 ? (
        <ul className="flex flex-wrap gap-2" aria-label={gt`Attached files`}>
          {files.map((staged) => (
            <li
              key={staged.key}
              className="flex h-14 min-w-0 items-center gap-2 overflow-hidden rounded-lg border border-border/80 bg-background/70 pe-1"
            >
              {staged.file.type.startsWith("image/") ? (
                <span className="size-14 shrink-0">
                  <StagedImage file={staged.file} />
                </span>
              ) : (
                <span className="flex min-w-0 items-center gap-2 ps-2 text-sm">
                  <PierreEntryIcon pathValue={staged.file.name} kind="file" theme={resolvedTheme} />
                  <span className="max-w-40 truncate" dir={textDirection(staged.file.name)}>
                    {staged.file.name}
                  </span>
                  <span className="shrink-0 text-xs text-muted-foreground">
                    {formatAttachmentSize(staged.file.size, m, locale)}
                  </span>
                </span>
              )}
              <Button
                size="icon-xs"
                variant="ghost-muted"
                aria-label={gt`Remove ${{ name: staged.file.name }}`}
                onClick={() => {
                  setError(null);
                  setFiles((current) => current.filter((candidate) => candidate !== staged));
                }}
              >
                <XIcon />
              </Button>
            </li>
          ))}
        </ul>
      ) : null}
      <textarea
        aria-label={gt({ context: "message input" })`Message`}
        placeholder={gt({ context: "message input" })`Message`}
        rows={2}
        dir={markdownProseDirection(text)}
        maxLength={GUEST_MESSAGE_MAX_LENGTH}
        value={text}
        onChange={(event) => {
          textEdits.current += 1;
          setText(event.target.value);
        }}
        onKeyDown={onKeyDown}
        onPaste={onPaste}
        className="max-h-60 min-h-12 w-full resize-none bg-transparent text-base outline-none sm:text-sm field-sizing-content placeholder:text-placeholder"
      />
      <div className="flex items-center gap-3 max-sm:flex-wrap" data-matter-guest-actions="">
        <input
          ref={fileInputRef}
          type="file"
          multiple
          hidden
          aria-label={gt`Files to attach`}
          onChange={(event) => {
            addFiles(Array.from(event.target.files ?? []));
            // The same file can be picked again after it is removed.
            event.target.value = "";
          }}
        />
        <ComposerControl
          aria-label={gt`Attach files`}
          onClick={() => fileInputRef.current?.click()}
        >
          <ComposerControlIcon icon={PaperclipIcon} />
        </ComposerControl>
        <GuestModelLabel model={model} />
        {link.lost ? (
          <p className={cn(HINT, "text-warning-foreground")}>
            <T>Connection lost. What you typed stays here.</T>
          </p>
        ) : error ? (
          <p role="alert" className={cn(HINT, "text-destructive")}>
            {error.message}
          </p>
        ) : (
          <p className={cn(HINT, "text-muted-foreground")}>
            {access === "full" ? (
              <T>Messages go straight to the agent</T>
            ) : (
              <T>The owner approves each message</T>
            )}
          </p>
        )}
        <span className="ms-auto flex shrink-0 items-center gap-3">
          {access === "full" && running ? (
            <StopGenerationButton
              stopPhase={stopping ? "pending" : null}
              canOperateThread={!link.lost}
              insidePendingAction={false}
              stopShortcutLabel={null}
              preserveComposerFocusOnPointerDown
              onStop={() => void stop()}
            />
          ) : null}
          <button
            type="submit"
            aria-label={gt({ context: "verb, sends the message" })`Send`}
            disabled={sending || link.lost || (text.trim() === "" && files.length === 0)}
            className="flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-full bg-message-action text-message-action-foreground shadow-xs hover:bg-message-action-hover focus-visible:outline-2 focus-visible:outline-ring disabled:pointer-events-none disabled:opacity-64"
          >
            <ArrowUpIcon aria-hidden className="size-4" />
          </button>
        </span>
      </div>
    </form>
  );
}
