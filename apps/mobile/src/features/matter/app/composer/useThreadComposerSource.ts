import { rememberSendingPane } from "../chat/chatScrollRows";
import { useAtomValue } from "@effect/atom-react";
import { managedRuntimeModeDenial } from "@t3tools/client-runtime/contract-labels";
import { FORK_UNAVAILABLE, type ForkLatest } from "@t3tools/client-runtime/state/composer-dispatch";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import {
  resolveLatestForkTarget,
  type CodexFeedbackSubmission,
} from "@t3tools/client-runtime/state/threads";
import {
  declinePendingApprovals,
  sendApprovalFeedback,
} from "@t3tools/client-runtime/state/thread-requests";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { clampManagedRuntimeMode } from "@t3tools/contracts/managedPolicy";
import type { RuntimeMode } from "@t3tools/contracts/providerPolicy";
import type { UsageLimitsReport } from "@t3tools/contracts/providerUsageLimits";
import { useGT, useMessages } from "gt-react-native";
import { useState } from "react";
import { useNavigation } from "@react-navigation/native";
import { Keyboard } from "react-native";

import * as Dialog from "../../../../components/ui/Dialog";
import type { FollowUpBehavior } from "../../../../lib/followUpBehavior";
import {
  buildModelOptions,
  isModelSelectionUnavailable,
  serverConfigForCwd,
  withStoredThreadModelOptions,
} from "../../../../lib/modelOptions";
import { scopedThreadKey } from "../../../../lib/scopedEntities";
import { uuidv4 } from "../../../../lib/uuid";
import { appAtomRegistry } from "../../../../state/atom-registry";
import { useQuietThreadShell, useThreadReportedModelSelection } from "../../../../state/entities";
import { getQueuedRunEdit, type QueuedRunEdit } from "../../../../state/queued-run-edit";
import { useEnvironmentScopeDenied } from "../../../../state/session";
import {
  clearThreadComposerError,
  threadComposerErrorsAtom,
} from "../../../../state/thread-composer-error";
import { selectThreadModel } from "../../../../state/thread-model-selection";
import { environmentThreadDetails, threadEnvironment } from "../../../../state/threads";
import { useAtomCommand } from "../../../../state/use-atom-command";
import {
  setFreshSessionPending,
  updateComposerDraftSettings,
  useComposerDraft,
  useComposerDraftSettings,
} from "../../../../state/use-composer-drafts";
import {
  rememberModelOptions,
  withRememberedModelOptions,
} from "../../../../state/use-model-option-memory";
import {
  useRemoteEnvironmentRuntime,
  useSavedRemoteConnection,
} from "../../../../state/use-remote-environment-registry";
import { useSelectedThreadRequests } from "../../../../state/use-selected-thread-requests";
import { useSelectedThreadWorktree } from "../../../../state/use-selected-thread-worktree";
import { useThreadComposerState } from "../../../../state/use-thread-composer-state";
import { useQuietVisibleTurnItemsValue } from "../../../../state/use-thread-detail";
import { useThreadSelection } from "../../../../state/use-thread-selection";
import type { ThreadStructureVisibleTurnItem } from "@t3tools/client-runtime/state/models";
import { createResendIds } from "@t3tools/client-runtime/matter/resend-ids";
import { resumeThread } from "@t3tools/client-runtime/state/resume-thread";
import { runtimeModeChoicesForSupportedModes } from "../../../threads/thread-settings-options";
import { useStartSideChat } from "../../../threads/useStartSideChat";
import { useMissingWorkspace } from "../../../threads/useThreadWorkspace";
import { deriveMatterMobileInteractionMode } from "../../composer/matterComposerLogic";
import { useHoldWhileRevealing } from "../chat/ChatMotionHeight";
import { useMatterForkFromRun, watchMatterShownPage } from "../chat/useMatterForkFromRun";
import { useThreadOrchestrate } from "../orchestrate/useComposerOrchestrate";
import { questionTakesChoicesOnly } from "./composerLogic";
import type { ComposerSource } from "./composerSource";

