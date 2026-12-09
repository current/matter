import {
  ASIDE_CHILDREN_TAKE_MESSAGES,
  ASIDE_STATUS_KIND,
  asideAnswerPrompt,
  asideParentId,
  asideSendMode,
} from "@t3tools/client-runtime/matter/aside";
import { EnvironmentId, ThreadId, type AsideSession } from "@t3tools/contracts";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  setPendingUserInputCustomAnswer,
  togglePendingUserInputOptionSelection,
  type PendingUserInputDraftAnswer,
} from "@t3tools/client-runtime/state/pending-user-input";
import { Link, useNavigate } from "@tanstack/react-router";
import { T, useGT, useMessages } from "gt-react";
import {
  ArchiveIcon,
  CircleAlertIcon,
  CornerLeftUpIcon,
  GlobeIcon,
  SquareIcon,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { runAsideAction, sendAsideMessage } from "../../addons/asideApi";
import { type MatterApiConfig, useMatterApiConfig } from "../../addons/matterApi";
import { isElectron } from "../../env";
import { randomUUID } from "../../lib/utils";
import type { ComposerBannerStackItem } from "../chat/ComposerBannerStack";
import { MatterQuestionsCard } from "../chat/MatterQuestionsCard.matter";
import {
  cloudEchoMessage,
  pendingCloudEchoes,
  userItemIds,
  type CloudEcho,
} from "../cloud/claudeCloudTranscript.logic";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "../ui/empty";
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
import { ASIDE_ACTIVITY_LABELS, asidePendingUserInput, asideThreadKey } from "./asideChat.logic";
import {
  asideErrorText,
  forgetAsideSession,
  peekAsideLaunchEcho,
  pollAsideTranscriptSoon,
  retainAsideSessions,
  retainAsideTranscript,
  useAsideSessionsState,
  useAsideTranscript,
} from "./asideStore";
import { AsideTimeline } from "./AsideTimeline";

const NO_MESSAGES: ReadonlyArray<never> = [];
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

function asideModelLabel(session: AsideSession | null): string | null {
  const model = session?.model;
  if (!model) return null;
  const name = model.modelId.split("/").at(-1) ?? model.modelId;
  return model.thinkingLevel ? `${name} · ${model.thinkingLevel}` : name;
}

/** An Aside chat in Matter's page card: its transcript, live, and a composer to reply. */
export function AsideChatView({ sessionId }: { sessionId: string }) {
  const gt = useGT();
  const config = useMatterApiConfig();
  const listed = useAsideSessionsState().sessions?.find((entry) => entry.id === sessionId);
  const transcript = useAsideTranscript(sessionId);
  const session = transcript.session ?? listed ?? null;
  const parentId = transcript.parentId ?? asideParentId(listed);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- follows the chat's transcript and the chat list on the server while the page is open
  useEffect(() => {
    if (config === null) return;
    const releaseTranscript = retainAsideTranscript(config, sessionId);
    const releaseList = retainAsideSessions(config);
    return () => {
      releaseTranscript();
      releaseList();
    };
  }, [config, sessionId]);

  return (
    <SidebarInset className="h-dvh min-h-0 overflow-hidden overscroll-y-none">
      <WorkspacePageHeader electron={isElectron}>
        <WorkspaceBreadcrumb ariaLabel={gt`Aside breadcrumb`} className="flex-1">
          <AsideCrumb />
          <WorkspaceBreadcrumbSeparator>
            <WorkspaceBreadcrumbText>/</WorkspaceBreadcrumbText>
          </WorkspaceBreadcrumbSeparator>
          <WorkspaceBreadcrumbItem current className="min-w-10 flex-1 gap-2">
            <h1 className="min-w-0">
              <WorkspaceBreadcrumbText>
                {session?.title || gt`Untitled Aside chat`}
              </WorkspaceBreadcrumbText>
            </h1>
            {session ? <AsideSessionPills session={session} /> : null}
          </WorkspaceBreadcrumbItem>
        </WorkspaceBreadcrumb>
        {config !== null && session !== null ? (
          <AsideSessionActions config={config} session={session} parentId={parentId} />
        ) : null}
      </WorkspacePageHeader>

      {/* Single child under WorkspacePageHeader so Matter's shell.css wraps the body in its card. */}
      <div className="relative flex min-h-0 flex-1 flex-col bg-background">
        {config === null || (!transcript.loaded && session === null) ? (
          <AsideLoading />
        ) : transcript.missing ? (
          <Empty className="flex-1" data-matter-content-unavailable="">
            <EmptyHeader>
              <EmptyTitle>{gt`This Aside chat isn't available`}</EmptyTitle>
              <EmptyDescription>
                {transcript.error ?? gt`It may have been archived or deleted in Aside.`}
              </EmptyDescription>
            </EmptyHeader>
          </Empty>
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

export function AsideCrumb() {
  const gt = useGT();
  return (
    <WorkspaceBreadcrumbItem className="shrink-0 gap-1.5">
      <GlobeIcon aria-hidden="true" className="size-3.5 text-muted-foreground" />
      <WorkspaceBreadcrumbText>{gt`Aside`}</WorkspaceBreadcrumbText>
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
  const model = asideModelLabel(session);
  return (
    <span className="flex shrink-0 items-center gap-1.5">
      {model ? (
        <Badge variant="outline" data-matter-pill="" className="hidden sm:inline-flex">
          {model}
        </Badge>
      ) : null}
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
    </span>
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
  const [busy, setBusy] = useState<"stop" | "archive" | null>(null);
  const running = session.activity === "running" || session.activity === "needs_input";

  const act = async (action: "stop" | "archive") => {
    setBusy(action);
    const result = await settle(runAsideAction(config, { sessionId: session.id, action }));
    setBusy(null);
    if (!result.ok) {
      toastManager.add({
        type: "error",
        title: action === "stop" ? gt`Couldn't stop the chat` : gt`Couldn't archive the chat`,
        description: result.error,
      });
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
  config: MatterApiConfig;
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
  const [stopping, setStopping] = useState(false);
  const [stopError, setStopError] = useState<string | null>(null);
  const [answers, setAnswers] = useState<Record<string, PendingUserInputDraftAnswer>>({});
  const [questionIndex, setQuestionIndex] = useState(0);
  const [answeringId, setAnsweringId] = useState<string | null>(null);

  const activity = session?.activity ?? null;
  const waiting = pendingCloudEchoes(echoes, transcript.rows);
  const running = activity === "running";
  const isWorking = running || waiting.length > 0;
  const optimisticMessages = waiting.length === 0 ? NO_MESSAGES : waiting.map(cloudEchoMessage);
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
    setAnswers({});
    setQuestionIndex(0);
    setAnsweringId(null);
  }

  const send = async (text: string, mode: "resume" | "queue" | "steer") => {
    const echo: CloudEcho = {
      id: randomUUID(),
      text,
      createdAt: new Date().toISOString(),
      knownUserItemIds: userItemIds(transcript.rows),
    };
    setEchoes((current) => [...current, echo]);
    setSendError(null);
    const result = await settle(sendAsideMessage(config, { sessionId, prompt: text, mode }));
    if (!result.ok) {
      setEchoes((current) => current.filter((entry) => entry.id !== echo.id));
      setSendError(result.error);
      return false;
    }
    pollAsideTranscriptSoon(sessionId);
    return true;
  };

  const stop = async () => {
    setStopping(true);
    setStopError(null);
    const result = await settle(runAsideAction(config, { sessionId, action: "stop" }));
    setStopping(false);
    if (!result.ok) setStopError(result.error);
    pollAsideTranscriptSoon(sessionId);
  };

  const submitAnswers = async () => {
    if (pendingInput === null || pendingQuestion === null) return;
    const prompt = asideAnswerPrompt(pendingQuestion, answers);
    if (prompt === null) return;
    setAnsweringId(pendingInput.requestId);
    if (!(await send(prompt, "steer"))) setAnsweringId(null);
  };

  const readOnly = parentId !== null && !ASIDE_CHILDREN_TAKE_MESSAGES;
  const notices: Array<ComposerBannerStackItem> = [];
  if (activity === "failed") {
    notices.push({
      id: "failed",
      variant: "error",
      icon: <CircleAlertIcon />,
      title: gt`This chat stopped with an error`,
      description: gt`Send a message to try again.`,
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
        disabled={readOnly}
        isResponding={answeringId === pendingInput.requestId}
        answers={answers}
        questionIndex={questionIndex}
        onToggleOption={(id, value) => {
          const question = pendingInput.questions.find((entry) => entry.id === id);
          if (!question) return;
          setAnswers((current) => ({
            ...current,
            [id]: togglePendingUserInputOptionSelection(question, current[id], value),
          }));
        }}
        onChangeCustomAnswer={(id, value) => {
          const question = pendingInput.questions.find((entry) => entry.id === id);
          if (!question) return;
          setAnswers((current) => ({
            ...current,
            [id]: setPendingUserInputCustomAnswer(question, current[id], value),
          }));
        }}
        onAdvance={() => {
          if (questionIndex < pendingInput.questions.length - 1) {
            setQuestionIndex(questionIndex + 1);
            return;
          }
          void submitAnswers();
        }}
        onPrevious={() => setQuestionIndex(Math.max(0, questionIndex - 1))}
        onDismiss={() => {}}
      />
    );

  return (
    <div
      data-chat-canvas
      className="flex h-full min-h-0 flex-col [--chat-lane-inset-end:0px] [--chat-lane-inset-start:0px] [--chat-timeline-gutter:0px]"
    >
      {transcript.loaded ? (
        <AsideTimeline
          sessionId={sessionId}
          rows={transcript.rows}
          optimisticMessages={optimisticMessages}
          isWorking={isWorking}
          workStartedAt={workStartedAt}
          awaitingUser={activity === "needs_input"}
        >
          {({ scrollToEnd }) => (
            <AsideComposer
              notices={notices}
              drawer={questions}
              draft={draft}
              onDraftChange={setDraft}
              textareaRef={textareaRef}
              placeholder={pendingInput !== null ? gt`Answer Aside, or reply` : gt`Reply to Aside`}
              disabledReason={
                readOnly
                  ? gt`This subagent takes its instructions from the chat that started it.`
                  : null
              }
              running={running}
              stopping={stopping}
              sending={false}
              onSend={(text, interrupt) => {
                scrollToEnd();
                void send(text, asideSendMode(activity, interrupt)).then((sent) => {
                  if (!sent) setDraft((current) => (current.trim() === "" ? text : current));
                });
              }}
              onStop={() => void stop()}
            />
          )}
        </AsideTimeline>
      ) : (
        <AsideLoading />
      )}
    </div>
  );
}
