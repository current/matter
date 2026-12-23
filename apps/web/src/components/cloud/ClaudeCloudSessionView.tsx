import { CloudMachineIcon } from "../EnvironmentMachineIcon";
import {
  ProviderInstanceId,
  claudeCloudPermissionLevelForMode,
  claudeCloudSessionUrl,
  type ClaudeCloudPendingRequest,
  type ClaudeCloudRemoteSession,
  type ClaudeCloudRespondDecision,
} from "@t3tools/contracts";
import { Link } from "@tanstack/react-router";
import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { T, useGT, useMessages } from "gt-react";
import {
  matterCloudRunNeedsUser,
  matterCloudRunWaitsOn,
} from "@t3tools/client-runtime/matter/cloud-runs";
import {
  ArchiveIcon,
  CircleAlertIcon,
  ClockIcon,
  ExternalLinkIcon,
  MessageCircleQuestionIcon,
  ShieldIcon,
  Undo2Icon,
} from "lucide-react";
import {
  type Dispatch,
  type FormEvent,
  type KeyboardEvent,
  type ReactNode,
  type SetStateAction,
  useEffect,
  useRef,
  useState,
} from "react";

import {
  interruptClaudeCloudSession,
  respondToClaudeCloudRequest,
  sendClaudeCloudFollowUp,
  setClaudeCloudArchived,
  setClaudeCloudPermissionMode,
} from "../../addons/claudeCloudApi";
import { type MatterApiConfig, useMatterApiConfig } from "../../addons/matterApi";
import { environmentCatalog } from "../../connection/catalog";
import { isElectron } from "../../env";
import { measureShimmer } from "../../lib/matterShimmer";
import { cn, randomUUID } from "../../lib/utils";
import { observeVisibleAnimation } from "../../lib/visibleAnimation";
import {
  useEnvironmentProviders,
  usePrimaryEnvironment,
  usePrimaryEnvironmentId,
} from "../../state/environments";
import { useAtomCommand } from "../../state/use-atom-command";
import {
  SpeechTextField,
  TextFieldDictationCover,
  TextFieldSpeechControls,
  type TextFieldSpeech,
} from "../../speech/useTextFieldSpeech";
import { ComposerBanner } from "../chat/ComposerBanner";
import { runtimeModeConfig } from "../chat/runtimeModeConfig";
import { ComposerBannerStack, type ComposerBannerStackItem } from "../chat/ComposerBannerStack";
import { ComposerSurface, composerMainSurfaceClassName } from "../chat/ComposerSurface";
import { useMatterComposerTray } from "../chat/MatterComposerParts.matter";
import { ClaudeAI } from "../Icons";
import { MatterLiveText } from "../matter/MatterLiveText";
import { ProjectFavicon } from "../ProjectFavicon";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "../ui/empty";
import {
  Menu,
  MenuGroup,
  MenuGroupLabel,
  MenuPopup,
  MenuRadioGroup,
  MenuRadioItem,
  MenuRadioItemIndicator,
  MenuTrigger,
} from "../ui/menu";
import { SidebarInset } from "../ui/sidebar";
import { Spinner } from "../ui/spinner";
import { toastManager } from "../ui/toast";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import {
  WorkspaceBreadcrumb,
  WorkspaceBreadcrumbItem,
  WorkspaceBreadcrumbSeparator,
  WorkspaceBreadcrumbText,
} from "../WorkspaceBreadcrumb";
import { WorkspacePageHeader } from "../WorkspacePageHeader";
import {
  CLAUDE_CLOUD_PERMISSION_HINTS,
  CLAUDE_CLOUD_PERMISSION_MODE_LABELS,
  type ClaudeCloudPermissionChoice,
  claudeCloudPermissionChoice,
  claudeCloudPermissionRequest,
  CLAUDE_CLOUD_PERMISSION_OPTIONS,
  CLAUDE_CLOUD_STATE_BADGE,
  CLAUDE_CLOUD_STATE_LABELS,
} from "./claudeCloudCopy";
import { CloudApprovalActions, CloudQuestionsCard } from "./ClaudeCloudRequestActions";
import {
  cloudErrorText,
  pollClaudeCloudTranscriptSoon,
  refreshClaudeCloudSessions,
  retainClaudeCloudSessions,
  retainClaudeCloudTranscript,
  useClaudeCloudSessionsState,
  useClaudeCloudTranscript,
} from "./claudeCloudStore";
import type { ChatScrollView } from "../chat/chatScrollView";
import { ClaudeCloudTimeline } from "./ClaudeCloudTimeline";
import { MatterCloudSourceChip } from "./MatterCloudSourceChip.matter";
import { useCloudRunChats } from "./useMatterCloudRuns.matter";
import { useCloudSessionProject } from "./useMatterCloudChats.matter";
import { useMarkCloudChatSeen } from "./cloudChatMarks";
import { CloudSessionRibbon } from "./CloudSessionRibbon.matter";
import { CloudSessionTitle } from "./CloudSessionTitle.matter";
import { CloudWhisperPill } from "./CloudWhisperPill.matter";
import {
  cloudEchoId,
  cloudEchoMessage,
  cloudSessionSource,
  pendingCloudEchoes,
  userItemIds,
  withCloudEchoIds,
  type CloudEcho,
} from "./claudeCloudTranscript.logic";