/** Outside the hook, so a tool call that leaves the answer alone renders nothing. */
const selectHasCompactableMessage = (rows: ReadonlyArray<ThreadStructureVisibleTurnItem>) =>
  rows.some(
    ({ item }) =>
      item.type === "user_message" &&
      ((item.attachments?.length ?? 0) > 0 || item.text.trim().toLowerCase() !== "/compact"),
  );

const resumes = createResendIds(uuidv4);

/** What only an existing thread's composer has: its run, queue, notices and approvals. */
export interface ComposerThreadState {
  readonly shell: EnvironmentThreadShell;
  readonly threadKey: string;
  readonly environmentLabel: string | null;
  /** Editing a queued message; the field holds its text until Save or Cancel. */
  readonly queuedEdit: {
    readonly edit: QueuedRunEdit;
    readonly saving: boolean;
    readonly cancel: () => void;
    readonly removeAttachment: (attachmentId: string) => void;
  } | null;
  readonly busy: boolean;
  readonly canStop: boolean;
  readonly stop: () => void;
  readonly resume: (() => Promise<void>) | null;
  readonly canSteer: boolean;
  readonly followUpBehavior: FollowUpBehavior;
  readonly queueCount: number;
  /** A send declines the open approval and redirects the agent, or answers it as feedback. */
  readonly redirectsApproval: boolean;
  readonly approvalPlaceholder: string | null;
  /** An open question takes only its card's choices, so the field rests and keeps its draft. */
  readonly choosesAbove: boolean;
  readonly compactBeforeSend: {
    readonly tokens: number;
    readonly keepFullHistory: boolean;
    readonly toggleKeepFullHistory: () => void;
  } | null;
  readonly hasCompactableConversation: boolean;
  /** Whether thread-level local slash commands such as `/fork` are currently allowed. */
  readonly canForkCommand: boolean;
  readonly onForkLatest?: ForkLatest | undefined;
  /** Arms `/clear`; null where a fresh session isn't offered. */
  readonly freshSession: (() => void) | null;
  readonly freshSessionArmed: boolean;
  readonly offersSideChat: boolean;
  readonly canOperate: boolean;
  readonly operateDenied: boolean;
  readonly notices: {
    readonly error: { readonly message: string; readonly dismiss: () => void } | null;
    readonly feedback: ReadonlyArray<CodexFeedbackSubmission>;
    readonly dismissFeedback: (id: CodexFeedbackSubmission["id"]) => void;
    readonly keepSession: () => void;
    /** The thread's mode is above the machine's managed ceiling; the server refuses every turn. */
    readonly managedRuntime: {
      readonly denial: string;
      readonly switchTo: { readonly mode: RuntimeMode; readonly label: string } | null;
      readonly apply: (mode: RuntimeMode) => void;
    } | null;
  };
  readonly usageLimits: {
    readonly report: UsageLimitsReport | null;
    readonly show: (report: UsageLimitsReport | null) => void;
  };
}

/**
 * An existing thread's composer state, from the classic composer's state hooks: its draft,
 * model and modes, and a send that redirects an open approval the way the classic screen does.
 * Null until the thread's shell has loaded.
 */
