import {
  ASIDE_CHILDREN_TAKE_MESSAGES,
  ASIDE_STATUS_KIND,
  asideSendMode,
  groupAsideSessions,
  formatAsideModelLabel,
  isAsideEffort,
} from "@t3tools/client-runtime/matter/aside";
import { EnvironmentId, ThreadId, type AsideSession } from "@t3tools/contracts";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { Link, useNavigate } from "@tanstack/react-router";
import { T, useGT, useMessages } from "gt-react";
import {
  ArchiveIcon,
  CheckIcon,
  ChevronDownIcon,
  CircleAlertIcon,
  ClockIcon,
  SquarePenIcon,
  CornerLeftUpIcon,
  ExternalLinkIcon,
  GlobeIcon,
  SquareIcon,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { requestConfirmDialog } from "../../confirmDialog";
import { answerAsideQuestion, runAsideAction, sendAsideMessage } from "../../addons/asideApi";
import { type MatterApiConfig, useMatterApiConfig } from "../../addons/matterApi";
import { environmentCatalog } from "../../connection/catalog";
import { isElectron } from "../../env";
import { randomUUID } from "../../lib/utils";
import { usePrimaryEnvironment } from "../../state/environments";
import { useAtomCommand } from "../../state/use-atom-command";
import { ComposerBannerStack, type ComposerBannerStackItem } from "../chat/ComposerBannerStack";
import { MatterQuestionsCard } from "../chat/MatterQuestionsCard.matter";
import {
  cloudEchoId,
  cloudEchoMessage,
  pendingCloudEchoes,
  userItemIds,
  withCloudEchoIds,
  type CloudEcho,
} from "../cloud/claudeCloudTranscript.logic";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "../ui/empty";
import {
  Menu,
  MenuTrigger,
  MenuPopup,
  MenuItem,
  MenuItemLabel,
  MenuSearchInput,
  MenuSeparator,
} from "../ui/menu";
import { SidebarInset } from "../ui/sidebar";
import { Spinner } from "../ui/spinner";
import { toastManager } from "../ui/toast";
import {
  WorkspaceBreadcrumb,
  WorkspaceBreadcrumbItem,
  WorkspaceBreadcrumbSeparator,
  WorkspaceBreadcrumbText,
} from "../WorkspaceBreadcrumb";
import { WorkspacePageHeader } from "../WorkspacePageHeader";
import { AsideComposer } from "./AsideComposer";
import { ASIDE_EFFORT_LABELS } from "./AsideLaunchControls";
import { ASIDE_ACTIVITY_LABELS, asidePendingUserInput, asideThreadKey } from "./asideChat.logic";
import {
  asideErrorText,
  forgetAsideSession,
  peekAsideLaunchEcho,
  pollAsideTranscriptSoon,
  refreshAsideList,
  retainAsideSessions,
  retainAsideTranscript,
  useAsideSessionsState,
  useAsideTranscript,
} from "./asideStore";
import { useMarkAsideSeen } from "./asideSeen";
import type { ChatScrollView } from "../chat/chatScrollView";
import { AsideTimeline } from "./AsideTimeline";

const NO_MESSAGES: ReadonlyArray<never> = [];
const NO_ANSWERS = {};
const NO_ENVIRONMENT_ID = EnvironmentId.make("guest");

async function settle<A>(
  request: Promise<A>,
): Promise<
  { readonly ok: true; readonly value: A } | { readonly ok: false; readonly error: string }
> {
  try {
    return { ok: true, value: await request };
  } catch (cause) {
    return { ok: false, error: asideErrorText(cause) };
  }
}

/** An Aside chat in Matter's page card: its transcript, live, and a composer to reply. */
export function AsideChatView({ sessionId }: { sessionId: string }) {
  const gt = useGT();
  const config = useMatterApiConfig();
  const primaryEnvironment = usePrimaryEnvironment();
  const retryNow = useAtomCommand(environmentCatalog.retryNow);
  const listed = useAsideSessionsState().sessions?.find((entry) => entry.id === sessionId);
  const transcript = useAsideTranscript(sessionId);
  const session = transcript.session ?? listed ?? null;
  const parentId = session?.parentId ?? null;
  useMarkAsideSeen(session);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- follows the chat's transcript on the server while the page is open
  useEffect(() => {
    if (config === null) return;
    return retainAsideTranscript(config, sessionId);
  }, [config, sessionId]);

  return (
    <SidebarInset className="h-dvh min-h-0 overflow-hidden overscroll-y-none">
      <WorkspacePageHeader electron={isElectron}>
        <WorkspaceBreadcrumb ariaLabel={gt`Aside breadcrumb`} className="flex-1">
          <AsideCrumb currentId={sessionId} />
          <WorkspaceBreadcrumbSeparator>
            <WorkspaceBreadcrumbText>/</WorkspaceBreadcrumbText>
          </WorkspaceBreadcrumbSeparator>
          <WorkspaceBreadcrumbItem current className="min-w-10 flex-1 gap-2">
            <h1 className="min-w-0">
              <WorkspaceBreadcrumbText>
                {session?.title || gt`Untitled Aside chat`}
              </WorkspaceBreadcrumbText>
            </h1>
            {session && session.activity !== "idle" && !transcript.error && config ? (
              <AsideSessionPills session={session} />
            ) : null}
          </WorkspaceBreadcrumbItem>
        </WorkspaceBreadcrumb>
        {config !== null && session !== null ? (
          <AsideSessionActions config={config} session={session} parentId={parentId} />
        ) : null}
      </WorkspacePageHeader>

      {/* Single child under WorkspacePageHeader so Matter's shell.css wraps the body in its card. */}
      <div className="relative flex min-h-0 flex-1 flex-col bg-background">
        {config === null && !transcript.loaded && !peekAsideLaunchEcho(sessionId) ? (
          primaryEnvironment?.connection.phase === "connecting" ? (
            <AsideLoading />
          ) : (
            <Empty className="flex-1">
              <EmptyHeader>
                <EmptyTitle>
                  {primaryEnvironment
                    ? gt`${{ label: primaryEnvironment.label }} is offline`
                    : gt`No computer connected`}
                </EmptyTitle>
                <EmptyDescription>
                  {gt`It may be asleep or off the network. Reconnect to load this chat.`}
                </EmptyDescription>
              </EmptyHeader>
              {primaryEnvironment ? (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => void retryNow(primaryEnvironment.environmentId)}
                >
                  {gt`Try again`}
                </Button>
              ) : (
                <Button size="sm" variant="outline" render={<Link to="/settings/connections" />}>
                  {gt`Open Machines`}
                </Button>
              )}
            </Empty>
          )
        ) : !transcript.loaded && !peekAsideLaunchEcho(sessionId) ? (
          <AsideLoading />
        ) : (
          <AsideChatBody
            key={sessionId}
            config={config}
            sessionId={sessionId}
            session={session}
            parentId={parentId}
          />
        )}
      </div>
    </SidebarInset>
  );
}

