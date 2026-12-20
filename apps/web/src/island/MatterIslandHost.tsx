import type { MatterGlobalVoiceHostEvent } from "@t3tools/contracts";
import { revealVoiceRequest } from "./voiceOrb/showPendingRequestCard";
import { globalVoiceBroker } from "./globalVoiceBroker";
import {
  configureGlobalVoice,
  globalSettingsError,
  setGlobalMicrophone,
  useIslandSettings,
} from "./islandSettingsStore";
import {
  hasActiveVoiceInputMatching,
  useRetainedVoiceInputSession,
  useVoiceInputSessionSnapshot,
} from "../speech/voiceInputSession";
import { probeNativeVoiceRuntime } from "./voiceNativeRuntime";
import { toastManager } from "../components/ui/toast";
import { useAtomValue } from "@effect/atom-react";
import { parseMatterPlanOverview } from "@t3tools/client-runtime/matter/plan-parser";
import {
  providerHasNativeGoals,
  withNativeGoalCommand,
} from "@t3tools/client-runtime/matter/interaction-mode";
import { parseThreadKey, threadKey } from "@t3tools/client-runtime/state/entities";
import {
  presentThreadShell,
  type EnvironmentProject,
  type EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/models";
import type {
  PendingThreadRequests,
  ThreadPendingApproval,
  ThreadPendingUserInput,
} from "@t3tools/client-runtime/state/thread-requests";
import { transcribeCloudPcm, transcribeEnvironmentPcm } from "@t3tools/client-runtime/voice-input";
import {
  DEFAULT_RUNTIME_MODE,
  EnvironmentId,
  PlanId,
  RuntimeRequestId,
  ThreadId,
  type MatterLiveStatusEntry,
  type ProviderApprovalDecision,
  type ScopedThreadRef,
  type ServerProvider,
} from "@t3tools/contracts";
import { getProjectFaviconResourceKey } from "@t3tools/shared/projectFavicon";
import { useLocation, useNavigate, useParams } from "@tanstack/react-router";
import * as DateTime from "effect/DateTime";
import * as Equal from "effect/Equal";
import { AsyncResult, type Atom } from "effect/reactivity";
import * as Option from "effect/Option";
import { msg, useGT } from "gt-react";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

import { matterApiConfigFor, useMatterApiConfig, type MatterApiConfig } from "../addons/matterApi";
import {
  retainMatterLiveStatus,
  useMatterLiveStatusSnapshot,
} from "../state/matterLiveStatusStore";
import { resolveThreadListStatus } from "@t3tools/client-runtime/state/thread-status";
import { approveMatterPlan } from "../components/chat/useMatterPlanApproval.matter";
import { createMatterTasksActions } from "../components/tasks/matterTasksStore";
import { useClientSettings } from "../hooks/useSettings";
import { useStableCallback } from "../hooks/useStableCallback";
import { useTheme } from "../hooks/useTheme";
import { mSource as m } from "gt-react";
import { cn, newMessageId, newThreadId } from "../lib/utils";
import { MATTER_AI_STATUS_PHASES } from "../matterAiStatus";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { readAppleSpeechLocales, resolveAppleSpeechLocale } from "../speech/appleSpeech";
import { runEnvironmentSpeech } from "../speech/runEnvironmentSpeech";
import {
  beginHeldDictation,
  cancelHeldDictation,
  endHeldDictation,
} from "../speech/useDictationShortcut";
import {
  useEnvironmentSpeechInput,
  useVoiceTranscriptionDestination,
} from "../speech/useEnvironmentSpeechInput";
import { projectFaviconUrlAtom } from "../state/assets";
import { useProjects } from "../state/entities";
import { usePrimaryEnvironmentId } from "../state/environments";
import { localEnvironmentIdAtom } from "../state/primaryEnvironment";
import { environmentSummaries } from "../state/presentation";
import { primaryServerProvidersAtom, serverEnvironment } from "../state/server";
import { environmentSession, usePreparedConnection } from "../state/session";
import { environmentShell } from "../state/shell";
import {
  environmentThreadDetails,
  environmentThreadShells,
  threadEnvironment,
} from "../state/threads";
import { useAtomCommand } from "../state/use-atom-command";
import { useOrchestrationCommand } from "../state/use-orchestration-command";
import { resolveThreadRouteTarget } from "../threadRoutes";
import { MatterVoiceOrbOverlayHost } from "./voiceOrb/MatterVoiceOrbOverlayHost";
import { MatterVoiceOrbPanelBridge } from "../voiceOverlay/MatterVoiceOrbPanelBridge";
import { useHasVoiceModeHost } from "./voiceModeHost";
import { IslandBotBridge } from "./IslandBotBridge";
import { VoiceBriefingCoordinator } from "./VoiceBriefingCoordinator";
import { captureTaskTitle, composeCaptureText } from "./islandCapture";
import {
  loadIslandLucideMarkup,
  peekIslandLucideMarkup,
  resolveIslandProjectIcon,
} from "./islandProjectIcon";
import {
  deriveIslandThreadActivity,
  isIslandMainThread,
  islandShellState,
  lookupIslandLiveStatus,
  orderIslandThreads,
  type IslandShellState,
} from "./islandThreadActivity";
import {
  getVoiceAssistantState,
  cancelVoiceLaunch,
  registerHostBridge,
  setGlobalVoiceSession,
  retryVoiceSession,
  setVoiceModeOpen,
  toIslandVoiceAssistantState,
  toggleVoiceAssistantHandsFree,
  toggleVoiceAssistantMute,
  useVoiceAssistantState,
  type VoiceAssistantThreadScope,
} from "./voiceAssistantStore";
import { useVoiceSessionLabel, useVoiceSessionView } from "./voiceSessionView";
import { buildVoiceApiConfig } from "./voiceApiConfig";
import { encodeWav16k } from "./voiceModeAudio";
import type {
  IslandAction,
  IslandBotPanel,
  IslandBotResult,
  IslandApprovalOption,
  IslandDroppedFile,
  IslandPhase,
  IslandPlanProgress,
  IslandRequest,
  IslandSnapshot,
  IslandThread,
} from "../../../../matter/island/types";
import type {
  VoiceAssistantClientAction,
  VoiceAvailableTtsInfo,
  VoiceTranscribeResponse,
  VoiceWorkspaceContext,
  VoiceWorkspaceThreadSummary,
} from "../../../../matter/voice-assistant/types";

const MAX_ISLAND_THREADS = 16;
const MAX_DONE_THREADS = 6;
const MAX_WATCHED_ACTIVITY_THREADS = 8;
// Idle plan-mode threads are watched for a ready plan only among the most recent few.
const MAX_WATCHED_PLAN_THREADS = 3;
const MAX_CONTEXT_THREADS = 12;
const MAX_CACHED_PLAN_OVERVIEWS = 16;
const SNAPSHOT_SYNC_INTERVAL_MS = 32;
// Running chats change their shells and streams many times a second, and each change rebuilds
// every island row. The rows show a phase and a step, which read the same a few times a second.
const THREADS_REFRESH_INTERVAL_MS = 250;

/** Runs `run` at once, then at most once per interval while requests keep coming; never drops the last. */
function coalesce(run: () => void, intervalMs: number) {
  let lastRunAt = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const fire = () => {
    timer = null;
    lastRunAt = Date.now();
    run();
  };
  return {
    request: () => {
      if (timer !== null) return;
      const wait = intervalMs - (Date.now() - lastRunAt);
      if (wait <= 0) fire();
      else timer = setTimeout(fire, wait);
    },
    cancel: () => {
      if (timer !== null) clearTimeout(timer);
      timer = null;
    },
  };
}

/** Watch entries name what the host subscribes to: `<kind>\u0002<key>`, joined by \u0001. */
const WATCH_SEPARATOR = "\u0001";
const WATCH_KIND_SEPARATOR = "\u0002";
type WatchKind = "detail" | "requests" | "children" | "favicon" | "live-status";

function watchEntry(kind: WatchKind, key: string): string {
  return `${kind}${WATCH_KIND_SEPARATOR}${key}`;
}

/** A finished run of a main thread that the user has not opened yet. */
interface IslandDoneEntry {
  readonly key: string;
  readonly runId: string;
  readonly finishedAt: number;
  readonly outcome: "done" | "failed" | "limited";
}

function defaultApprovalOptions(): ReadonlyArray<IslandApprovalOption> {
  return [
    { decision: "accept", label: m(msg("Allow once")) },
    { decision: "acceptForSession", label: m(msg("Always allow this session")) },
    { decision: "decline", label: m(msg("Deny")) },
  ];
}

const planOverviewCache = new Map<
  string,
  { readonly markdown: string; readonly overview: ReturnType<typeof parseMatterPlanOverview> }
>();

/** The host re-renders on every streamed token; a plan is parsed again only when it changes. */
function cachedPlanOverview(planId: string, markdown: string) {
  const hit = planOverviewCache.get(planId);
  if (hit && hit.markdown === markdown) return hit.overview;
  const overview = parseMatterPlanOverview(markdown);
  planOverviewCache.delete(planId);
  planOverviewCache.set(planId, { markdown, overview });
  if (planOverviewCache.size > MAX_CACHED_PLAN_OVERVIEWS) {
    const oldest = planOverviewCache.keys().next();
    if (!oldest.done) planOverviewCache.delete(oldest.value);
  }
  return overview;
}

function currentTimestampIso(): string {
  return new Date().toISOString();
}

function epochMillis(iso: string | null | undefined): number {
  const value = iso ? Date.parse(iso) : Number.NaN;
  return Number.isNaN(value) ? 0 : value;
}

function approvalKindTitle(kind: string, appName?: string): string {
  if (appName) return appName;
  switch (kind) {
    case "command":
      return "Bash";
    case "file-change":
      return m(msg("File edit"));
    case "file-read":
      return m(msg("File read"));
    case "mcp":
      return m(msg("MCP tool"));
    default:
      return m(msg("Tool approval"));
  }
}

function toApprovalRequest(
  ref: ScopedThreadRef,
  threadTitle: string,
  approval: ThreadPendingApproval,
): IslandRequest {
  return {
    kind: "approval",
    environmentId: ref.environmentId,
    threadId: ref.threadId,
    threadTitle,
    requestId: approval.requestId,
    requestKind: approval.requestKind,
    title: approvalKindTitle(approval.requestKind, approval.appName),
    detail: approval.detail ?? null,
    reason: approval.reason ?? null,
    canRespond: approval.responseCapability === "live",
    options:
      approval.options && approval.options.length > 0
        ? approval.options.map((option) => ({
            decision: option.decision,
            label: option.label,
            ...(option.warning ? { warning: option.warning } : {}),
          }))
        : defaultApprovalOptions(),
  };
}

function toQuestionRequest(
  ref: ScopedThreadRef,
  threadTitle: string,
  input: ThreadPendingUserInput,
): IslandRequest {
  return {
    kind: "question",
    environmentId: ref.environmentId,
    threadId: ref.threadId,
    threadTitle,
    requestId: input.requestId,
    dismissible: input.dismissible,
    canRespond: input.responseCapability !== "not_resumable",
    questions: input.questions.map((question) => ({
      id: question.id,
      header: question.header,
      question: question.question,
      multiSelect: question.multiSelect,
      allowCustomAnswer: question.allowCustomAnswer !== false,
      options: question.options.map((option) => ({
        label: option.label,
        value: option.value ?? option.label,
        ...(option.description ? { description: option.description } : {}),
      })),
    })),
  };
}

function untitled(title: string): string {
  return title || m(msg("Untitled thread"));
}

interface IslandThreadsView {
  /** Main threads by thread key, for captures, replies and the selected thread. */
  readonly mainShells: ReadonlyMap<string, EnvironmentThreadShell>;
  readonly newestKey: string | null;
  readonly threads: ReadonlyArray<IslandThread>;
  readonly planMarkdownById: ReadonlyMap<string, string>;
  readonly watchSignature: string;
  /** Lucide project icons to render, joined by \u0001. */
  readonly missingLucideNames: string;
}

const EMPTY_VIEW: IslandThreadsView = {
  mainShells: new Map(),
  newestKey: null,
  threads: [],
  planMarkdownById: new Map(),
  watchSignature: "",
  missingLucideNames: "",
};

interface IslandThreadRecord {
  readonly key: string;
  readonly ref: ScopedThreadRef;
  readonly shell: EnvironmentThreadShell;
  readonly title: string;
  readonly state: IslandShellState;
  readonly approvals: IslandRequest[];
  readonly questions: IslandRequest[];
  plan: IslandRequest | null;
  requestAt: number;
}

interface IslandThreadsInput {
  /** Bumps whenever a subscribed atom changes. */
  readonly revision: number;
  readonly enabled: boolean;
  /** The watch signature whose subscriptions are live. */
  readonly liveWatch: string;
  readonly doneEntries: ReadonlyArray<IslandDoneEntry>;
  readonly projects: ReadonlyArray<EnvironmentProject>;
  readonly serverProviders: ReadonlyArray<ServerProvider>;
  readonly liveStatusEntries: ReadonlyMap<string, MatterLiveStatusEntry>;
}

let lastIslandThreads: {
  readonly input: IslandThreadsInput;
  readonly view: IslandThreadsView;
} | null = null;

/** Audio levels re-render the host many times a second; the threads change only with `revision`. */
function readIslandThreadsCached(input: IslandThreadsInput): IslandThreadsView {
  const last = lastIslandThreads;
  if (
    last !== null &&
    last.input.revision === input.revision &&
    last.input.enabled === input.enabled &&
    last.input.liveWatch === input.liveWatch &&
    last.input.doneEntries === input.doneEntries &&
    last.input.projects === input.projects &&
    last.input.serverProviders === input.serverProviders &&
    last.input.liveStatusEntries === input.liveStatusEntries
  ) {
    return last.view;
  }
  const view = readIslandThreads(input);
  lastIslandThreads = { input, view };
  return view;
}

/**
 * Reads every main thread the island shows. Atoms backed by a detail stream are read only once
 * `liveWatch` shows their subscription, so a render never opens a stream of its own.
 */
function readIslandThreads(input: IslandThreadsInput): IslandThreadsView {
  if (!input.enabled) return EMPTY_VIEW;
  const live = new Set(input.liveWatch.split(WATCH_SEPARATOR));
  const wanted = new Set<string>();
  const read = <A,>(kind: WatchKind, key: string, atom: () => Atom.Atom<A>): A | null => {
    const entry = watchEntry(kind, key);
    wanted.add(entry);
    return live.has(entry) ? appAtomRegistry.get(atom()) : null;
  };

  const mainShells = new Map<string, EnvironmentThreadShell>();
  let newestKey: string | null = null;
  let newestAt = Number.NEGATIVE_INFINITY;
  for (const shell of appAtomRegistry.get(environmentThreadShells.navigationThreadShellsAtom)) {
    if (!isIslandMainThread(shell)) continue;
    const key = threadKey({ environmentId: shell.environmentId, threadId: shell.id });
    mainShells.set(key, shell);
    const updatedAt = epochMillis(shell.updatedAt);
    if (updatedAt > newestAt) {
      newestAt = updatedAt;
      newestKey = key;
    }
  }

  const records: IslandThreadRecord[] = [];
  const planCandidates: IslandThreadRecord[] = [];
  for (const [key, shell] of mainShells) {
    const ref = { environmentId: shell.environmentId, threadId: shell.id };
    const record: IslandThreadRecord = {
      key,
      ref,
      shell,
      title: untitled(shell.title),
      state: islandShellState(resolveThreadListStatus(shell), shell.latestRun?.status),
      approvals: [],
      questions: [],
      plan: null,
      requestAt: 0,
    };
    const addRequests = (
      asking: ScopedThreadRef,
      pending: PendingThreadRequests | null,
      includeQuestions: boolean,
    ) => {
      for (const approval of pending?.approvals ?? []) {
        record.approvals.push(toApprovalRequest(asking, record.title, approval));
        record.requestAt = Math.max(record.requestAt, epochMillis(approval.createdAt));
      }
      if (!includeQuestions) return;
      for (const userInput of pending?.userInputs ?? []) {
        record.questions.push(toQuestionRequest(asking, record.title, userInput));
        record.requestAt = Math.max(record.requestAt, epochMillis(userInput.createdAt));
      }
    };
    if (shell.hasPendingApprovals || shell.hasPendingUserInput) {
      addRequests(
        ref,
        read("requests", key, () => environmentThreadDetails.pendingRequestsAtom(ref)),
        true,
      );
    }
    // A descendant's approval (or a card only the user can answer) rolls up to this thread.
    if (shell.pendingSubagentRequest !== null) {
      wanted.add(watchEntry("children", key));
      for (const child of appAtomRegistry.get(environmentThreadShells.childThreadInputsAtom(ref))) {
        // The coordinating agent answers its subagents' other questions.
        const asksUser =
          child.lineage.sideChat === true || child.source.pendingRuntimeRequest?.userOnly === true;
        if (!asksUser && !child.hasPendingApprovals) continue;
        const childRef = { environmentId: child.environmentId, threadId: child.id };
        addRequests(
          childRef,
          read("requests", threadKey(childRef), () =>
            environmentThreadDetails.pendingRequestsAtom(childRef),
          ),
          asksUser,
        );
      }
    }
    if (
      shell.interactionMode === "plan" &&
      shell.hasActionableProposedPlan &&
      record.state !== "running"
    ) {
      planCandidates.push(record);
    }
    records.push(record);
  }

  const planMarkdownById = new Map<string, string>();
  for (const record of planCandidates
    .toSorted((a, b) => epochMillis(b.shell.updatedAt) - epochMillis(a.shell.updatedAt))
    .slice(0, MAX_WATCHED_PLAN_THREADS)) {
    const projection = Option.getOrNull(
      read("detail", record.key, () => environmentThreadDetails.stateAtom(record.ref))?.data ??
        Option.none(),
    );
    const plan = projection?.plans.findLast(
      (candidate) => candidate.kind === "proposed_plan" && candidate.status === "active",
    );
    if (!plan || plan.kind !== "proposed_plan") continue;
    const overview = cachedPlanOverview(plan.id, plan.markdown);
    planMarkdownById.set(plan.id, plan.markdown);
    record.plan = {
      kind: "plan",
      environmentId: record.ref.environmentId,
      threadId: record.ref.threadId,
      threadTitle: record.title,
      planId: plan.id,
      title: overview.title,
      steps: overview.steps.slice(0, 5).map((step) => step.text),
      stepCount: overview.steps.length,
      canApprove:
        record.state !== "needs-you" &&
        record.approvals.length === 0 &&
        record.questions.length === 0,
    };
    record.requestAt = Math.max(record.requestAt, epochMillis(record.shell.updatedAt));
  }

  const doneByKey = new Map(input.doneEntries.map((entry) => [entry.key, entry] as const));
  const shown: Array<{
    readonly record: IslandThreadRecord;
    readonly status: IslandThread["status"];
    readonly sortAt: number;
    readonly startedAt: number | null;
    readonly finishedAt: number | null;
  }> = [];
  for (const record of records) {
    const { shell } = record;
    const runStartedAt = shell.source.activityRunStartedAt ?? shell.source.latestRunStartedAt;
    const startedAt = runStartedAt ? DateTime.toEpochMillis(runStartedAt) : null;
    const hasRequests =
      record.approvals.length > 0 || record.questions.length > 0 || record.plan !== null;
    if (record.state === "needs-you" || hasRequests) {
      shown.push({
        record,
        status: "needs-you",
        sortAt: record.requestAt || epochMillis(shell.updatedAt),
        startedAt,
        finishedAt: null,
      });
    } else if (record.state === "running") {
      shown.push({
        record,
        status: "running",
        sortAt: startedAt ?? epochMillis(shell.updatedAt),
        startedAt,
        finishedAt: null,
      });
    } else {
      const done = doneByKey.get(record.key);
      // A newer run replaces what an older one finished.
      if (done === undefined || done.runId !== shell.latestRun?.runId) continue;
      shown.push({
        record,
        status: done.outcome,
        sortAt: done.finishedAt,
        startedAt,
        finishedAt: done.finishedAt,
      });
    }
  }

  const providerByInstanceId = new Map(
    input.serverProviders.map((provider) => [provider.instanceId as string, provider] as const),
  );
  const projectByKey = new Map(
    input.projects.map((project) => [`${project.environmentId}:${project.id}`, project] as const),
  );
  const missingLucide = new Set<string>();
  let watchedActivity = 0;
  const threads = orderIslandThreads(shown, MAX_ISLAND_THREADS).map(
    ({ record, status, startedAt, finishedAt }): IslandThread => {
      const { shell } = record;
      let phase: IslandPhase | null = null;
      let detail: string | null = null;
      let plan: IslandPlanProgress | null = null;
      if (status === "needs-you" || status === "running") {
        wanted.add(watchEntry("live-status", shell.environmentId));
        const narratedStatus = lookupIslandLiveStatus(input.liveStatusEntries, record.ref);
        const activityInput = {
          title: shell.title,
          awaitingUser: status === "needs-you",
          preparingWorktree:
            shell.source.activityRunStatus === "preparing" || shell.runtime?.status === "preparing",
          narratedStatus,
        };
        if (watchedActivity < MAX_WATCHED_ACTIVITY_THREADS) {
          watchedActivity += 1;
          const state = read("detail", record.key, () =>
            environmentThreadDetails.stateAtom(record.ref),
          );
          const activity = deriveIslandThreadActivity(
            state ? Option.getOrNull(state.data) : null,
            activityInput,
          );
          ({ phase, detail, plan } = activity);
        } else {
          phase = activityInput.awaitingUser
            ? "input"
            : activityInput.preparingWorktree
              ? "setup"
              : "working";
        }
      }

      const project = projectByKey.get(`${shell.environmentId}:${shell.projectId}`) ?? null;
      let projectIcon: IslandThread["projectIcon"] = null;
      if (project) {
        const kind = project.projectIcon?.kind;
        let lucideMarkup: string | null | undefined;
        let faviconUrl: string | null = null;
        if (project.projectIcon?.kind === "lucide") {
          lucideMarkup = peekIslandLucideMarkup(project.projectIcon.name);
          if (lucideMarkup === undefined) missingLucide.add(project.projectIcon.name);
        } else if (kind !== "monogram" && kind !== "emoji") {
          const target = {
            environmentId: project.environmentId,
            cwd: project.workspaceRoot,
            faviconPath: project.faviconPath,
          };
          faviconUrl = read(
            "favicon",
            getProjectFaviconResourceKey(target.environmentId, target.cwd, target.faviconPath),
            () => projectFaviconUrlAtom(target),
          );
        }
        projectIcon = resolveIslandProjectIcon(project, { faviconUrl, lucideMarkup });
      }

      const provider = providerByInstanceId.get(shell.providerInstanceId);
      return {
        key: record.key,
        environmentId: shell.environmentId,
        threadId: shell.id,
        title: record.title,
        projectTitle: project?.title ?? null,
        projectIcon,
        providerKind: provider?.driver ?? null,
        providerName: provider?.displayName ?? null,
        status,
        phase,
        phaseLabel: phase === null ? null : m(MATTER_AI_STATUS_PHASES[phase].label),
        detail,
        startedAt,
        finishedAt,
        plan,
        requests: [
          ...record.approvals,
          ...record.questions,
          ...(record.plan === null ? [] : [record.plan]),
        ],
      };
    },
  );

  return {
    mainShells,
    newestKey,
    threads,
    planMarkdownById,
    watchSignature: [...wanted].toSorted().join(WATCH_SEPARATOR),
    missingLucideNames: [...missingLucide].toSorted().join(WATCH_SEPARATOR),
  };
}

function subscribeWatchEntry(entry: string, onChange: () => void): () => void {
  const separator = entry.indexOf(WATCH_KIND_SEPARATOR);
  const kind = entry.slice(0, separator) as WatchKind;
  const key = entry.slice(separator + 1);
  const options = { immediate: true };
  switch (kind) {
    case "detail":
      return appAtomRegistry.subscribe(
        environmentThreadDetails.stateAtom(parseThreadKey(key)),
        onChange,
        options,
      );
    case "requests":
      return appAtomRegistry.subscribe(
        environmentThreadDetails.pendingRequestsAtom(parseThreadKey(key)),
        onChange,
        options,
      );
    case "children":
      return appAtomRegistry.subscribe(
        environmentThreadShells.childThreadInputsAtom(parseThreadKey(key)),
        onChange,
        options,
      );
    case "favicon": {
      const [environmentId, cwd, faviconPath] = JSON.parse(key) as [string, string, string | null];
      return appAtomRegistry.subscribe(
        projectFaviconUrlAtom({
          environmentId: EnvironmentId.make(environmentId),
          cwd,
          faviconPath,
        }),
        onChange,
        options,
      );
    }
    case "live-status": {
      const environmentId = EnvironmentId.make(key);
      let releaseStream: (() => void) | null = null;
      let activeConfig: MatterApiConfig | null = null;
      const sync = () => {
        const enabled =
          appAtomRegistry.get(serverEnvironment.settingsValueAtom(environmentId))
            ?.matterLiveStatusNarrationEnabled === true;
        const prepared = Option.getOrNull(
          appAtomRegistry.get(environmentSession.preparedConnectionValueAtom(environmentId)),
        );
        const nextConfig = enabled && prepared ? matterApiConfigFor(prepared) : null;
        if (nextConfig === activeConfig) return;
        releaseStream?.();
        releaseStream = null;
        activeConfig = nextConfig;
        if (nextConfig !== null) {
          releaseStream = retainMatterLiveStatus(environmentId, nextConfig);
        }
      };
      const stopSettings = appAtomRegistry.subscribe(
        serverEnvironment.settingsValueAtom(environmentId),
        sync,
        options,
      );
      const stopConnection = appAtomRegistry.subscribe(
        environmentSession.preparedConnectionValueAtom(environmentId),
        sync,
        options,
      );
      return () => {
        stopSettings();
        stopConnection();
        releaseStream?.();
        releaseStream = null;
        activeConfig = null;
      };
    }
  }
}

function contextThreadStatus(state: IslandShellState, shell: EnvironmentThreadShell) {
  switch (state) {
    case "needs-you":
      return shell.hasPendingApprovals || shell.pendingSubagentRequest === "approval"
        ? "approval"
        : "input";
    default:
      return state;
  }
}

function latestMessageText(
  shell: EnvironmentThreadShell,
  role: "user" | "assistant",
): string | null {
  const message = shell.source.latestVisibleMessage;
  if (message?.role !== role) return null;
  const text = message.text.replace(/\s+/g, " ").trim();
  return text ? text.slice(0, 520) : null;
}

function isEditableElementFocused(): boolean {
  if (typeof document === "undefined") return false;
  const active = document.activeElement;
  if (!active) return false;
  if (active.tagName === "TEXTAREA" || active.tagName === "INPUT") return true;
  return (active as HTMLElement).isContentEditable === true;
}

type DesktopIslandBridge = NonNullable<NonNullable<typeof window.desktopBridge>["island"]>;

function useIncrementalWatchSubscriptions(
  enabled: boolean,
  watchSignature: string,
  onUpdate: (signature: string) => void,
) {
  const onUpdateRef = useStableCallback(onUpdate);
  const poolRef = useRef<{
    signature: string;
    active: Map<string, () => void>;
    refresh: ReturnType<typeof coalesce> | null;
  } | null>(null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- incrementally manages detail streams, requests and favicons so unchanged threads never reconnect
  useEffect(() => {
    if (poolRef.current === null) {
      poolRef.current = {
        signature: "",
        active: new Map<string, () => void>(),
        refresh: null,
      };
    }
    const pool = poolRef.current;
    pool.signature = watchSignature;
    if (pool.refresh === null) {
      pool.refresh = coalesce(() => {
        onUpdateRef(pool.signature);
      }, THREADS_REFRESH_INTERVAL_MS);
    }
    const refresh = pool.refresh;
    const nextEntries =
      enabled && watchSignature.length > 0
        ? new Set(watchSignature.split(WATCH_SEPARATOR))
        : new Set<string>();

    for (const [entry, stop] of pool.active) {
      if (!nextEntries.has(entry)) {
        pool.active.delete(entry);
        stop();
      }
    }
    for (const entry of nextEntries) {
      if (!pool.active.has(entry)) {
        pool.active.set(entry, subscribeWatchEntry(entry, refresh.request));
      }
    }
  }, [enabled, watchSignature, onUpdateRef]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- releases all watched streams on unmount
  useEffect(
    () => () => {
      const pool = poolRef.current;
      if (pool === null) return;
      pool.refresh?.cancel();
      pool.refresh = null;
      for (const stop of pool.active.values()) stop();
      pool.active.clear();
    },
    [],
  );
}

function DesktopGlobalVoiceBridge() {
  const gt = useGT();
  const assistantState = useVoiceAssistantState();
  const speechDestination = useVoiceTranscriptionDestination();
  const { session: dictation } = useRetainedVoiceInputSession(speechDestination);
  const { state: input } = useVoiceInputSessionSnapshot(dictation);
  const dictating = input.phase === "recording" || input.phase === "preparing";
  const voiceBusy = assistantState.sessionOpen || assistantState.handsFreeActive;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- report microphone ownership to the native global hotkey handler
  useEffect(() => {
    if (dictating && (voiceBusy || assistantState.origin === "global")) {
      dictation?.cancel();
      toastManager.add({ type: "info", title: gt`End Voice Mode before dictating.` });
    }
    setGlobalMicrophone(
      (dictating && assistantState.origin !== "global" && !voiceBusy) || voiceBusy,
      dictating && !voiceBusy,
    );
  }, [dictating, dictation, voiceBusy, assistantState.origin, gt]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Electron sends global events only to the registered main renderer
  useEffect(() => {
    let disposed = false;
    let unsubscribe: (() => void) | undefined;
    void probeNativeVoiceRuntime().then((native) => {
      if (disposed || !native) return;
      const broker = globalVoiceBroker(
        (result) => void native.command(result).catch(() => undefined),
        setGlobalVoiceSession,
        globalSettingsError,
      );
      const off = native.onEvent((event) => broker.handle(event as MatterGlobalVoiceHostEvent));
      unsubscribe = () => {
        off();
        broker.end();
      };
      void configureGlobalVoice();
    });
    return () => {
      disposed = true;
      unsubscribe?.();
    };
  }, []);
  return null;
}

export function MatterIslandHost() {
  const islandBridge = window.desktopBridge?.island;
  const settings = useIslandSettings();
  const assistantState = useVoiceAssistantState();
  const active =
    Boolean(islandBridge && settings.enabled) ||
    assistantState.sessionOpen ||
    assistantState.handsFreeActive;
  return (
    <>
      {islandBridge ? <DesktopGlobalVoiceBridge /> : null}
      {active ? <MatterIslandActiveHost islandBridge={islandBridge} /> : null}
    </>
  );
}

function MatterIslandActiveHost({
  islandBridge,
}: {
  readonly islandBridge: DesktopIslandBridge | undefined;
}) {
  const gt = useGT();
  const settings = useIslandSettings();
  const assistantState = useVoiceAssistantState();
  const hasVoiceModeHost = useHasVoiceModeHost();
  const floatingVoiceMode =
    assistantState.origin !== "global" && assistantState.sessionOpen && !hasVoiceModeHost;
  const speechDestination = useVoiceTranscriptionDestination();
  const [pageCard, setPageCard] = useState<HTMLElement | null>(null);
  const { resolvedTheme } = useTheme();
  const voiceSessionView = useVoiceSessionView();
  const voiceSessionLabel = useVoiceSessionLabel(voiceSessionView);
  const navigate = useNavigate();
  const location = useLocation();
  const routeParams = useParams({ strict: false });
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const localEnvironmentId = useAtomValue(localEnvironmentIdAtom);
  const projects = useProjects();
  const environmentIds = useAtomValue(environmentSummaries.environmentIdsAtom);
  const voiceMicrophone = useClientSettings((s) => s.voiceMicrophone);
  const speechLanguage = useClientSettings((s) => s.speechLanguage);
  const serverProviders = useAtomValue(primaryServerProvidersAtom);
  const liveStatusEntries = useMatterLiveStatusSnapshot();
  const tasksApiConfig = useMatterApiConfig();

  const respondToApproval = useOrchestrationCommand(threadEnvironment.respondToApproval, {
    reportFailure: false,
  });
  const respondToUserInput = useOrchestrationCommand(threadEnvironment.respondToUserInput, {
    reportFailure: false,
  });
  const dismissUserInput = useAtomCommand(threadEnvironment.dismissUserInput, {
    reportFailure: false,
  });
  // Captures and answers from the island report failures in the app: the island has no toasts.
  const startCaptureTurn = useOrchestrationCommand(threadEnvironment.startTurn);
  const respondToApprovalFromIsland = useOrchestrationCommand(threadEnvironment.respondToApproval);
  const respondToUserInputFromIsland = useOrchestrationCommand(
    threadEnvironment.respondToUserInput,
  );
  const dismissUserInputFromIsland = useAtomCommand(threadEnvironment.dismissUserInput);
  const setInteractionMode = useOrchestrationCommand(threadEnvironment.setInteractionMode);

  const [mainWindowFocused, setMainWindowFocused] = useState(() =>
    typeof document !== "undefined" ? document.hasFocus() : true,
  );
  const [panelFocused, setPanelFocused] = useState(false);
  const [botPanel, setBotPanel] = useState<IslandBotPanel | null>(null);
  const [botResult, setBotResult] = useState<IslandBotResult | null>(null);
  const publishBots = useStableCallback((next: IslandBotPanel | null) => {
    setBotPanel((previous) => (Equal.equals(previous, next) ? previous : next));
  });
  const [draftText, setDraftText] = useState("");
  const [draftRevision, setDraftRevision] = useState(0);
  const [doneEntries, setDoneEntries] = useState<ReadonlyArray<IslandDoneEntry>>([]);
  const [stateRevision, setStateRevision] = useState(0);
  const [liveWatch, setLiveWatch] = useState("");
  const [deepgramAvailable, setDeepgramAvailable] = useState(false);
  // Whether the Deepgram probe has answered, so "no speech-to-text" is never said too early.
  const [deepgramProbed, setDeepgramProbed] = useState(false);

  const deepgramAvailableRef = useRef(deepgramAvailable);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps Deepgram availability fresh for Island IPC actions
  useEffect(() => {
    deepgramAvailableRef.current = deepgramAvailable;
  }, [deepgramAvailable]);

  const assistantHandsFreeRef = useRef(assistantState.handsFreeActive);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps hands-free state fresh for Island push-to-talk fallback
  useEffect(() => {
    assistantHandsFreeRef.current = assistantState.handsFreeActive;
  }, [assistantState.handsFreeActive]);

  const draftRef = useRef(draftText);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps latest draft visible to async speech callbacks
  useEffect(() => {
    draftRef.current = draftText;
  }, [draftText]);

  const routeTarget = resolveThreadRouteTarget(routeParams);
  const routeThreadKey = routeTarget?.kind === "server" ? threadKey(routeTarget.threadRef) : null;

  // Opening a finished thread while Matter is focused counts as reviewing it.
  const [doneRouteKey, setDoneRouteKey] = useState(routeThreadKey);
  if (doneRouteKey !== routeThreadKey) {
    setDoneRouteKey(routeThreadKey);
    if (mainWindowFocused && doneEntries.some((entry) => entry.key === routeThreadKey)) {
      setDoneEntries(doneEntries.filter((entry) => entry.key !== routeThreadKey));
    }
  }

  const activeHostEnvironmentId =
    (routeTarget?.kind === "server" ? routeTarget.threadRef.environmentId : null) ??
    primaryEnvironmentId ??
    environmentIds[0] ??
    null;
  const primaryPrepared = Option.getOrNull(usePreparedConnection(activeHostEnvironmentId));

  const routeThreadKeyRef = useRef(routeThreadKey);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- exposes the routed thread to focus listeners
  useEffect(() => {
    routeThreadKeyRef.current = routeThreadKey;
  }, [routeThreadKey]);

  // Done rows stay until opened or dismissed; the thread on screen counts as reviewed.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes to window focus/blur for notch visibility
  useEffect(() => {
    const clearRoutedDone = () => {
      const routed = routeThreadKeyRef.current;
      if (!routed) return;
      setDoneEntries((existing) =>
        existing.some((entry) => entry.key === routed)
          ? existing.filter((entry) => entry.key !== routed)
          : existing,
      );
    };
    const onFocus = () => {
      setMainWindowFocused(true);
      clearRoutedDone();
    };
    const onBlur = () => {
      setMainWindowFocused(false);
      clearRoutedDone();
    };
    window.addEventListener("focus", onFocus);
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("focus", onFocus);
      window.removeEventListener("blur", onBlur);
    };
  }, []);

  // Subscribe to all environment shells & detect newly finished runs of main threads
  const previousCompletedRunRef = useRef(new Map<string, string | null>());
  const initializedEnvsRef = useRef(new Set<EnvironmentId>());
  const mainFocusedRef = useRef(mainWindowFocused);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- exposes live focus state to shell listeners
  useEffect(() => {
    mainFocusedRef.current = mainWindowFocused;
  }, [mainWindowFocused]);

  const needsLiveShells =
    Boolean(islandBridge && settings.enabled) ||
    assistantState.sessionOpen ||
    assistantState.handsFreeActive;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes to connected environment thread shells for Island & Voice Mode snapshots
  useEffect(() => {
    if (!needsLiveShells) return;
    const refresh = coalesce(() => setStateRevision((n) => n + 1), THREADS_REFRESH_INTERVAL_MS);
    const bump = refresh.request;
    const unsubscribes: Array<() => void> = [
      refresh.cancel,
      appAtomRegistry.subscribe(environmentThreadShells.navigationThreadShellsAtom, bump),
    ];
    for (const environmentId of environmentIds) {
      const unsubscribe = appAtomRegistry.subscribe(
        environmentShell.stateValueAtom(environmentId),
        (shell) => {
          if (shell.status === "live" && Option.isSome(shell.snapshot)) {
            const initialized = initializedEnvsRef.current.has(environmentId);
            const subagentRequests = appAtomRegistry.get(
              environmentThreadShells.pendingSubagentRequestsAtom(environmentId),
            );
            const hiddenKeys = appAtomRegistry.get(environmentThreadShells.hiddenThreadKeysAtom);
            for (const raw of shell.snapshot.value.threads) {
              // Subagents and delegated tasks report back to their parent; only main threads notify.
              if (!isIslandMainThread(raw)) continue;
              const key = threadKey({ environmentId, threadId: raw.id });
              const presented = presentThreadShell(
                environmentId,
                raw,
                subagentRequests.get(raw.id) ?? null,
              );
              const state = islandShellState(
                resolveThreadListStatus(presented),
                presented.latestRun?.status,
              );
              const outcome =
                state === "done" || state === "failed" || state === "limited" ? state : null;
              const finishedRunId = outcome ? (presented.latestRun?.runId ?? null) : null;
              const prevRunId = previousCompletedRunRef.current.get(key) ?? null;
              previousCompletedRunRef.current.set(key, finishedRunId);

              if (
                initialized &&
                outcome !== null &&
                finishedRunId !== null &&
                finishedRunId !== prevRunId &&
                !hiddenKeys.has(key) &&
                !(mainFocusedRef.current && key === routeThreadKeyRef.current)
              ) {
                const entry: IslandDoneEntry = {
                  key,
                  runId: finishedRunId,
                  finishedAt: Date.now(),
                  outcome,
                };
                setDoneEntries((existing) =>
                  [entry, ...existing.filter((item) => item.key !== key)].slice(
                    0,
                    MAX_DONE_THREADS,
                  ),
                );
              }
            }
            initializedEnvsRef.current.add(environmentId);
          }
          bump();
        },
        { immediate: true },
      );
      unsubscribes.push(unsubscribe);
    }
    return () => {
      for (const stop of unsubscribes) stop();
    };
  }, [needsLiveShells, environmentIds]);

  const view = readIslandThreadsCached({
    revision: stateRevision,
    enabled: needsLiveShells,
    liveWatch,
    doneEntries,
    projects,
    serverProviders,
    liveStatusEntries,
  });
  const { mainShells, threads, planMarkdownById, watchSignature, missingLucideNames } = view;

  useIncrementalWatchSubscriptions(needsLiveShells, watchSignature, (signature) => {
    setLiveWatch(signature);
    setStateRevision((n) => n + 1);
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- renders lucide project icons once their lazy chunk loads
  useEffect(() => {
    if (missingLucideNames.length === 0) return;
    for (const name of missingLucideNames.split(WATCH_SEPARATOR)) {
      void loadIslandLucideMarkup(name).then(() => setStateRevision((n) => n + 1));
    }
  }, [missingLucideNames]);

  const scopedVoiceThreadKey = assistantState.scopedThread
    ? threadKey({
        environmentId: EnvironmentId.make(assistantState.scopedThread.environmentId),
        threadId: ThreadId.make(assistantState.scopedThread.threadId),
      })
    : null;

  const effectiveSelectedKey =
    (scopedVoiceThreadKey && mainShells.has(scopedVoiceThreadKey) ? scopedVoiceThreadKey : null) ??
    (routeThreadKey && mainShells.has(routeThreadKey) ? routeThreadKey : null) ??
    view.newestKey;

  // Resolve active thread environment for speech input
  const selectedRef = effectiveSelectedKey ? parseThreadKey(effectiveSelectedKey) : null;
  const speechEnvironmentId =
    selectedRef?.environmentId ??
    primaryEnvironmentId ??
    environmentIds[0] ??
    EnvironmentId.make("local");
  const selectedShell = effectiveSelectedKey
    ? (mainShells.get(effectiveSelectedKey) ?? null)
    : null;
  // "New thread" starts in the project (and with the model) of the thread the island targets.
  const referenceProject = selectedShell
    ? (projects.find(
        (project) =>
          project.environmentId === selectedShell.environmentId &&
          project.id === selectedShell.projectId,
      ) ?? null)
    : null;

  const speech = useEnvironmentSpeechInput({
    environmentId: speechEnvironmentId,
    projectId: selectedShell?.projectId ?? null,
    projectName: referenceProject?.title ?? null,
    ownerKey: "matter-island-voice",
    disabled: !islandBridge || !settings.enabled,
    offerSetup: false,
    presented: true,
    readDraft: () => ({
      text: draftRef.current,
      selection: { start: draftRef.current.length, end: draftRef.current.length },
    }),
    // Island dictation always lands in the notch composer; Voice Mode handles spoken commands.
    commitDraft: (text) => {
      draftRef.current = text;
      setDraftText(text);
      setDraftRevision((n) => n + 1);
    },
  });

  const providerByInstanceId = new Map(
    serverProviders.map((provider) => [provider.instanceId as string, provider] as const),
  );

  const sendReplyToThread = useStableCallback(
    (
      environmentId: string,
      threadId: string,
      text: string,
      requestedMode: "default" | "plan" | "goal" = "default",
    ) => {
      const envId = EnvironmentId.make(environmentId);
      const tId = ThreadId.make(threadId);
      const shellEntry = mainShells.get(threadKey({ environmentId: envId, threadId: tId }));
      const trimmed = text.trim();
      if (!trimmed) return;
      // No prefix keeps the thread's own mode; /plan or /goal switches it.
      const interactionMode =
        requestedMode === "default" ? (shellEntry?.interactionMode ?? "default") : requestedMode;
      const provider = shellEntry
        ? providerByInstanceId.get(shellEntry.providerInstanceId)
        : undefined;
      const outgoing = withNativeGoalCommand({
        prompt: trimmed,
        interactionMode,
        nativeGoalStarted: shellEntry?.interactionMode === "goal",
        attachmentCount: 0,
        nativeGoals: providerHasNativeGoals(
          provider?.driver ?? null,
          provider?.slashCommands,
          provider?.version,
        ),
      });
      void startCaptureTurn({
        environmentId: envId,
        input: {
          threadId: tId,
          message: {
            messageId: newMessageId(),
            role: "user",
            text: outgoing,
            attachments: [],
          },
          ...(shellEntry?.modelSelection ? { modelSelection: shellEntry.modelSelection } : {}),
          runtimeMode: shellEntry?.runtimeMode ?? DEFAULT_RUNTIME_MODE,
          interactionMode,
          createdAt: currentTimestampIso(),
        },
      });
    },
  );

  const startCaptureThread = useStableCallback(
    (text: string, requestedMode: "default" | "plan" | "goal") => {
      if (!selectedShell || !referenceProject) return;
      const trimmed = text.trim();
      if (!trimmed) return;
      const threadId = newThreadId();
      const createdAt = currentTimestampIso();
      const { modelSelection, runtimeMode } = selectedShell;
      const provider = providerByInstanceId.get(selectedShell.providerInstanceId);
      const outgoing = withNativeGoalCommand({
        prompt: trimmed,
        interactionMode: requestedMode,
        nativeGoalStarted: false,
        attachmentCount: 0,
        nativeGoals: providerHasNativeGoals(
          provider?.driver ?? null,
          provider?.slashCommands,
          provider?.version,
        ),
      });
      const title = captureTaskTitle(trimmed, [], []);
      void startCaptureTurn({
        environmentId: referenceProject.environmentId,
        input: {
          threadId,
          message: { messageId: newMessageId(), role: "user", text: outgoing, attachments: [] },
          modelSelection,
          titleSeed: title,
          runtimeMode,
          interactionMode: requestedMode,
          bootstrap: {
            createThread: {
              projectId: referenceProject.id,
              title,
              modelSelection,
              runtimeMode,
              interactionMode: requestedMode,
              branch: null,
              worktreePath: null,
              createdAt,
            },
          },
          createdAt,
        },
      });
    },
  );

  const createCaptureTask = useStableCallback(
    (text: string, files: ReadonlyArray<IslandDroppedFile>, urls: ReadonlyArray<string>) => {
      if (!tasksApiConfig) return;
      const title = captureTaskTitle(text, files, urls);
      if (!title) return;
      const firstLine = text.trim().split("\n")[0]?.trim() ?? "";
      const note = composeCaptureText(text.trim().slice(firstLine.length), files, urls);
      void createMatterTasksActions(tasksApiConfig)
        .create({
          title,
          ...(note ? { note } : {}),
          ...(selectedShell ? { projectId: selectedShell.projectId } : {}),
        })
        .catch((error: unknown) => console.warn("Island could not create a task", error));
    },
  );

  const approveIslandPlan = useStableCallback(
    (environmentId: string, threadId: string, planId: string) => {
      const envId = EnvironmentId.make(environmentId);
      const tId = ThreadId.make(threadId);
      const shellEntry = mainShells.get(threadKey({ environmentId: envId, threadId: tId }));
      const markdown = planMarkdownById.get(planId);
      if (!shellEntry || markdown === undefined) return;
      void approveMatterPlan({
        threadRef: { environmentId: envId, threadId: tId },
        planId: PlanId.make(planId),
        planMarkdown: markdown,
        thread: {
          interactionMode: shellEntry.interactionMode,
          runtimeMode: shellEntry.runtimeMode,
        },
        setInteractionMode,
        startTurn: startCaptureTurn,
      });
    },
  );

  const getRoutedThread = useStableCallback((): VoiceAssistantThreadScope | null => {
    if (routeTarget?.kind !== "server" || routeThreadKey === null) return null;
    const { environmentId, threadId } = routeTarget.threadRef;
    return {
      environmentId,
      threadId,
      title: untitled(mainShells.get(routeThreadKey)?.title ?? ""),
    };
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- finds the visible page card (outside this tree) for the floating Voice Mode bar
  useEffect(() => {
    if (!floatingVoiceMode) return;
    const frame = requestAnimationFrame(() =>
      setPageCard(
        Array.from(document.querySelectorAll<HTMLElement>('main[data-slot="sidebar-inset"]')).find(
          (main) => main.checkVisibility(),
        ) ?? null,
      ),
    );
    return () => cancelAnimationFrame(frame);
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- each route mounts its own page card
  }, [floatingVoiceMode, location.pathname]);

  // Register live host bridge for VoiceAssistantStore (hands-free Voice Mode + Assistant + Briefings)
  const buildWorkspaceContext = useStableCallback((): VoiceWorkspaceContext => {
    const scoped = assistantState.scopedThread;
    const activeEnvId =
      scoped?.environmentId ??
      selectedRef?.environmentId ??
      primaryEnvironmentId ??
      environmentIds[0] ??
      null;
    const activeThreadId = scoped?.threadId ?? selectedRef?.threadId ?? null;
    const activeKey = scopedVoiceThreadKey ?? effectiveSelectedKey;
    const newest = [...mainShells.values()]
      .toSorted((a, b) => epochMillis(b.updatedAt) - epochMillis(a.updatedAt))
      .slice(0, MAX_CONTEXT_THREADS);
    const scopedShell = scopedVoiceThreadKey ? mainShells.get(scopedVoiceThreadKey) : undefined;
    const contextThreads =
      scopedShell && !newest.includes(scopedShell)
        ? [scopedShell, ...newest.slice(0, MAX_CONTEXT_THREADS - 1)]
        : newest;
    const projectTitleByKey = new Map(
      projects.map((project) => [`${project.environmentId}:${project.id}`, project.title] as const),
    );
    const requests = threads.flatMap((thread) => thread.requests);
    return {
      activeEnvironmentId: activeEnvId,
      activeThreadId,
      activeRoute: location.pathname,
      mainWindowFocused,
      composerFocused: isEditableElementFocused(),
      projects: projects.map((p) => ({
        id: p.id,
        title: p.title,
        workspaceRoot: p.workspaceRoot,
        archived: p.archivedAt !== null,
      })),
      threads: contextThreads.map((shell): VoiceWorkspaceThreadSummary => {
        const key = threadKey({ environmentId: shell.environmentId, threadId: shell.id });
        return {
          environmentId: shell.environmentId,
          threadId: shell.id,
          title: untitled(shell.title),
          projectId: shell.projectId,
          projectTitle: projectTitleByKey.get(`${shell.environmentId}:${shell.projectId}`) ?? null,
          status: contextThreadStatus(
            islandShellState(resolveThreadListStatus(shell), shell.latestRun?.status),
            shell,
          ),
          updatedAt: shell.updatedAt,
          latestUserMessage: latestMessageText(shell, "user"),
          latestAssistantMessage: latestMessageText(shell, "assistant"),
          isActive: key === activeKey,
        };
      }),
      pendingApprovals: requests.flatMap((request) =>
        request.kind === "approval"
          ? [
              {
                environmentId: request.environmentId,
                threadId: request.threadId,
                threadTitle: request.threadTitle,
                requestId: request.requestId,
                requestKind: request.requestKind,
                title: request.title,
                detail: request.detail,
                reason: request.reason,
              },
            ]
          : [],
      ),
      pendingQuestions: requests.flatMap((request) =>
        request.kind === "question"
          ? [
              {
                environmentId: request.environmentId,
                threadId: request.threadId,
                threadTitle: request.threadTitle,
                requestId: request.requestId,
                questions: request.questions.map((item) => ({
                  id: item.id,
                  header: item.header,
                  question: item.question,
                  options: item.options.map((opt) => opt.label),
                })),
              },
            ]
          : [],
      ),
    };
  });

  const executeAssistantClientAction = useStableCallback(
    async (action: VoiceAssistantClientAction) => {
      switch (action.type) {
        case "navigate-thread": {
          void navigate({
            to: "/$environmentId/$threadId",
            params: {
              environmentId: EnvironmentId.make(action.environmentId),
              threadId: ThreadId.make(action.threadId),
            },
          });
          return;
        }
        case "navigate-route": {
          void navigate({ to: action.to as "/" });
          return;
        }
        case "focus-window": {
          window.focus();
          return;
        }
        case "insert-dictation": {
          if (action.autoSend && selectedRef) {
            sendReplyToThread(selectedRef.environmentId, selectedRef.threadId, action.text);
          } else {
            draftRef.current = action.text;
            setDraftText(action.text);
            setDraftRevision((n) => n + 1);
          }
          return;
        }
        case "respond-approval": {
          // Voice says "Approved" only once the host took it, so a failure has to surface here.
          const result = await respondToApproval({
            environmentId: EnvironmentId.make(action.environmentId),
            input: {
              threadId: ThreadId.make(action.threadId),
              requestId: RuntimeRequestId.make(action.requestId),
              decision: action.decision as ProviderApprovalDecision,
            },
          });
          if (AsyncResult.isFailure(result)) throw new Error(gt`Could not send the decision.`);
          return;
        }
        case "respond-question": {
          await respondToUserInput({
            environmentId: EnvironmentId.make(action.environmentId),
            input: {
              threadId: ThreadId.make(action.threadId),
              requestId: RuntimeRequestId.make(action.requestId),
              answers: action.answers,
            },
          });
          return;
        }
        case "dismiss-question": {
          await dismissUserInput({
            environmentId: EnvironmentId.make(action.environmentId),
            input: {
              threadId: ThreadId.make(action.threadId),
              requestId: RuntimeRequestId.make(action.requestId),
            },
          });
          return;
        }
      }
    },
  );

  const getApiBaseUrlAndHeaders = useStableCallback(() =>
    buildVoiceApiConfig(primaryPrepared, window.location.origin),
  );

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- probes server TTS/STT availability once connected and refreshes when credentials change
  useEffect(() => {
    let disposed = false;
    const { baseUrl, headers, credentials } = buildVoiceApiConfig(
      primaryPrepared,
      window.location.origin,
    );
    const probe = async () => {
      try {
        const response = await fetch(`${baseUrl}/api/mattr/voice-assistant/tts-info`, {
          method: "GET",
          headers,
          credentials,
        });
        if (!response.ok || disposed) return;
        const info = (await response.json()) as Partial<VoiceAvailableTtsInfo>;
        if (!disposed) {
          setDeepgramAvailable(info.deepgramAvailable === true);
          setDeepgramProbed(true);
        }
      } catch {
        // Ignore transient probe errors when server is starting or offline.
      }
    };
    void probe();
    const onCredentialsChanged = () => {
      void probe();
    };
    window.addEventListener("mattr:voice-credentials-changed", onCredentialsChanged);
    return () => {
      disposed = true;
      window.removeEventListener("mattr:voice-credentials-changed", onCredentialsChanged);
    };
  }, [primaryPrepared]);

  const transcribePcm = useStableCallback(async (pcm16k: Float32Array): Promise<string> => {
    // Prefer server-side Deepgram Nova-3 STT first when configured.
    try {
      const apiConfig = getApiBaseUrlAndHeaders();
      const base = apiConfig.baseUrl.replace(/\/+$/, "");
      const langQuery =
        speechLanguage && speechLanguage !== "auto"
          ? `?language=${encodeURIComponent(speechLanguage)}`
          : "";
      const wavBlob = encodeWav16k(pcm16k);
      const response = await fetch(`${base}/api/mattr/voice-assistant/transcribe${langQuery}`, {
        method: "POST",
        headers: {
          "Content-Type": "audio/wav",
          ...apiConfig.headers,
        },
        credentials: apiConfig.credentials,
        body: wavBlob,
      });
      if (response.ok) {
        const json = (await response.json()) as VoiceTranscribeResponse;
        return (json.text ?? "").trim();
      }
    } catch {
      // Fall through cleanly to Apple Speech, environment speech, or cloud speech.
    }

    const pcmBytes = new Uint8Array(pcm16k.buffer, pcm16k.byteOffset, pcm16k.byteLength);

    // Prefer macOS 26 on-device Apple Speech when configured or available on desktop
    const appleSpeech = window.desktopBridge?.appleSpeech;
    if (appleSpeech && (speechDestination.device || !speechDestination.prepared)) {
      const availableLocales = readAppleSpeechLocales();
      const resolvedLocale = resolveAppleSpeechLocale(
        availableLocales,
        speechLanguage === "auto" ? navigator.language : speechLanguage,
        navigator.languages,
      );
      if (resolvedLocale) {
        const result = await appleSpeech.transcribe({
          locale: resolvedLocale,
          pcm: pcmBytes,
        });
        if (result.ok && result.value.trim()) return result.value.trim();
      }
    }

    const prepared = speechDestination.prepared ?? primaryPrepared;
    if (!prepared) {
      throw new Error("No transcription server connected. Configure Voice in Settings.");
    }
    const options = {
      speechLanguage,
      speechTranslateToEnglish: false,
      speechCustomWords: [],
      speechRemoveFillerWords: true,
      speechSilenceFiltering: true,
    };
    const result = await runEnvironmentSpeech(
      speechDestination.cloudProvider
        ? transcribeCloudPcm(
            prepared,
            speechDestination.cloudProvider,
            pcmBytes,
            options,
            () => true,
            speechDestination.cloudModel,
          )
        : transcribeEnvironmentPcm(prepared, pcmBytes, options, () => true),
    );
    return result.text.trim();
  });

  /** Any speech-to-text here: Deepgram, on-device Apple Speech, or the chosen speech engine. */
  const canTranscribe = useStableCallback((): boolean | null => {
    if (deepgramAvailable) return true;
    // A host whose speech model isn't downloaded yet can't hear anything until it is.
    const missingModel =
      speech.status?.supported === true && speech.status.state === "missing-model";
    if (speech.available && !missingModel) return true;
    if (speechDestination.cloudProvider || speechDestination.device) return true;
    if (window.desktopBridge?.appleSpeech && readAppleSpeechLocales().length > 0) return true;
    return deepgramProbed ? false : null;
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- registers live host callbacks into the VoiceAssistantStore
  useEffect(() => {
    return registerHostBridge({
      dictationActive: () => hasActiveVoiceInputMatching(() => true),
      canTranscribe,
      getWorkspaceContext: buildWorkspaceContext,
      getRoutedThread,
      executeClientAction: executeAssistantClientAction,
      transcribePcm,
      getApiBaseUrlAndHeaders,
      getMicrophoneId: () => voiceMicrophone,
    });
  }, [
    buildWorkspaceContext,
    getRoutedThread,
    executeAssistantClientAction,
    transcribePcm,
    getApiBaseUrlAndHeaders,
    voiceMicrophone,
    canTranscribe,
  ]);

  // Keep voice refs fresh for IPC action handler
  const speechRef = useRef(speech);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps latest speech callbacks available to IPC actions
  useEffect(() => {
    speechRef.current = speech;
  });

  const handleIslandAction = useStableCallback((rawAction: unknown) => {
    if (typeof rawAction !== "object" || rawAction === null || !("type" in rawAction)) return;
    const action = rawAction as IslandAction;

    switch (action.type) {
      case "panel-focus":
        setPanelFocused(action.focused);
        if (!action.focused) setBotPanel(null);
        return;
      case "open-thread": {
        const key = threadKey({
          environmentId: EnvironmentId.make(action.environmentId),
          threadId: ThreadId.make(action.threadId),
        });
        setDoneEntries((existing) => existing.filter((item) => item.key !== key));
        void navigate({
          to: "/$environmentId/$threadId",
          params: {
            environmentId: EnvironmentId.make(action.environmentId),
            threadId: ThreadId.make(action.threadId),
          },
        }).then(() => revealVoiceRequest(action));
        return;
      }
      case "dismiss-done": {
        setDoneEntries((existing) => existing.filter((item) => item.key !== action.key));
        return;
      }
      case "update-draft": {
        draftRef.current = action.text;
        setDraftText(action.text);
        return;
      }
      case "voice-start": {
        if (!speechRef.current.available && deepgramAvailableRef.current) {
          if (!assistantHandsFreeRef.current) toggleVoiceAssistantHandsFree();
          return;
        }
        void speechRef.current.start();
        return;
      }
      case "voice-stop": {
        if (!speechRef.current.available && deepgramAvailableRef.current) {
          if (assistantHandsFreeRef.current) toggleVoiceAssistantHandsFree();
          return;
        }
        void speechRef.current.stop();
        return;
      }
      case "voice-cancel": {
        if (!speechRef.current.available && deepgramAvailableRef.current) {
          if (assistantHandsFreeRef.current) toggleVoiceAssistantHandsFree();
          return;
        }
        speechRef.current.cancel();
        return;
      }
      case "assistant-open-voice-mode-modal": {
        window.focus();
        setVoiceModeOpen(true);
        return;
      }
      case "open-voice-settings": {
        void navigate({ to: "/settings/voice", hash: "voice-transcription-destination" });
        return;
      }
      case "open-island-settings": {
        void navigate({ to: "/settings/general", hash: "matter-island" });
        return;
      }
      case "submit-capture": {
        const text = composeCaptureText(action.text, action.files, action.urls);
        draftRef.current = "";
        setDraftText("");
        if (action.target.kind === "thread") {
          sendReplyToThread(
            action.target.environmentId,
            action.target.threadId,
            text,
            action.interactionMode,
          );
        } else if (action.target.kind === "new-thread") {
          startCaptureThread(text, action.interactionMode);
        } else {
          createCaptureTask(action.text, action.files, action.urls);
        }
        return;
      }
      case "approve-plan": {
        approveIslandPlan(action.environmentId, action.threadId, action.planId);
        return;
      }
      case "respond-approval": {
        void respondToApprovalFromIsland({
          environmentId: EnvironmentId.make(action.environmentId),
          input: {
            threadId: ThreadId.make(action.threadId),
            requestId: RuntimeRequestId.make(action.requestId),
            decision: action.decision as ProviderApprovalDecision,
          },
        });
        return;
      }
      case "respond-user-input": {
        void respondToUserInputFromIsland({
          environmentId: EnvironmentId.make(action.environmentId),
          input: {
            threadId: ThreadId.make(action.threadId),
            requestId: RuntimeRequestId.make(action.requestId),
            answers: action.answers,
          },
        });
        return;
      }
      case "dismiss-user-input": {
        void dismissUserInputFromIsland({
          environmentId: EnvironmentId.make(action.environmentId),
          input: {
            threadId: ThreadId.make(action.threadId),
            requestId: RuntimeRequestId.make(action.requestId),
          },
        });
        return;
      }
      case "voice-session-mute": {
        toggleVoiceAssistantMute();
        return;
      }
      case "voice-session-end": {
        setVoiceModeOpen(false);
        return;
      }
      case "voice-session-open-chat": {
        // Main has already brought the window forward; land on the chat the session is about.
        const voice = getVoiceAssistantState();
        const scope = voice.scopedThread ?? voice.originThread;
        if (scope) {
          void navigate({
            to: "/$environmentId/$threadId",
            params: {
              environmentId: EnvironmentId.make(scope.environmentId),
              threadId: ThreadId.make(scope.threadId),
            },
          });
        }
        return;
      }
      case "voice-session-approve":
      case "voice-session-deny": {
        void respondToApprovalFromIsland({
          environmentId: EnvironmentId.make(action.environmentId),
          input: {
            threadId: ThreadId.make(action.threadId),
            requestId: RuntimeRequestId.make(action.requestId),
            decision: action.type === "voice-session-approve" ? "accept" : "decline",
          },
        });
        return;
      }
      case "voice-session-retry": {
        retryVoiceSession();
        return;
      }
      case "voice-session-cancel-launch": {
        cancelVoiceLaunch();
        return;
      }
      // Main opens System Settings itself; nothing reaches here.
      case "voice-session-open-mic-settings":
      case "close-panel":
        return;
      case "composer-dictation-hold": {
        if (action.phase === "start") beginHeldDictation();
        else if (action.phase === "end") endHeldDictation();
        else cancelHeldDictation();
        return;
      }
    }
  });

  // Subscribe to Island actions from Electron main process
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes to desktop Island IPC action events
  useEffect(() => {
    if (!islandBridge) return;
    return islandBridge.onAction(handleIslandAction);
  }, [islandBridge, handleIslandAction]);

  // Build IslandSnapshot in render and sync to Electron
  const snapshot: IslandSnapshot | null = islandBridge
    ? {
        theme: resolvedTheme,
        botPanel: panelFocused && settings.enabled ? botPanel : null,
        botResult,
        mainWindowFocused,
        settings,
        threads,
        selectedThread: selectedShell
          ? {
              environmentId: selectedShell.environmentId,
              threadId: selectedShell.id,
              title: untitled(selectedShell.title),
            }
          : null,
        canStartThread: referenceProject !== null,
        canCreateTask: tasksApiConfig !== null,
        localEnvironmentId,
        voice: {
          phase: speech.state.phase,
          level: speech.level,
          previewCommitted: speech.preview?.committed ?? "",
          previewTentative: speech.preview?.tentative ?? "",
          draftText,
          draftRevision,
          error: speech.state.phase === "error" ? speech.state.error : null,
          available: speech.available || deepgramAvailable,
        },
        assistant: toIslandVoiceAssistantState(assistantState),
        voiceWorkLabels: {
          review: gt`Review`,
          cancelTask: gt`Cancel task`,
          interrupt: gt({ context: "verb, stops the spoken reply" })`Interrupt`,
          idleWarning: gt`Voice Mode ends in 30 seconds.`,
          reconnecting: gt`Reconnecting… Some audio may be missing.`,
          openChat: gt`Open chat`,
        },
        voiceSession: assistantState.sessionOpen
          ? {
              view: voiceSessionView,
              label: voiceSessionLabel,
              labels: {
                mute: gt({ context: "Voice Mode button" })`Mute`,
                unmute: gt({ context: "Voice Mode button" })`Unmute`,
                openChat: gt({ context: "Voice Mode button" })`Open in chat`,
                end: gt({ context: "Voice Mode button, ends the voice session" })`End`,
                allow: gt({ context: "verb, response to an approval request" })`Approve`,
                deny: gt({ context: "verb, response to an approval request" })`Decline`,
                cancel: gt({ context: "Voice Mode button, stops a thread from starting" })`Cancel`,
                retry: gt({ context: "Voice Mode button" })`Retry`,
                interrupted: gt({ context: "marks a spoken reply the user cut off" })`Interrupted`,
                micBlockedHelp: gt`Matter can't use the microphone. Allow it in System Settings.`,
                launchHint: gt({
                  context: "beside a Cancel button; stops a thread from starting",
                })`Say stop, or Cancel`,
                openSettings: gt({
                  context: "Voice Mode button, opens macOS microphone privacy settings",
                })`Open Settings`,
                keyReturn: gt({ context: "Keyboard key name, read by VoiceOver" })`Return`,
                keyEscape: gt({ context: "Keyboard key name, read by VoiceOver" })`Escape`,
                keyEndGesture: gt({
                  context: "Keyboard gesture that ends a Voice Mode session, read by VoiceOver",
                })`Double-tap Right Option`,
              },
            }
          : null,
      }
    : null;

  const lastSnapshotSyncRef = useRef(0);
  const lastSnapshotSentRef = useRef("");
  const pendingSnapshotRef = useRef<IslandSnapshot | null>(null);
  const trailingSyncTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Audio levels re-render this host many times a second; the trailing flush keeps IPC at ~30Hz
  // without ever dropping the final state. Every render builds a new snapshot object, so one
  // that reads the same as the last one sent is not sent again.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- pushes Island state snapshots to the floating Electron panel
  useEffect(() => {
    if (!islandBridge || !snapshot) return;
    pendingSnapshotRef.current = snapshot;
    const flush = () => {
      trailingSyncTimerRef.current = null;
      const next = pendingSnapshotRef.current;
      if (!next) return;
      pendingSnapshotRef.current = null;
      const serialized = JSON.stringify(next);
      if (serialized === lastSnapshotSentRef.current) return;
      lastSnapshotSentRef.current = serialized;
      lastSnapshotSyncRef.current = Date.now();
      void islandBridge.syncSnapshot(next).catch(() => {
        // Not delivered: let the next render send it again.
        lastSnapshotSentRef.current = "";
      });
    };
    const wait = SNAPSHOT_SYNC_INTERVAL_MS - (Date.now() - lastSnapshotSyncRef.current);
    if (wait <= 0) {
      flush();
    } else if (trailingSyncTimerRef.current === null) {
      trailingSyncTimerRef.current = setTimeout(flush, wait);
    }
  }, [islandBridge, snapshot]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- clears the trailing IPC flush timer on unmount
  useEffect(
    () => () => {
      if (trailingSyncTimerRef.current !== null) clearTimeout(trailingSyncTimerRef.current);
    },
    [],
  );

  return (
    <>
      {panelFocused && settings.enabled && islandBridge ? (
        <IslandBotBridge
          bridge={islandBridge}
          mainShells={mainShells}
          onPanel={publishBots}
          onResult={setBotResult}
        />
      ) : null}
      <VoiceBriefingCoordinator />
      <MatterVoiceOrbPanelBridge mainWindowFocused={mainWindowFocused} />
      {floatingVoiceMode
        ? createPortal(
            <div
              className={cn(
                "pointer-events-none inset-x-0 bottom-4 z-40 flex justify-center px-4",
                pageCard ? "absolute" : "fixed",
              )}
            >
              <MatterVoiceOrbOverlayHost />
            </div>,
            pageCard ?? document.body,
          )
        : null}
    </>
  );
}