export function useThreadComposerSource(input: {
  readonly paneKey?: string | undefined;
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly readOnly: boolean;
}): { readonly source: ComposerSource; readonly thread: ComposerThreadState } | null {
  const gt = useGT();
  const messages = useMessages();
  const navigation = useNavigation();
  const ref = { environmentId: input.environmentId, threadId: input.threadId };
  const threadKey = scopedThreadKey(input.environmentId, input.threadId);
  const canOperateThread = !input.readOnly;
  const shell = useQuietThreadShell(ref);
  const missingWorkspace = useMissingWorkspace(shell);
  const { selectedThreadCwd } = useSelectedThreadWorktree();
  const startSideChat = useStartSideChat();
  const composer = useThreadComposerState({
    startSideChat,
    workspaceMissing: missingWorkspace !== null,
  });
  const { selectedThreadDetailRef } = useThreadSelection();
  const hasCompactableConversation = useQuietVisibleTurnItemsValue(
    selectedThreadDetailRef,
    selectHasCompactableMessage,
  );
  const requests = useSelectedThreadRequests();
  const reportedModel = useThreadReportedModelSelection(ref);
  const runtime = useRemoteEnvironmentRuntime(input.environmentId);
  const savedConnection = useSavedRemoteConnection(input.environmentId);
  const operateDenied = useEnvironmentScopeDenied(
    input.environmentId,
    AuthOrchestrationOperateScope,
  );
  const serverConfig = runtime?.serverConfig ?? null;
  const connectionState = runtime?.connectionState ?? "available";
  const composerError = useAtomValue(threadComposerErrorsAtom)[threadKey]?.message ?? null;
  const draftKey = composer.composerDraftKey ?? threadKey;
  const draft = useComposerDraft(draftKey);
  const threadDraftSettings = useComposerDraftSettings(threadKey);
  const [usageLimits, setUsageLimits] = useState<UsageLimitsReport | null>(null);

  const interruptTurn = useAtomCommand(threadEnvironment.interruptTurn, {
    label: "thread interrupt",
    reportFailure: false,
  });
  const resumeThreadQueue = useAtomCommand(threadEnvironment.resumeThreadQueue, {
    label: "resume queue",
    reportFailure: false,
  });
  const continueThreadRun = useAtomCommand(threadEnvironment.startTurn, {
    label: "continue thread",
    reportFailure: false,
  });
  const setRuntimeModeCommand = useAtomCommand(threadEnvironment.setRuntimeMode, {
    label: "set thread runtime mode",
    reportFailure: false,
  });
  const setInteractionModeCommand = useAtomCommand(threadEnvironment.setInteractionMode, {
    label: "set thread interaction mode",
    reportFailure: false,
  });

  // A run ending as its last chunk lands keeps Stop until the reply has grown in.
  const canStop = useHoldWhileRevealing(composer.interruptibleRunId !== null);

  const orchestrate = useThreadOrchestrate(ref, {
    available: connectionState === "connected" && canOperateThread,
    refreshKey: `${shell?.latestRun?.runId ?? ""}:${shell?.latestRun?.status ?? ""}`,
  });

  const canRunThreadCommand =
    canOperateThread &&
    composer.queuedRunEdit === null &&
    requests.activePendingApproval === null &&
    requests.activePendingUserInput === null;
  const { fork, busy: forking } = useMatterForkFromRun(input.environmentId, shell?.title ?? "");
  const forkTargetAtom = environmentThreadDetails.latestForkTargetAtom(
    canRunThreadCommand ? ref : null,
  );
  const forkTarget = useAtomValue(forkTargetAtom);
  const forkLatest: ForkLatest = async (consumeCommand) => {
    const stillOnSourcePage = watchMatterShownPage();
    const target = await resolveLatestForkTarget(
      appAtomRegistry,
      forkTargetAtom,
      threadEnvironment.loadEarlierHistory,
    );
    if (!stillOnSourcePage() || getQueuedRunEdit(threadKey)) return;
    const pending = appAtomRegistry.get(environmentThreadDetails.pendingRequestsAtom(ref));
    if (pending?.approvals.length || pending?.userInputs.length) return;
    if (!target) Dialog.alert(messages(FORK_UNAVAILABLE));
    else if (consumeCommand()) fork(target);
  };

  if (shell === null) return null;
  const modelSelection = composer.modelSelection ?? shell.modelSelection;
  const runtimeMode = threadDraftSettings.runtimeMode ?? composer.runtimeMode ?? shell.runtimeMode;
  const selectedThread = {
    ...shell,
    modelSelection,
    runtimeMode,
    interactionMode: composer.interactionMode ?? shell.interactionMode,
  };
  const activeApproval = requests.activePendingApproval;
  const activeUserInput = requests.activePendingUserInput;
  const approvalsRedirect = requests.activePendingApprovals.length > 0 && activeUserInput === null;
  const queuedEdit = composer.queuedRunEdit;
  const choosesAbove = queuedEdit === null && questionTakesChoicesOnly(activeUserInput);
  const freshSessionAvailable =
    canOperateThread &&
    queuedEdit === null &&
    activeApproval === null &&
    activeUserInput === null &&
    selectedThread.latestRun != null &&
    serverConfig?.environment.capabilities.freshContext === true;
  const provider =
    serverConfig?.providers.find((entry) => entry.instanceId === modelSelection.instanceId) ?? null;
  const modelOptions = buildModelOptions(
    serverConfigForCwd(serverConfig, selectedThreadCwd),
    modelSelection,
    composer.canSwitchThreadProvider ? undefined : modelSelection.instanceId,
    shell.projectId,
  );
  const runtimeChoices = runtimeModeChoicesForSupportedModes(provider?.supportedRuntimeModes);
  const managedDenial = canOperateThread
    ? managedRuntimeModeDenial(serverConfig?.managedPolicy, runtimeMode, messages)
    : undefined;
  const managedTarget =
    managedDenial === undefined
      ? undefined
      : clampManagedRuntimeMode(
          serverConfig?.managedPolicy,
          runtimeMode,
          runtimeChoices.map((choice) => choice.mode),
        );
  const managedTargetLabel = runtimeChoices.find((choice) => choice.mode === managedTarget)?.label;
  const editable = canOperateThread || connectionState !== "connected";
  const settingsLocked = queuedEdit !== null && composer.isSavingQueuedEdit;

  const stop = () => {
    if (!canOperateThread || composer.interruptibleRunId === null) return;
    void interruptTurn({
      environmentId: input.environmentId,
      input: { threadId: input.threadId, runId: composer.interruptibleRunId },
    });
  };

  const resume = async () => {
    const resumed = `${threadKey}:${composer.resumableRunId}`;
    await resumeThread({
      thread: shell,
      resumableRunId: composer.resumableRunId,
      queueHeld: composer.queueHeld,
      runtimeMode: composer.runtimeMode ?? shell.runtimeMode,
      interactionMode: composer.interactionMode ?? shell.interactionMode,
      modelSelection: composer.modelSelection,
      ...resumes.take(resumed),
      settled: (result) => resumes.settle(resumed, result),
      createdAt: new Date().toISOString(),
      setRuntimeMode: setRuntimeModeCommand,
      setInteractionMode: setInteractionModeCommand,
      startTurn: continueThreadRun,
      resumeQueue: resumeThreadQueue,
    });
  };

  // Sending to a thread with an approval open declines it and redirects the agent, as the classic
  // screen does; approval feedback goes back as the answer instead.
  const send: ComposerSource["send"] = async ({ followUp, stillSendable }) => {
    if (choosesAbove) return { sent: false };
    const approvals = requests.activePendingApprovals;
    const beforeDispatch = approvalsRedirect
      ? async (text: string, hasAttachmentsOrContext: boolean) => {
          if (!stillSendable() || requests.respondingApprovalId !== null) return false;
          const target = approvals[0];
          if (target?.supportsFeedback) {
            if (hasAttachmentsOrContext) {
              Dialog.alert(
                gt`Approval feedback`,
                gt`Send approval feedback without attachments or added context.`,
              );
              return false;
            }
            return (await sendApprovalFeedback(target, text, requests.onRespondToApproval))
              ? ("responded" as const)
              : false;
          }
          return (
            (await declinePendingApprovals(approvals, requests.onRespondToApproval)) &&
            stillSendable()
          );
        }
      : undefined;
    const messageId = await composer.onSendMessage(followUp, beforeDispatch, (id) =>
      rememberSendingPane(id, input.paneKey ?? threadKey),
    );
    if (messageId === null) return { sent: false };
    setUsageLimits(null);
    return { sent: true, thread: ref };
  };

  const source: ComposerSource = {
    kind: "thread",
    draftKey,
    environmentId: input.environmentId,
    threadId: input.threadId,
    title: shell.title || gt`Untitled chat`,
    projectId: shell.projectId,
    projectCwd: selectedThreadCwd,
    serverConfig,
    connectionState,
    canOperate: editable,
    provider,
    model: {
      selection: modelSelection,
      reported: reportedModel,
      setOptions: (options) => {
        rememberModelOptions(modelSelection.instanceId, modelSelection.model, options);
        selectThreadModel({ ...ref, draftKey }, { ...modelSelection, options }, messages);
      },
      options: modelOptions,
      canChange: editable && !settingsLocked,
      unavailable:
        connectionState === "connected" &&
        isModelSelectionUnavailable(serverConfig, modelSelection, shell.projectId),
      select: (option) =>
        selectThreadModel(
          { ...ref, draftKey },
          withStoredThreadModelOptions(
            { ...option, selection: withRememberedModelOptions(option.selection) },
            shell.modelSelection,
          ),
          messages,
        ),
      openOptions: () => {
        Keyboard.dismiss();
        navigation.navigate(
          ...([
            "ThreadSettingsSheet",
            { environmentId: input.environmentId, threadId: input.threadId, draftKey },
          ] as never),
        );
      },
    },
    mode: {
      state: deriveMatterMobileInteractionMode({
        draftInteractionMode: draft.interactionMode,
        thread: selectedThread,
        isServerThread: true,
        provider,
      }),
      canChange: editable && queuedEdit === null,
      set: composer.setInteractionMode,
    },
    permissions: {
      current: runtimeMode,
      canChange: editable && !settingsLocked,
      set: (mode) => updateComposerDraftSettings(threadKey, { runtimeMode: mode }),
    },
    project: null,
    orchestrate,
    attachments: {
      pickMedia: composer.onPickDraftMedia,
      pickFiles: composer.onPickDraftFiles,
      addImages: composer.onNativePasteImages,
      pasteText: composer.onNativePasteText,
      remove: composer.onRemoveDraftImage,
    },
    sendBlockedReason:
      missingWorkspace !== null && queuedEdit === null ? gt`Workspace folder missing` : null,
    send,
  };

  const thread: ComposerThreadState = {
    shell: selectedThread,
    threadKey,
    environmentLabel: savedConnection?.environmentLabel ?? null,
    queuedEdit:
      queuedEdit === null
        ? null
        : {
            edit: queuedEdit,
            saving: composer.isSavingQueuedEdit,
            cancel: composer.cancelQueuedRunEdit,
            removeAttachment: composer.onRemoveQueuedEditAttachment,
          },
    busy: composer.activeThreadBusy,
    canStop,
    stop,
    resume: composer.canResume && missingWorkspace === null ? resume : null,
    canSteer: composer.canSteerActiveTurn,
    followUpBehavior: approvalsRedirect ? "steer" : composer.followUpBehavior,
    queueCount: composer.selectedThreadQueueCount,
    redirectsApproval: approvalsRedirect,
    approvalPlaceholder: activeApproval
      ? activeApproval.supportsFeedback
        ? gt`Decline with feedback`
        : gt`Decline with a message`
      : null,
    choosesAbove,
    compactBeforeSend: composer.compactBeforeSend,
    hasCompactableConversation: hasCompactableConversation && !composer.isCompacting,
    canForkCommand: canRunThreadCommand,
    onForkLatest: forkTarget && !forking ? forkLatest : undefined,
    freshSession: freshSessionAvailable ? () => setFreshSessionPending(threadKey, true) : null,
    freshSessionArmed: threadDraftSettings.freshContext === true,
    offersSideChat:
      composer.sideChatUnavailableReason === null &&
      canOperateThread &&
      queuedEdit === null &&
      activeApproval === null &&
      activeUserInput === null,
    canOperate: canOperateThread,
    operateDenied,
    notices: {
      error:
        composerError === null
          ? null
          : { message: composerError, dismiss: () => clearThreadComposerError(threadKey) },
      feedback: composer.feedbackSubmissions,
      dismissFeedback: composer.dismissFeedback,
      keepSession: () => setFreshSessionPending(threadKey, false),
      managedRuntime:
        managedDenial === undefined
          ? null
          : {
              denial: managedDenial,
              switchTo:
                managedTarget === undefined || managedTargetLabel === undefined
                  ? null
                  : { mode: managedTarget, label: messages(managedTargetLabel) },
              apply: (mode) => updateComposerDraftSettings(threadKey, { runtimeMode: mode }),
            },
    },
    usageLimits: { report: usageLimits, show: setUsageLimits },
  };
  return { source, thread };
}