export function AsideCrumb({ currentId }: { currentId?: string }) {
  const gt = useGT();
  const m = useMessages();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const { sessions, error } = useAsideSessionsState();
  const config = useMatterApiConfig();
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps history available even with the sidebar closed on the new chat page
  useEffect(() => (config ? retainAsideSessions(config) : undefined), [config]);
  const search = query.trim().toLocaleLowerCase();
  const chats = groupAsideSessions(open ? (sessions ?? []) : []).filter(({ session }) =>
    session.title.toLocaleLowerCase().includes(search),
  );
  return (
    <WorkspaceBreadcrumbItem className="shrink-0 [-webkit-app-region:no-drag]">
      <Menu
        onOpenChange={(next) => {
          setOpen(next);
          if (!next) setQuery("");
        }}
      >
        <MenuTrigger render={<Button size="xs" variant="ghost" aria-label={gt`Aside chats`} />}>
          <GlobeIcon aria-hidden="true" />
          <span className="hidden sm:inline">{gt`Aside`}</span>
          <ChevronDownIcon aria-hidden="true" />
        </MenuTrigger>
        <MenuPopup align="start">
          <div className="w-[min(21rem,calc(100vw-3rem))]">
            <MenuSearchInput
              autoFocus
              placeholder={gt`Search`}
              aria-label={gt`Search`}
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
            <MenuItem onClick={() => void navigate({ to: "/aside/new" })}>
              <SquarePenIcon aria-hidden />
              {gt`New Aside chat`}
            </MenuItem>
            {error ? (
              <MenuItem onClick={() => void refreshAsideList()}>
                <CircleAlertIcon aria-hidden />
                {gt`Retry`}
              </MenuItem>
            ) : null}
            {chats.length > 0 ? <MenuSeparator /> : null}
            {chats.map(({ session, activity }) => (
              <MenuItem
                key={session.id}
                onClick={() =>
                  void navigate({ to: "/aside/$sessionId", params: { sessionId: session.id } })
                }
              >
                <CheckIcon aria-hidden className={currentId === session.id ? "" : "invisible"} />
                <MenuItemLabel>{session.title || gt`Untitled Aside chat`}</MenuItemLabel>
                <span className="ml-auto shrink-0 text-xs text-muted-foreground">
                  {activity === "idle"
                    ? new Date(session.updatedAt).toLocaleDateString(undefined, {
                        month: "short",
                        day: "numeric",
                      })
                    : m(ASIDE_ACTIVITY_LABELS[activity])}
                </span>
              </MenuItem>
            ))}
            {search && chats.length === 0 ? <MenuItem disabled>{gt`No results`}</MenuItem> : null}
          </div>
        </MenuPopup>
      </Menu>
    </WorkspaceBreadcrumbItem>
  );
}