const decodeInstanceId = Schema.decodeUnknownOption(ProviderInstanceId);

/** A request's value or its error's detail, so components need no try/finally (React Compiler). */
async function settle<A>(
  request: Promise<A>,
): Promise<
  { readonly ok: true; readonly value: A } | { readonly ok: false; readonly error: string }
> {
  try {
    return { ok: true, value: await request };
  } catch (cause) {
    return { ok: false, error: cloudErrorText(cause) };
  }
}
const NO_MESSAGES: ReadonlyArray<never> = [];

/** A Claude Cloud session in Matter's page card: its transcript, live, and a composer to reply. */
export function ClaudeCloudSessionView({
  sessionId,
  instanceId: instanceIdParam,
}: {
  sessionId: string;
  instanceId: string | null;
}) {
  const gt = useGT();
  const config = useMatterApiConfig();
  const primaryEnvironment = usePrimaryEnvironment();
  const retryNow = useAtomCommand(environmentCatalog.retryNow);
  const listed = useClaudeCloudSessionsState().sessions?.find((entry) => entry.id === sessionId);
  const transcript = useClaudeCloudTranscript(sessionId);
  const session = transcript.session ?? listed ?? null;
  const instanceId = session?.instanceId ?? instanceIdParam;
  const [echoes, setEchoes] = useState<ReadonlyArray<CloudEcho>>([]);
  const [renaming, setRenaming] = useState(false);
  // A sent message the transcript hasn't shown yet is about to start a turn.
  const sending = pendingCloudEchoes(echoes, transcript.rows).length > 0;
  const project = useCloudSessionProject(session);
  useMarkCloudChatSeen(sessionId, session?.updatedAt ?? null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- follows the session's transcript and the account's session list on the server while the page is open
  useEffect(() => {
    if (config === null) return;
    const releaseTranscript = retainClaudeCloudTranscript(config, sessionId, instanceId);
    const releaseList = retainClaudeCloudSessions(config);
    return () => {
      releaseTranscript();
      releaseList();
    };
  }, [config, sessionId, instanceId]);

  return (
    <SidebarInset className="h-dvh min-h-0 overflow-hidden overscroll-y-none">
      <WorkspacePageHeader electron={isElectron}>
        <WorkspaceBreadcrumb ariaLabel={gt`Thread breadcrumb`} className="flex-1">
          <WorkspaceBreadcrumbItem className="shrink gap-1.5">
            {project !== null ? (
              <span
                className="inline-flex min-w-0 max-w-full items-center gap-1.5 text-muted-foreground"
                data-matter-project-crumb
              >
                <ProjectFavicon project={project} className="size-3.5" />
                <WorkspaceBreadcrumbText>{project.title}</WorkspaceBreadcrumbText>
              </span>
            ) : (
              // No local project: the repository names the chat's place, as in its under-tray.
              <span
                className="inline-flex min-w-0 max-w-full items-center gap-1.5 text-muted-foreground"
                data-matter-project-crumb
              >
                <CloudMachineIcon aria-hidden className="size-3.5 shrink-0" />
                <WorkspaceBreadcrumbText>
                  {session?.repository?.split("/").pop() ?? gt`Claude Cloud`}
                </WorkspaceBreadcrumbText>
              </span>
            )}
          </WorkspaceBreadcrumbItem>
          <WorkspaceBreadcrumbSeparator>
            <WorkspaceBreadcrumbText>/</WorkspaceBreadcrumbText>
          </WorkspaceBreadcrumbSeparator>
          <WorkspaceBreadcrumbItem current className="min-w-10 flex-1 gap-2">
            <CloudSessionTitle
              config={config}
              sessionId={sessionId}
              instanceId={instanceId}
              title={session?.title || sessionId}
              renaming={renaming}
              onRenamingChange={setRenaming}
            />
            {session ? (
              <CloudSessionMeta
                session={session}
                sending={sending}
                requestKind={transcript.pendingRequest?.kind ?? null}
              />
            ) : null}
            <MatterCloudSourceChip session={session} />
          </WorkspaceBreadcrumbItem>
        </WorkspaceBreadcrumb>
        {config !== null ? (
          <CloudSessionRibbon
            config={config}
            sessionId={sessionId}
            session={session}
            instanceId={instanceId}
            projectId={project?.id ?? null}
            onRename={() => setRenaming(true)}
          />
        ) : null}
      </WorkspacePageHeader>

      {/* Single child under WorkspacePageHeader so Matter's shell.css wraps the body in its card. */}
      <div className="relative flex min-h-0 flex-1 flex-col bg-background">
        {config === null && session === null ? (
          primaryEnvironment?.connection.phase === "connecting" ? (
            <CloudLoading />
          ) : (
            <Empty className="flex-1">
              <EmptyHeader>
                <EmptyTitle>
                  {primaryEnvironment
                    ? gt`${{ label: primaryEnvironment.label }} is offline`
                    : gt`No computer connected`}
                </EmptyTitle>
                <EmptyDescription>
                  {gt`It may be asleep or off the network. Reconnect to load this session.`}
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
        ) : config === null || (!transcript.loaded && session === null) ? (
          <CloudLoading />
        ) : transcript.missing ? (
          <Empty className="flex-1">
            <EmptyHeader>
              <EmptyTitle>{gt`This cloud session isn't available`}</EmptyTitle>
              <EmptyDescription>
                {transcript.error ??
                  gt`It may have been deleted, or none of your Claude accounts can read it.`}
              </EmptyDescription>
            </EmptyHeader>
          </Empty>
        ) : (
          <CloudSessionBody
            key={sessionId}
            config={config}
            sessionId={sessionId}
            session={session}
            instanceId={instanceId}
            echoes={echoes}
            setEchoes={setEchoes}
          />
        )}
      </div>
    </SidebarInset>
  );
}

function CloudLoading() {
  return (
    <div
      ref={observeVisibleAnimation}
      className="flex flex-1 items-center justify-center gap-2 text-sm text-muted-foreground"
    >
      <Spinner size="sm" aria-hidden="true" />
      <span ref={measureShimmer} role="status" data-matter-shimmer="">
        <T>Loading session…</T>
      </span>
    </div>
  );
}

/** The account's display name and the model's catalog name, falling back to the raw ids. */
function useCloudSessionLabels(session: ClaudeCloudRemoteSession | null) {
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const providers = useEnvironmentProviders();
  const provider = (
    primaryEnvironmentId === null ? undefined : providers.get(primaryEnvironmentId)
  )?.find((candidate) => candidate.instanceId === session?.instanceId);
  const slug = session?.model ?? null;
  const known = provider?.models.find(
    (candidate) => candidate.slug === slug || (slug !== null && candidate.aliases?.includes(slug)),
  );
  const model = slug === null ? null : (known?.name ?? slug);
  // The composer shows the model beside Claude's mark, as the native picker does ("Opus 5.5").
  const shortModel =
    slug === null ? null : (known?.shortName ?? model?.replace(/^Claude\s+/i, "") ?? slug);
  return { account: provider?.displayName ?? session?.instanceId ?? null, model, shortModel };
}

function CloudSessionMeta({
  session,
  sending,
  requestKind,
}: {
  session: ClaudeCloudRemoteSession;
  sending: boolean;
  requestKind: ClaudeCloudPendingRequest["kind"] | null;
}) {
  const m = useMessages();
  const gt = useGT();
  const { account, model } = useCloudSessionLabels(session);
  const chatFor = useCloudRunChats();
  const state = sending && session.state === "idle" ? "running" : session.state;
  // A run its chat launched waits on that chat's agent, as a subagent does, not on the user.
  const waitsOnChat = matterCloudRunWaitsOn({ ...session, state }, chatFor) === "agent";
  // Repository, branch and model already sit in the composer, so the header keeps only the state.
  const details = [cloudSessionSource(session), model, account].filter((part): part is string =>
    Boolean(part),
  );
  const stateLabel = waitsOnChat
    ? gt`Waiting on its chat`
    : state === "needs_input"
      ? // The Timeline row's words for what the session waits on.
        requestKind === "permission"
        ? gt({ context: "a thread is waiting for the user to approve an action" })`Approval`
        : gt({ context: "a thread is waiting for the user to answer a question" })`Question`
      : m(CLAUDE_CLOUD_STATE_LABELS[state]);
  const running = state === "running";
  const badge = (
    <Badge
      variant={waitsOnChat ? CLAUDE_CLOUD_STATE_BADGE.running : CLAUDE_CLOUD_STATE_BADGE[state]}
      data-claude-cloud-header-state={state}
      data-claude-cloud-waits-on={waitsOnChat ? "agent" : undefined}
    >
      <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full bg-current" />
      <MatterLiveText
        text={stateLabel}
        live={running}
        className={
          running
            ? "text-info-foreground/68 [--matter-shimmer-glint:var(--info-foreground)]"
            : undefined
        }
      />
    </Badge>
  );
  if (details.length === 0) return badge;
  return (
    <Tooltip>
      <TooltipTrigger render={<span className="flex shrink-0" />}>{badge}</TooltipTrigger>
      <TooltipPopup>{details.join(" · ")}</TooltipPopup>
    </Tooltip>
  );
}

function CloudSessionBody({
  config,
  sessionId,
  session,
  instanceId,
  echoes,
  setEchoes,
}: {
  config: MatterApiConfig;
  sessionId: string;
  session: ClaudeCloudRemoteSession | null;
  instanceId: string | null;
  echoes: ReadonlyArray<CloudEcho>;
  setEchoes: Dispatch<SetStateAction<ReadonlyArray<CloudEcho>>>;
}) {
  const gt = useGT();
  const transcript = useClaudeCloudTranscript(sessionId);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const [draft, setDraft] = useState("");
  const [sendError, setSendError] = useState<string | null>(null);
  const [stopping, setStopping] = useState(false);
  const [stopError, setStopError] = useState<string | null>(null);
  const [responding, setResponding] = useState(false);
  const [respondError, setRespondError] = useState<string | null>(null);
  // A single pick auto-submits the Questions card, so a Submit click can race it: answer each prompt once.
  const answeredRequestRef = useRef<string | null>(null);
  const [restoring, setRestoring] = useState(false);

  const state = session?.state ?? null;
  const chatFor = useCloudRunChats();
  const archived = state === "archived";
  const waiting = pendingCloudEchoes(echoes, transcript.rows);
  // A sent message the transcript hasn't shown yet is about to start a turn.
  const isWorking = state === "running" || waiting.length > 0;
  const shownWaiting = waiting.filter((echo) => !echo.queued);
  const optimisticMessages =
    shownWaiting.length === 0 ? NO_MESSAGES : shownWaiting.map(cloudEchoMessage);
  const rows = withCloudEchoIds(echoes, transcript.rows);
  const lastUserAt = transcript.rows.findLast((row) => row.item.type === "user_message")?.item
    .startedAt;
  const workStartedAt = isWorking
    ? (waiting.at(-1)?.createdAt ??
      (lastUserAt ? DateTime.formatIso(lastUserAt) : session?.updatedAt) ??
      null)
    : null;
  const resolvedInstanceId = Option.getOrUndefined(decodeInstanceId(instanceId));

  const send = async (text: string, scroll: ChatScrollView) => {
    const echo: CloudEcho = {
      id: randomUUID(),
      text,
      createdAt: new Date().toISOString(),
      knownUserItemIds: userItemIds(transcript.rows),
      queued: isWorking,
    };
    setEchoes((current) => [...current, echo]);
    if (echo.queued) scroll.queue(cloudEchoId(echo));
    else scroll.send(cloudEchoId(echo));
    setSendError(null);
    const result = await settle(
      sendClaudeCloudFollowUp(config, {
        sessionId,
        prompt: text,
        ...(resolvedInstanceId ? { instanceId: resolvedInstanceId } : {}),
      }),
    );
    if (!result.ok) {
      scroll.failed(cloudEchoId(echo));
      setEchoes((current) => current.filter((entry) => entry.id !== echo.id));
      setSendError(result.error);
      setDraft((current) => (current.trim() === "" ? text : current));
      return;
    }
    pollClaudeCloudTranscriptSoon(sessionId);
  };

  const stop = async () => {
    setStopping(true);
    setStopError(null);
    const result = await settle(
      interruptClaudeCloudSession(config, {
        sessionId,
        ...(resolvedInstanceId ? { instanceId: resolvedInstanceId } : {}),
      }),
    );
    setStopping(false);
    if (!result.ok) setStopError(result.error);
    pollClaudeCloudTranscriptSoon(sessionId);
  };

  const respond = async (
    requestId: string,
    decision: ClaudeCloudRespondDecision,
    answers?: Readonly<Record<string, string>>,
  ) => {
    if (answeredRequestRef.current === requestId) return;
    answeredRequestRef.current = requestId;
    setResponding(true);
    setRespondError(null);
    const result = await settle(
      respondToClaudeCloudRequest(config, {
        sessionId,
        requestId,
        decision,
        ...(answers ? { answers } : {}),
        ...(resolvedInstanceId ? { instanceId: resolvedInstanceId } : {}),
      }),
    );
    setResponding(false);
    if (!result.ok) {
      answeredRequestRef.current = null;
      setRespondError(result.error);
    }
    pollClaudeCloudTranscriptSoon(sessionId);
  };

  const unarchive = async () => {
    setRestoring(true);
    setRespondError(null);
    const result = await settle(
      setClaudeCloudArchived(config, {
        sessionId,
        archived: false,
        ...(resolvedInstanceId ? { instanceId: resolvedInstanceId } : {}),
      }),
    );
    setRestoring(false);
    if (!result.ok) setRespondError(result.error);
    pollClaudeCloudTranscriptSoon(sessionId);
    refreshClaudeCloudSessions();
  };

  const notices: Array<ComposerBannerStackItem> = [];
  const request = transcript.pendingRequest;
  const requestId = request?.requestId ?? null;
  const questions = request?.kind === "question" ? (request.questions ?? []) : [];
  // A question with its questions in hand docks Matter's Questions card on the composer.
  const drawer =
    request !== null && requestId !== null && questions.length > 0 ? (
      <CloudQuestionsCard
        key={requestId}
        sessionId={sessionId}
        requestId={requestId}
        questions={questions}
        createdAt={session?.updatedAt ?? new Date(0).toISOString()}
        responding={responding}
        onRespond={(decision, answers) => respond(requestId, decision, answers)}
      />
    ) : null;
  // A turn that ended on a question needs only a reply; only open prompts block the session.
  if (request !== null && drawer === null) {
    notices.push(
      pendingNotice(gt, {
        request,
        url: session?.url ?? claudeCloudSessionUrl(sessionId),
        actions:
          requestId === null ? null : (
            <CloudApprovalActions
              request={request}
              requestId={requestId}
              responding={responding}
              onRespond={(decision) => respond(requestId, decision)}
            />
          ),
      }),
    );
  }
  if (archived) {
    notices.push({
      id: "archived",
      variant: "info",
      icon: <ArchiveIcon />,
      title: gt`This session is archived`,
      actions: (
        <Button
          size="sm"
          variant="outline"
          disabled={restoring}
          data-claude-cloud-unarchive=""
          onClick={() => void unarchive()}
        >
          <Undo2Icon aria-hidden="true" />
          {gt({ context: "verb, brings back an archived cloud session" })`Unarchive`}
        </Button>
      ),
    });
  }
  if (state === "failed") {
    notices.push({
      id: "failed",
      variant: "error",
      icon: <CircleAlertIcon />,
      title: gt`This cloud session failed`,
      description: session?.summary ?? undefined,
    });
  }
  if (transcript.error !== null && !transcript.missing) {
    notices.push({
      id: "read-error",
      variant: "warning",
      icon: <CircleAlertIcon />,
      title: gt`Couldn't read the latest messages`,
      description: transcript.error,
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
  const actionError = sendError ?? stopError ?? respondError;
  if (actionError !== null) {
    notices.push({
      id: "send-error",
      variant: "error",
      icon: <CircleAlertIcon />,
      title:
        sendError !== null
          ? gt`Couldn't send your message`
          : stopError !== null
            ? gt`Couldn't stop the session`
            : gt`Claude Cloud refused the change`,
      description: actionError,
      dismissLabel: gt`Dismiss error`,
      onDismiss: () => {
        setSendError(null);
        setStopError(null);
        setRespondError(null);
      },
    });
  }

  return (
    <div
      data-chat-canvas
      className="flex h-full min-h-0 flex-col [--chat-lane-inset-end:0px] [--chat-lane-inset-start:0px] [--chat-timeline-gutter:0px]"
    >
      {transcript.loaded ? (
        <ClaudeCloudTimeline
          sessionId={sessionId}
          rows={rows}
          optimisticMessages={optimisticMessages}
          isWorking={isWorking}
          workStartedAt={workStartedAt}
          awaitingUser={session !== null && matterCloudRunNeedsUser(session, chatFor)}
          onFindClose={() => textareaRef.current?.focus()}
        >
          {({ scroll }) => (
            <CloudComposer
              config={config}
              sessionId={sessionId}
              session={session}
              notices={notices}
              drawer={drawer}
              draft={draft}
              onDraftChange={setDraft}
              textareaRef={textareaRef}
              disabledReason={archived ? gt`Unarchive to reply.` : null}
              liveRow={
                <CloudWhisperPill
                  rows={transcript.rows}
                  canStop={transcript.canInterrupt}
                  stopping={stopping}
                  onStop={() => void stop()}
                />
              }
              showStop={isWorking}
              stopping={stopping}
              onSend={(text) => void send(text, scroll)}
              onStop={() => void stop()}
            />
          )}
        </ClaudeCloudTimeline>
      ) : (
        <CloudLoading />
      )}
    </div>
  );
}

/**
 * The prompt the session waits on, titled once with its input in words, answered in place. An
 * older server reports no request id, so its prompts still open on claude.ai.
 */
function pendingNotice(
  gt: ReturnType<typeof useGT>,
  {
    request,
    url,
    actions,
  }: { request: ClaudeCloudPendingRequest; url: string; actions: ReactNode },
): ComposerBannerStackItem {
  // A permission prompt's title is the tool's name.
  const tool = request.title;
  const title =
    request.kind === "permission"
      ? tool
        ? gt`Claude wants to use ${{ tool }}`
        : gt`Claude is waiting for your permission`
      : tool ||
        (request.kind === "plan"
          ? gt`Claude is waiting for you to review its plan`
          : gt`Claude is waiting for your answer`);
  return {
    id: "pending-request",
    variant: "warning",
    icon: request.kind === "permission" ? <ShieldIcon /> : <MessageCircleQuestionIcon />,
    title,
    description: request.detail ?? undefined,
    actions: actions ?? (
      <Button
        size="xs"
        variant="outline"
        data-claude-cloud-pending=""
        render={<a href={url} target="_blank" rel="noreferrer noopener" />}
      >
        <ExternalLinkIcon aria-hidden="true" />
        {gt`Answer on claude.ai`}
      </Button>
    ),
  };
}

function CloudComposer({
  config,
  sessionId,
  session,
  notices,
  drawer,
  draft,
  onDraftChange,
  textareaRef,
  disabledReason,
  liveRow,
  showStop,
  stopping,
  onSend,
  onStop,
}: {
  config: MatterApiConfig;
  sessionId: string;
  session: ClaudeCloudRemoteSession | null;
  notices: ReadonlyArray<ComposerBannerStackItem>;
  /** The card docked on the composer, as the Questions card is in a thread. */
  drawer: ReactNode;
  draft: string;
  onDraftChange: (draft: string) => void;
  textareaRef: React.RefObject<HTMLTextAreaElement | null>;
  disabledReason: string | null;
  /** The Whisper Pill, on the shelf above the prompt card as in a thread. */
  liveRow: ReactNode;
  showStop: boolean;
  stopping: boolean;
  onSend: (text: string) => void;
  onStop: () => void;
}) {
  const gt = useGT();
  const hasContent = draft.trim().length > 0;
  const disabled = disabledReason !== null;
  const replaceSendWithStop = showStop && !hasContent;
  const m = useMessages();
  const source = session ? cloudSessionSource(session) : null;
  const tray = useMatterComposerTray(source !== null);
  const modelLabel = useCloudSessionLabels(session).shortModel;
  const permissionLabel = session?.permissionMode
    ? m(CLAUDE_CLOUD_PERMISSION_MODE_LABELS[session.permissionMode])
    : null;
  const canChangeMode = session !== null && session.state !== "archived";
  const environmentId = usePrimaryEnvironmentId();
  // A turn that ended asking something has no card: the field says the reply is what it waits on.
  const awaitingReply =
    session?.state === "needs_input" &&
    drawer === null &&
    !notices.some((notice) => notice.id === "pending-request");

  const submit = (event?: FormEvent) => {
    event?.preventDefault();
    const text = draft.trim();
    if (!text || disabled) return;
    onDraftChange("");
    onSend(text);
    textareaRef.current?.focus();
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key !== "Enter" || event.shiftKey) return;
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    event.preventDefault();
    submit();
  };

  const render = (speech: TextFieldSpeech | undefined) => (
    <div className="chat-composer-lane flex shrink-0 flex-col pt-1.5 pb-4 sm:pt-2 sm:pb-5">
      <div className="mx-auto w-full max-w-(--chat-content-max-width)">
        <ComposerSurface.Shell data-matter-composer="" {...tray.shellProps}>
          {liveRow}
          <ComposerSurface.Host>
            <form
              onSubmit={submit}
              data-claude-cloud-composer=""
              className="relative z-10 w-full min-w-0"
            >
              <ComposerBanner.Dock>
                <ComposerBanner.Column>
                  <ComposerBannerStack items={notices} />
                  {drawer ? (
                    <ComposerBanner.Attachment>
                      <ComposerBanner.Root data-chat-composer-top-drawer="true" variant="info">
                        {drawer}
                      </ComposerBanner.Root>
                    </ComposerBanner.Attachment>
                  ) : null}
                </ComposerBanner.Column>
              </ComposerBanner.Dock>
              <div
                data-chat-composer-main-surface="true"
                className={composerMainSurfaceClassName()}
              >
                <div data-chat-composer-surface="true" className="rounded-2xl">
                  <div data-chat-composer-body="true" className="relative px-4 pt-3.5 pb-2 sm:pt-4">
                    <TextFieldDictationCover speech={speech} inset="flush">
                      <textarea
                        ref={textareaRef}
                        value={draft}
                        onChange={(event) => onDraftChange(event.target.value)}
                        onKeyDown={onKeyDown}
                        rows={1}
                        disabled={disabled}
                        placeholder={
                          disabledReason ??
                          (awaitingReply
                            ? gt`Claude is waiting for your reply`
                            : gt`Reply to Claude Cloud`)
                        }
                        aria-label={gt`Reply to Claude Cloud`}
                        className="field-sizing-content block max-h-52 min-h-[2lh] w-full resize-none bg-transparent text-base leading-relaxed text-foreground placeholder:text-muted-foreground/65 focus:outline-none disabled:cursor-not-allowed sm:text-sm"
                      />
                    </TextFieldDictationCover>
                  </div>
                  <div
                    data-chat-composer-footer="true"
                    className="flex min-w-0 flex-nowrap items-center justify-end gap-2 px-2 pb-2"
                  >
                    <div className="flex min-w-0 items-center gap-1.5">
                      {speech ? (
                        <TextFieldSpeechControls speech={speech} disabled={disabled} />
                      ) : null}
                      {modelLabel ? (
                        <span
                          className={cn(
                            "flex min-w-0 items-center gap-1.5 px-1.5 text-sm",
                            disabled ? "text-foreground/90 opacity-64" : "text-foreground/90",
                          )}
                          data-claude-cloud-model=""
                        >
                          <ClaudeAI aria-hidden className="size-3.5 shrink-0" />
                          <span className="truncate">{modelLabel}</span>
                        </span>
                      ) : null}
                      {showStop ? <CloudStopButton stopping={stopping} onStop={onStop} /> : null}
                      {replaceSendWithStop ? null : (
                        <Tooltip>
                          <TooltipTrigger
                            render={
                              <button
                                type="submit"
                                data-claude-cloud-send=""
                                disabled={disabled || !hasContent}
                                aria-label={gt`Send`}
                                className="relative isolate flex h-9 w-9 items-center justify-center overflow-hidden rounded-full bg-message-action text-message-action-foreground shadow-xs transition-all duration-150 enabled:cursor-pointer hover:bg-message-action-hover disabled:pointer-events-none disabled:opacity-64 sm:h-8 sm:w-8 [&_svg]:pointer-events-none"
                              />
                            }
                          >
                            <svg
                              width="14"
                              height="14"
                              viewBox="0 0 14 14"
                              fill="none"
                              aria-hidden="true"
                            >
                              <path
                                d="M7 11.5V2.5M7 2.5L3 6.5M7 2.5L11 6.5"
                                stroke="currentColor"
                                strokeWidth="1.8"
                                strokeLinecap="round"
                                strokeLinejoin="round"
                              />
                            </svg>
                          </TooltipTrigger>
                          <TooltipPopup>{gt`Submit message`}</TooltipPopup>
                        </Tooltip>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            </form>
          </ComposerSurface.Host>
          {source !== null || permissionLabel !== null || canChangeMode ? (
            <ComposerSurface.ContextStrip>
              <span
                className="flex min-w-0 items-center gap-1.5 ps-1.5"
                data-claude-cloud-source=""
              >
                {session?.repository ? (
                  <span className="truncate">{session.repository.split("/").at(-1)}</span>
                ) : null}
                {session?.repository && session.branch ? (
                  <span aria-hidden="true" className="shrink-0 font-light opacity-55">
                    /
                  </span>
                ) : null}
                {session?.branch ? (
                  <span className="truncate" data-claude-cloud-branch="">
                    {session.branch}
                  </span>
                ) : null}
              </span>
              <span className="ms-auto flex shrink-0 items-center gap-3 pe-1.5">
                <span>{gt`Cloud`}</span>
                {session !== null && canChangeMode ? (
                  <CloudPermissionModeMenu config={config} session={session} />
                ) : permissionLabel !== null ? (
                  <span data-claude-cloud-permission-mode={session?.permissionMode ?? ""}>
                    {permissionLabel}
                  </span>
                ) : null}
              </span>
            </ComposerSurface.ContextStrip>
          ) : null}
        </ComposerSurface.Shell>
      </div>
    </div>
  );
  return environmentId === null ? (
    render(undefined)
  ) : (
    <SpeechTextField
      environmentId={environmentId}
      ownerKey={`claude-cloud:${sessionId}`}
      text={draft}
      textareaRef={textareaRef}
      onTextChange={onDraftChange}
      disabled={disabled}
    >
      {render}
    </SpeechTextField>
  );
}

/**
 * The session's permission mode in the under-tray, as a thread's is: a menu of the three levels a
 * cloud session takes. Plan and Don't ask, which only claude.ai sets, show but aren't offered.
 */
function CloudPermissionModeMenu({
  config,
  session,
}: {
  config: MatterApiConfig;
  session: ClaudeCloudRemoteSession;
}) {
  const gt = useGT();
  const m = useMessages();
  const reported = session.permissionMode;
  // A pick shows until the session reports a mode other than the one it was picked over.
  const [chosen, setChosen] = useState<{
    level: ClaudeCloudPermissionChoice;
    over: typeof reported;
  } | null>(null);
  const [saving, setSaving] = useState(false);
  const pending = chosen !== null && chosen.over === reported ? chosen.level : null;
  const fullAccess = session.tracked?.fullAccess === true;
  const reportedWire = reported ? claudeCloudPermissionLevelForMode(reported) : null;
  const reportedLevel =
    reportedWire === null ? null : claudeCloudPermissionChoice(reportedWire, fullAccess);
  const level = pending ?? reportedLevel;
  const label =
    pending !== null
      ? m(runtimeModeConfig[pending].label)
      : reportedLevel === "full-access"
        ? m(runtimeModeConfig["full-access"].label)
        : reported
          ? m(CLAUDE_CLOUD_PERMISSION_MODE_LABELS[reported])
          : gt`Permissions`;
  const owner = Option.getOrUndefined(decodeInstanceId(session.instanceId));

  const change = async (next: ClaudeCloudPermissionChoice) => {
    if (next === level) return;
    setChosen({ level: next, over: reported });
    setSaving(true);
    const result = await settle(
      setClaudeCloudPermissionMode(config, {
        sessionId: session.id,
        ...claudeCloudPermissionRequest(next),
        ...(owner ? { instanceId: owner } : {}),
      }),
    );
    setSaving(false);
    pollClaudeCloudTranscriptSoon(session.id);
    if (!result.ok) {
      setChosen(null);
      toastManager.add({
        type: "error",
        title: gt`Couldn't change permissions`,
        description: result.error,
      });
    }
  };

  return (
    <Menu>
      <MenuTrigger
        render={
          <button
            type="button"
            disabled={saving}
            aria-label={gt`Permissions: ${{ label }}`}
            className="cursor-pointer text-(--mc-amber,var(--color-warning-foreground)) disabled:cursor-default"
            data-claude-cloud-permission-mode={reported ?? ""}
          />
        }
      >
        {label}
      </MenuTrigger>
      <MenuPopup align="end" side="top">
        <MenuGroup>
          <MenuGroupLabel>{gt`Permissions`}</MenuGroupLabel>
          <MenuRadioGroup
            value={level ?? ""}
            onValueChange={(value: ClaudeCloudPermissionChoice) => void change(value)}
          >
            {CLAUDE_CLOUD_PERMISSION_OPTIONS.map((mode) => (
              <MenuRadioItem key={mode} value={mode} closeOnClick>
                <span className="flex items-center gap-3">
                  <span className="flex flex-1 flex-col">
                    <span>{m(runtimeModeConfig[mode].label)}</span>
                    <span className="text-xs text-muted-foreground">
                      {m(CLAUDE_CLOUD_PERMISSION_HINTS[mode])}
                    </span>
                  </span>
                  <span className="flex size-3.5 shrink-0">
                    <MenuRadioItemIndicator />
                  </span>
                </span>
              </MenuRadioItem>
            ))}
          </MenuRadioGroup>
        </MenuGroup>
      </MenuPopup>
    </Menu>
  );
}

function CloudStopButton({ stopping, onStop }: { stopping: boolean; onStop: () => void }) {
  const gt = useGT();
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <button
            type="button"
            data-claude-cloud-stop=""
            disabled={stopping}
            onClick={onStop}
            aria-label={stopping ? gt`Stopping` : gt`Stop generation`}
            className="flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-full bg-destructive/90 text-white shadow-xs transition-colors duration-150 hover:bg-destructive disabled:cursor-default disabled:opacity-64 [&_svg]:pointer-events-none"
          />
        }
      >
        <svg width="12" height="12" viewBox="0 0 12 12" fill="currentColor" aria-hidden="true">
          <rect x="2" y="2" width="8" height="8" rx="1.5" />
        </svg>
      </TooltipTrigger>
      <TooltipPopup>
        {stopping ? gt`Stopping…` : gt({ context: "verb, stops the running agent" })`Interrupt`}
      </TooltipPopup>
    </Tooltip>
  );
}