function AsideLoading() {
  return (
    <div className="flex flex-1 items-center justify-center gap-2 text-sm text-muted-foreground">
      <Spinner size="sm" aria-hidden="true" />
      <span role="status">
        <T>Loading chat…</T>
      </span>
    </div>
  );
}

function AsideSessionPills({ session }: { session: AsideSession }) {
  const m = useMessages();
  return (
    <Badge
      variant={
        session.activity === "failed"
          ? "error"
          : session.activity === "needs_input"
            ? "warning"
            : session.activity === "running"
              ? "info"
              : "outline"
      }
      data-matter-status={ASIDE_STATUS_KIND[session.activity]}
    >
      {m(ASIDE_ACTIVITY_LABELS[session.activity])}
    </Badge>
  );
}

function AsideSessionActions({
  config,
  session,
  parentId,
}: {
  config: MatterApiConfig;
  session: AsideSession;
  parentId: string | null;
}) {
  const gt = useGT();
  const navigate = useNavigate();
  const [busy, setBusy] = useState<"stop" | "archive" | "open" | null>(null);
  const running =
    (parentId !== null && session.activity === "running") || session.activity === "needs_input";

  const act = async (action: "stop" | "archive" | "open") => {
    if (action === "archive") {
      const confirmed = await requestConfirmDialog(
        gt`Archive this chat?\nIt moves to Aside's archive on the Mac and leaves this list.`,
        {
          initialFocus: "confirm",
          confirmLabel: gt({ context: "verb, archives the chat" })`Archive`,
        },
      );
      if (confirmed === false) return;
    }
    setBusy(action);
    const result = await settle(runAsideAction(config, { sessionId: session.id, action }));
    setBusy(null);
    if (!result.ok) {
      toastManager.add({
        type: "error",
        title:
          action === "stop"
            ? gt`Couldn't stop the chat`
            : action === "open"
              ? gt`Couldn't open Aside`
              : gt`Couldn't archive the chat`,
        description: result.error,
      });
      return;
    }
    if (action === "open") {
      toastManager.add({ type: "success", title: gt`Opened in Aside` });
      return;
    }
    if (action === "stop") {
      pollAsideTranscriptSoon(session.id);
      return;
    }
    forgetAsideSession(session.id);
    toastManager.add({ type: "success", title: gt`Archived in Aside` });
    await navigate({ to: "/aside/new" });
  };

  return (
    <div className="flex shrink-0 items-center gap-1 [-webkit-app-region:no-drag]">
      {parentId !== null ? (
        <Button
          size="xs"
          variant="outline"
          data-aside-open-parent=""
          aria-label={gt`Open parent`}
          render={<Link to="/aside/$sessionId" params={{ sessionId: parentId }} />}
        >
          <CornerLeftUpIcon aria-hidden="true" />
          <span className="hidden sm:inline">{gt`Open parent`}</span>
        </Button>
      ) : null}
      {running ? (
        <Button
          size="xs"
          variant="outline"
          data-aside-header-stop=""
          disabled={busy !== null}
          onClick={() => void act("stop")}
        >
          <SquareIcon aria-hidden="true" />
          <span>{gt({ context: "verb, stops the running agent" })`Stop`}</span>
        </Button>
      ) : null}
      <Button
        size="xs"
        variant="outline"
        data-aside-open-in-aside=""
        disabled={busy !== null}
        aria-label={gt`Open in Aside`}
        onClick={() => void act("open")}
      >
        <ExternalLinkIcon aria-hidden="true" />
        <span className="hidden sm:inline">{gt`Open in Aside`}</span>
      </Button>
      {parentId !== null ? null : (
        <Button
          size="xs"
          variant="outline"
          data-aside-archive=""
          disabled={busy !== null}
          aria-label={gt`Archive chat`}
          onClick={() => void act("archive")}
        >
          <ArchiveIcon aria-hidden="true" />
          <span className="hidden sm:inline">{gt({
            context: "verb, archives the chat",
          })`Archive`}</span>
        </Button>
      )}
    </div>
  );
}

function AsideChatBody({
  config,
  sessionId,
  session,
  parentId,
}: {
  config: MatterApiConfig | null;
  sessionId: string;
  session: AsideSession | null;
  parentId: string | null;
}) {
  const gt = useGT();
  const transcript = useAsideTranscript(sessionId);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const [draft, setDraft] = useState("");
  const [echoes, setEchoes] = useState<ReadonlyArray<CloudEcho>>(() => {
    const launched = peekAsideLaunchEcho(sessionId);
    return launched ? [launched] : [];
  });
  const [sendError, setSendError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [stopError, setStopError] = useState<string | null>(null);
  const [questionIndex, setQuestionIndex] = useState(0);
  const [openingAside, setOpeningAside] = useState(false);
  const hostLabel = usePrimaryEnvironment()?.label ?? null;

  const m = useMessages();
  const level = session?.model?.thinkingLevel ?? null;
  const model = !session?.model
    ? null
    : formatAsideModelLabel(
        session.model.modelId,
        isAsideEffort(level) ? m(ASIDE_EFFORT_LABELS[level]) : level,
      );
  const activity = session?.activity ?? null;
  const waiting = pendingCloudEchoes(echoes, transcript.rows);
  const running = activity === "running";
  const isWorking =
    transcript.error === null && (running || (waiting.length > 0 && activity !== "failed"));
  const shownWaiting = waiting.filter((echo) => !echo.queued);
  const optimisticMessages =
    shownWaiting.length === 0 ? NO_MESSAGES : shownWaiting.map(cloudEchoMessage);
  const rows = withCloudEchoIds(echoes, transcript.rows);
  const workStartedAt = isWorking
    ? (transcript.workStartedAt ?? waiting.at(-1)?.createdAt ?? session?.updatedAt ?? null)
    : null;

  const pendingQuestion = transcript.pendingQuestion;
  const pendingInput =
    pendingQuestion === null
      ? null
      : asidePendingUserInput(pendingQuestion, session?.updatedAt ?? new Date(0).toISOString());
  // A question answered and since replaced (or gone) clears the card's local state.
  const [shownQuestionId, setShownQuestionId] = useState<string | null>(null);
  const questionId = pendingQuestion?.toolCallId ?? null;
  if (questionId !== shownQuestionId) {
    setShownQuestionId(questionId);
    setQuestionIndex(0);
  }

  const send = async (text: string, mode: "resume" | "queue" | "steer", scroll: ChatScrollView) => {
    if (!config || sending) return false;
    setSending(true);
    const echo: CloudEcho = {
      id: randomUUID(),
      text,
      createdAt: new Date().toISOString(),
      knownUserItemIds: userItemIds(transcript.rows),
      queued: mode !== "resume",
    };
    setEchoes((current) => [...current, echo]);
    if (echo.queued) scroll.queue(cloudEchoId(echo));
    else scroll.send(cloudEchoId(echo));
    setSendError(null);
    const result = await settle(sendAsideMessage(config, { sessionId, prompt: text, mode }));
    setSending(false);
    if (!result.ok) {
      scroll.failed(cloudEchoId(echo));
      setEchoes((current) => current.filter((entry) => entry.id !== echo.id));
      setSendError(result.error);
      return false;
    }
    pollAsideTranscriptSoon(sessionId);
    return true;
  };

  const stop = async () => {
    if (!config) return;
    setStopping(true);
    setStopError(null);
    const result = await settle(runAsideAction(config, { sessionId, action: "stop" }));
    setStopping(false);
    if (!result.ok) setStopError(result.error);
    pollAsideTranscriptSoon(sessionId);
  };

  // Only Aside can answer its question, so the card hands off there.
  const openQuestionInAside = async () => {
    if (!config) return;
    setOpeningAside(true);
    const result = await settle(answerAsideQuestion(config, sessionId));
    setOpeningAside(false);
    if (!result.ok) {
      toastManager.add({
        type: "error",
        title: gt`Couldn't open Aside`,
        description: result.error,
      });
      return;
    }
    toastManager.add({
      type: "success",
      title: hostLabel ? gt`Opened in Aside on ${{ host: hostLabel }}` : gt`Opened in Aside`,
    });
  };

  const readOnly = parentId !== null && !ASIDE_CHILDREN_TAKE_MESSAGES;
  const notices: Array<ComposerBannerStackItem> = [];
  if (activity === "failed" && transcript.error === null && !readOnly) {
    notices.push({
      id: "failed",
      variant: "error",
      icon: <CircleAlertIcon />,
      title: gt`This chat stopped with an error`,
      description: gt`Send a message to try again.`,
    });
  }
  if (transcript.error !== null) {
    notices.push({
      id: "read-error",
      variant: "warning",
      icon: <CircleAlertIcon />,
      title: transcript.missing
        ? gt`This chat is unavailable in Aside`
        : gt`Couldn't read the latest messages`,
      description: transcript.missing
        ? gt`It may have been archived or deleted. Retry to check again.`
        : readOnly
          ? undefined
          : gt`Retry to reconnect before sending. Your draft stays here.`,
      actions: (
        <Button
          type="button"
          size="xs"
          variant="outline"
          disabled={!config}
          onClick={() => pollAsideTranscriptSoon(sessionId)}
        >{gt`Retry`}</Button>
      ),
    });
  }
  for (const echo of waiting) {
    if (!echo.queued) continue;
    notices.push({
      id: echo.id,
      variant: "info",
      icon: <ClockIcon />,
      title: <span className="line-clamp-2">{echo.text}</span>,
      description: gt`Queued`,
    });
  }
  const actionError = sendError ?? stopError;
  if (actionError !== null) {
    notices.push({
      id: "send-error",
      variant: "error",
      icon: <CircleAlertIcon />,
      title: sendError !== null ? gt`Couldn't send your message` : gt`Couldn't stop the chat`,
      description: actionError,
      dismissLabel: gt`Dismiss error`,
      onDismiss: () => {
        setSendError(null);
        setStopError(null);
      },
    });
  }

  const questions =
    pendingInput === null ? null : (
      <MatterQuestionsCard
        key={pendingInput.requestId}
        prompt={pendingInput}
        cwd={undefined}
        threadRef={scopeThreadRef(NO_ENVIRONMENT_ID, ThreadId.make(asideThreadKey(sessionId)))}
        disabled={false}
        isResponding={false}
        answers={NO_ANSWERS}
        questionIndex={questionIndex}
        answerElsewhere={{
          label: gt`Answer in Aside`,
          note: hostLabel
            ? gt`Waiting for your answer in Aside on ${{ host: hostLabel }}`
            : gt`Waiting for your answer in Aside`,
          busy: openingAside,
          onAnswer: () => void openQuestionInAside(),
        }}
        onToggleOption={() => false}
        onChangeCustomAnswer={() => {}}
        onAdvance={() =>
          setQuestionIndex(Math.min(pendingInput.questions.length - 1, questionIndex + 1))
        }
        onPrevious={() => setQuestionIndex(Math.max(0, questionIndex - 1))}
        onDismiss={() => {}}
      />
    );

  return (
    <div
      data-chat-canvas
      className="flex h-full min-h-0 flex-col [--chat-lane-inset-end:0px] [--chat-lane-inset-start:0px] [--chat-timeline-gutter:0px]"
    >
      {transcript.loaded || waiting.length > 0 ? (
        <AsideTimeline
          sessionId={sessionId}
          rows={rows}
          optimisticMessages={optimisticMessages}
          isWorking={isWorking}
          workStartedAt={workStartedAt}
          awaitingUser={activity === "needs_input"}
        >
          {({ scroll }) =>
            readOnly && parentId !== null ? (
              <>
                {notices.length > 0 ? <ComposerBannerStack items={notices} /> : null}
                <AsideSubagentFooter parentId={parentId} />
              </>
            ) : (
              <AsideComposer
                footerStart={
                  model ? (
                    <span className="truncate px-2 text-xs text-muted-foreground">{model}</span>
                  ) : null
                }
                notices={notices}
                drawer={questions}
                draft={draft}
                onDraftChange={setDraft}
                textareaRef={textareaRef}
                placeholder={gt`Reply to Aside`}
                disabledReason={config ? null : gt`Connecting…`}
                sendBlocked={transcript.error !== null || !transcript.session}
                running={running && !transcript.missing && config !== null}
                stopping={stopping}
                sending={sending}
                onSend={(text, interrupt) => {
                  void send(text, asideSendMode(activity, interrupt), scroll).then((sent) => {
                    if (!sent) setDraft((current) => (current.trim() === "" ? text : current));
                  });
                }}
                onStop={() => void stop()}
              />
            )
          }
        </AsideTimeline>
      ) : (
        <AsideLoading />
      )}
    </div>
  );
}

/**
 * A subagent takes its instructions from the chat that started it, so in place of a composer its
 * page points back there.
 */
function AsideSubagentFooter({ parentId }: { parentId: string }) {
  const gt = useGT();
  const parent = useAsideSessionsState().sessions?.find((entry) => entry.id === parentId);
  const title = parent?.title.trim() || null;
  return (
    <div className="chat-composer-lane flex shrink-0 flex-col pt-1.5 pb-4 sm:pt-2 sm:pb-5">
      <p
        data-aside-subagent-footer=""
        className="mx-auto flex w-full max-w-(--chat-content-max-width) min-w-0 items-center justify-center gap-1.5 px-4 py-2 text-muted-foreground text-sm"
      >
        <CornerLeftUpIcon aria-hidden="true" className="size-3.5 shrink-0" />
        {title === null ? (
          <Link
            to="/aside/$sessionId"
            params={{ sessionId: parentId }}
            className="truncate font-medium text-foreground underline-offset-4 hover:underline"
          >
            {gt`Continue in the parent chat`}
          </Link>
        ) : (
          <>
            <span className="shrink-0">{gt`Continue in the parent chat:`}</span>
            <Link
              to="/aside/$sessionId"
              params={{ sessionId: parentId }}
              className="min-w-0 truncate font-medium text-foreground underline-offset-4 hover:underline"
            >
              {title}
            </Link>
          </>
        )}
      </p>
    </div>
  );
}
