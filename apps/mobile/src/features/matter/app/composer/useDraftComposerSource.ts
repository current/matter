import { useIsFocused } from "@react-navigation/native";
import { useAtomValue } from "@effect/atom-react";
import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import { isScratchProject } from "@t3tools/client-runtime/state/projects";
import {
  runAtomCommand,
  settlePromise,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import {
  AuthOrchestrationOperateScope,
  PROVIDER_SEND_TURN_MAX_ATTACHMENTS,
  type EnvironmentId,
} from "@t3tools/contracts";
import { threadContextsOutsideEnvironment } from "@t3tools/shared/composerContextReferences";
import { AsyncResult } from "effect/reactivity";
import { msg, useMessages } from "gt-react-native";
import { use, useEffect, useRef } from "react";

import * as Dialog from "../../../../components/ui/Dialog";
import { makeTurnCommandMetadata } from "../../../../lib/commandMetadata";
import { composerContextSendBlockReason } from "../../../../lib/composerContext";
import {
  describeUnavailableModelSelection,
  isModelSelectionUnavailable,
  resolveSelectableModelSelection,
} from "../../../../lib/modelOptions";
import { scopedProjectKey } from "../../../../lib/scopedEntities";
import { appAtomRegistry } from "../../../../state/atom-registry";
import {
  composerAttachmentUploadBlockReason,
  composerAttachmentsStillUploading,
  composerAttachmentUploadsAtom,
} from "../../../../state/composer-attachment-uploads";
import { abortComposerDraftOperations } from "../../../../state/composerDraftOperations";
import {
  useEnvironmentServerConfig,
  useProjects,
  useServerConfigs,
} from "../../../../state/entities";
import { mobilePreferencesAtom, saveMobilePreferences } from "../../../../state/preferences";
import { useProjectClone } from "../../../../state/projectClones";
import { readEnvironmentScope, useEnvironmentScope } from "../../../../state/session";
import { enqueueThreadOutboxMessage } from "../../../../state/thread-outbox";
import { useComposerAttachmentActions } from "../../../../state/use-composer-attachment-actions";
import {
  clearComposerDraftContent,
  composerContextImportsAtom,
  getComposerDraftSnapshot,
  scheduleUnusedComposerAttachmentCleanup,
  useComposerDraft,
} from "../../../../state/use-composer-drafts";
import { useRemoteEnvironmentRuntime } from "../../../../state/use-remote-environment-registry";
import { useWorkspaceEnvironments } from "../../../../state/workspace";
import { incomingShareImports, useIncomingShare } from "../../../sharing/IncomingShareProvider";
import { idleShareImportPhaseAtom } from "../../../threads/incomingShareImport";
import { useNewTaskFlow } from "../../../threads/new-task-flow-provider";
import {
  deriveMatterMobileInteractionMode,
  resolveMatterMobileModeSend,
} from "../../composer/matterComposerLogic";
import {
  findReservedShareProject,
  resolveMatterShareImportTarget,
} from "../navigation/matterIncomingShare";
import { ShellChromeContext } from "../navigation/shellChrome";
import {
  clearDraftOrchestrate,
  useApplyDraftOrchestrate,
  useDraftOrchestrate,
} from "../orchestrate/useComposerOrchestrate";
import type { ComposerSendResult, ComposerSource } from "./composerSource";
import {
  buildDraftProjectMenuActions,
  chooseHomeDraftProject,
  draftProjectLabel,
  parseDraftProjectAction,
} from "./draftComposerLogic";

/** The flow the Home composer's draft lives in; the classic draft routes never use it. */
export const MATTER_HOME_DRAFT_FLOW_KEY = "matter-home-composer";

const NOT_SENT: ComposerSendResult = { sent: false };

/**
 * The composer on Home, before any thread exists: a new-thread draft whose send creates the
 * thread. Must be called inside
 * `<NewTaskFlowProvider active flowKey={MATTER_HOME_DRAFT_FLOW_KEY}>`.
 */
export function useDraftComposerSource(input: {
  readonly environmentId: EnvironmentId | null;
}): ComposerSource {
  const m = useMessages();
  const chrome = use(ShellChromeContext);
  const isFocused = useIsFocused();
  const { pendingShare } = useIncomingShare();
  const flow = useNewTaskFlow();
  const projects = useProjects();
  const serverConfigs = useServerConfigs();
  const workspaceEnvironments = useWorkspaceEnvironments();
  const selectedProject = flow.selectedProject;
  const environmentId = selectedProject?.environmentId ?? null;
  const environmentRuntime = useRemoteEnvironmentRuntime(environmentId);
  const connectionState = environmentRuntime?.connectionState ?? "offline";
  const environmentConnected = connectionState === "connected";
  const serverConfig = useEnvironmentServerConfig(environmentId);
  const hasOperateScope = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const draft = useComposerDraft(flow.draftKey);
  const orchestrate = useDraftOrchestrate(flow.draftKey, environmentConnected && hasOperateScope);
  const applyDraftOrchestrate = useApplyDraftOrchestrate();

  const isScratch = (project: EnvironmentProject) =>
    isScratchProject(project, serverConfigs.get(project.environmentId)?.scratchWorkspaceRoot);
  const preferences = useAtomValue(mobilePreferencesAtom);
  // The remembered project decides the first pick, so wait for the saved preferences.
  const preferencesSettled =
    AsyncResult.isSuccess(preferences) || AsyncResult.isFailure(preferences);
  const defaultProject = !preferencesSettled
    ? null
    : chooseHomeDraftProject({
        projects,
        scopes: flow.projectScopes,
        environmentId: input.environmentId,
        connectedEnvironmentIds: new Set(
          workspaceEnvironments
            .filter((environment) => environment.connectionState === "connected")
            .map((environment) => environment.environmentId),
        ),
        preferences: AsyncResult.isSuccess(preferences) ? preferences.value : undefined,
        isScratch,
      });

  const reservedShareProject = findReservedShareProject(pendingShare, projects);
  // Until a project is applied the flow has no draft to type into; a new machine filter on Home
  // moves a draft that sits on another machine.
  const appliedEnvironmentRef = useRef<EnvironmentId | null | undefined>(undefined);
  const { setProject, submitting } = flow;
  const hasDraft = flow.draftKey !== null;
  const selectedEnvironmentId = selectedProject?.environmentId ?? null;
  const selectedProjectId = selectedProject?.id ?? null;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- stamps the flow's draft with its first project once projects load, follows Home's machine filter, and aligns with a reserved incoming share
  useEffect(() => {
    if (
      !submitting &&
      reservedShareProject !== null &&
      (selectedEnvironmentId !== reservedShareProject.environmentId ||
        selectedProjectId !== reservedShareProject.id)
    ) {
      appliedEnvironmentRef.current = input.environmentId;
      setProject(reservedShareProject);
      return;
    }
    const filterChanged =
      appliedEnvironmentRef.current !== undefined &&
      appliedEnvironmentRef.current !== input.environmentId;
    const offFilter =
      filterChanged &&
      input.environmentId !== null &&
      selectedEnvironmentId !== input.environmentId;
    if (hasDraft && !offFilter) {
      appliedEnvironmentRef.current = input.environmentId;
      return;
    }
    if (submitting) return;
    if (defaultProject === null) {
      // A machine with no open project keeps the draft where it is.
      if (hasDraft) appliedEnvironmentRef.current = input.environmentId;
      return;
    }
    appliedEnvironmentRef.current = input.environmentId;
    setProject(defaultProject);
  }, [
    defaultProject,
    hasDraft,
    input.environmentId,
    reservedShareProject,
    selectedEnvironmentId,
    selectedProjectId,
    setProject,
    submitting,
  ]);

  const rememberProject = (project: EnvironmentProject) => {
    if (isScratch(project)) return;
    const current = appAtomRegistry.get(mobilePreferencesAtom);
    if (!AsyncResult.isSuccess(current)) return;
    const last = current.value.lastThreadProject;
    if (last?.environmentId === project.environmentId && last.projectId === project.id) return;
    void runAtomCommand(appAtomRegistry, saveMobilePreferences, {
      lastThreadProject: { environmentId: project.environmentId, projectId: project.id },
    });
  };

  const projectCloneState = useProjectClone(
    selectedProject
      ? { environmentId: selectedProject.environmentId, projectId: selectedProject.id }
      : null,
  );
  const cloneBlocksStart =
    projectCloneState !== "pending" &&
    projectCloneState !== null &&
    projectCloneState.phase !== "done";
  const contextImports = useAtomValue(composerContextImportsAtom);
  const isImportingContext = flow.draftKey ? contextImports[flow.draftKey] === true : false;
  const canImportShare =
    isFocused && (chrome === null || (chrome.section === "HomeTab" && chrome.chat === null));
  const shareImportTarget = resolveMatterShareImportTarget({
    flowKey: MATTER_HOME_DRAFT_FLOW_KEY,
    active: canImportShare,
    pendingShare,
    draftKey: flow.draftKey,
    selectedProject,
    serverConfig,
    submitting: flow.submitting,
    projects,
  });
  const shareImportPhase = useAtomValue(
    shareImportTarget === null
      ? idleShareImportPhaseAtom
      : incomingShareImports.phaseAtom(shareImportTarget),
  );
  const isImportingShare = useAtomValue(
    incomingShareImports.inFlightAtom(MATTER_HOME_DRAFT_FLOW_KEY),
  );
  const shareImportPending =
    isImportingShare ||
    (shareImportTarget !== null &&
      shareImportPhase !== "cancelled" &&
      shareImportPhase !== "failed" &&
      shareImportPhase !== "done");
  const locked = flow.submitting || isImportingContext || shareImportPending;

  const attachmentActions = useComposerAttachmentActions({
    draftKey: flow.draftKey,
    serverConfig,
    locked,
  });

  const projectLabel = selectedProject
    ? flow.isScratchDraft
      ? m(msg("No project"))
      : draftProjectLabel(flow.projectScopes, selectedProject)
    : null;

  const sendBlockedReason = !selectedProject
    ? m(msg("Choose a project"))
    : cloneBlocksStart
      ? m(msg("Wait for the project clone to finish."))
      : flow.submitting
        ? m(msg("Starting the thread…"))
        : flow.workspaceMode === "worktree" &&
            (!flow.isGitRepoKnown || (flow.isGitRepo && !flow.selectedBranchName))
          ? m(msg("Choose a base branch before creating a worktree."))
          : null;

  const send: ComposerSource["send"] = async ({ stillSendable }) => {
    const project = flow.selectedProject;
    const draftKey = flow.draftKey;
    if (!project || !draftKey || cloneBlocksStart || locked) return NOT_SENT;
    if (
      environmentConnected &&
      !readEnvironmentScope(project.environmentId, AuthOrchestrationOperateScope)
    ) {
      return NOT_SENT;
    }
    if (appAtomRegistry.get(composerContextImportsAtom)[draftKey]) return NOT_SENT;
    const snapshot = getComposerDraftSnapshot(draftKey);
    const modelSelection =
      resolveSelectableModelSelection(serverConfig, snapshot.modelSelection ?? null, project.id) ??
      flow.selectedModel;
    const workspaceSelection = flow.resolveWorkspaceSelection(snapshot.workspaceSelection);
    const draftProvider =
      serverConfig?.providers.find(
        (provider) => provider.instanceId === modelSelection?.instanceId,
      ) ?? null;
    const modeSend = resolveMatterMobileModeSend({
      prompt: snapshot.text.trim(),
      bypass: false,
      editingQueuedMessage: false,
      modeState: deriveMatterMobileInteractionMode({
        draftInteractionMode: snapshot.interactionMode,
        thread: undefined,
        isServerThread: false,
        provider: draftProvider,
      }),
      attachmentCount: snapshot.attachments.length,
      contextCount: snapshot.context?.records.length ?? 0,
    });
    if (modeSend.kind === "switch") {
      flow.setInteractionMode(modeSend.nextMode);
      flow.setPrompt("");
      return NOT_SENT;
    }

    const states = appAtomRegistry.get(composerAttachmentUploadsAtom);
    const attachmentBlockReason = composerAttachmentUploadBlockReason(
      {
        environmentId: project.environmentId,
        attachments: snapshot.attachments,
        connected: environmentConnected,
        serverConfig,
        states,
      },
      m,
    );
    if (
      attachmentBlockReason !== null ||
      !modelSelection ||
      (modeSend.text.trim().length === 0 && snapshot.attachments.length === 0) ||
      flow.submitting ||
      (workspaceSelection.mode === "worktree" && flow.isGitRepo && !workspaceSelection.branch)
    ) {
      return NOT_SENT;
    }
    if (
      environmentConnected &&
      isModelSelectionUnavailable(serverConfig, modelSelection, project.id)
    ) {
      const { title, detail } = describeUnavailableModelSelection(
        serverConfig,
        modelSelection,
        project.id,
      );
      Dialog.alert(title, detail);
      return NOT_SENT;
    }
    // Recovery may retain over-cap attachments; block send before uploading a turn the server would reject.
    if (snapshot.attachments.length > PROVIDER_SEND_TURN_MAX_ATTACHMENTS) {
      Dialog.alert(
        m(msg("Too many attachments")),
        m(
          msg`Remove attachments until there are at most ${{ max: PROVIDER_SEND_TURN_MAX_ATTACHMENTS }}.`,
        ),
      );
      return NOT_SENT;
    }
    const contextBlockReason = composerContextSendBlockReason(snapshot.context);
    if (contextBlockReason) {
      Dialog.alert(m(msg("Too much context")), contextBlockReason);
      return NOT_SENT;
    }
    const strandedThread = threadContextsOutsideEnvironment({
      text: snapshot.text,
      records: snapshot.context?.records ?? [],
      environmentId: project.environmentId,
      linkedEnvironments: flow.linkedEnvironments,
    })[0];
    if (strandedThread) {
      const owner = flow.environments.find(
        (environment) => environment.environmentId === strandedThread.environmentId,
      )?.environmentLabel;
      Dialog.alert(
        m(msg("Attached thread unavailable")),
        owner === undefined
          ? m(
              msg`"${{ title: strandedThread.title }}" is on another machine. Switch back to its machine or remove it from the draft.`,
            )
          : m(
              msg`"${{ title: strandedThread.title }}" is on another machine. Switch back to ${{ owner }} or remove it from the draft.`,
            ),
      );
      return NOT_SENT;
    }
    if (!stillSendable()) return NOT_SENT;

    if (modeSend.switchTo !== null) {
      flow.setInteractionMode(modeSend.switchTo);
    }
    const queuesInsteadOfStarting =
      !environmentConnected ||
      composerAttachmentsStillUploading({
        environmentId: project.environmentId,
        attachments: snapshot.attachments,
        serverConfig,
        states,
      });
    // Home keeps its draft after a send, so every thread it starts needs its own ids.
    const message = flow.buildPendingTaskMessage(makeTurnCommandMetadata(), {
      currentCheckoutBranch: queuesInsteadOfStarting ? null : flow.currentCheckoutBranchName,
      textOverride: modeSend.text,
      interactionModeOverride: modeSend.interactionMode,
    });
    if (!message) return NOT_SENT;
    // Orchestrate is saved on the thread's id before the message can start its first turn.
    flow.setSubmitting(true);
    const orchestrated = await applyDraftOrchestrate(draftKey, {
      environmentId: message.environmentId,
      threadId: message.threadId,
    });
    if (!orchestrated) {
      flow.setSubmitting(false);
      return NOT_SENT;
    }
    // Persist locally before clearing the draft; server setup runs on the thread.
    const queued = await settlePromise(() => enqueueThreadOutboxMessage(message));
    flow.setSubmitting(false);
    if (AsyncResult.isFailure(queued)) {
      const error = squashAtomCommandFailure(queued);
      Dialog.alert(
        m(msg("Could not queue task")),
        errorDisplayMessage(error, m) ?? m(msg("The task could not be saved to the outbox.")),
      );
      return NOT_SENT;
    }
    rememberProject(project);
    clearDraftOrchestrate(draftKey);
    // The message owns the draft's content now; a pick still converting would resurrect it.
    abortComposerDraftOperations(draftKey);
    const sentSnapshot = getComposerDraftSnapshot(draftKey);
    // The queued message owns the attachments now, so the sweep is deferred until the write
    // confirms it.
    clearComposerDraftContent(draftKey, {
      clearModelSelection: true,
      clearWorkspaceSelection: true,
      clearInteractionMode: true,
      deferAttachmentCleanup: true,
    });
    scheduleUnusedComposerAttachmentCleanup(sentSnapshot.attachments);
    return {
      sent: true,
      thread: { environmentId: message.environmentId, threadId: message.threadId },
    };
  };

  const machineLabels = new Map(
    workspaceEnvironments.map(
      (environment) => [environment.environmentId, environment.environmentLabel] as const,
    ),
  );
  const projectActions = buildDraftProjectMenuActions(
    {
      scopes: flow.projectScopes,
      selectedProject,
      projectLabel: projectLabel ?? m(msg("New thread")),
      machineLabels,
      workspaceMode: flow.workspaceMode,
      canChooseWorkspace: flow.canChooseWorkspace && (flow.isGitRepo || flow.tracksGitRepositories),
      disabled: locked,
    },
    m,
  );
  const pickProjectAction = (actionId: string): boolean => {
    const action = parseDraftProjectAction(actionId);
    if (action === null) return false;
    if (locked) return true;
    if (action.kind === "workspace") {
      if (action.mode !== flow.workspaceMode) flow.setWorkspaceMode(action.mode);
      return true;
    }
    const project = projects.find(
      (candidate) => scopedProjectKey(candidate.environmentId, candidate.id) === action.projectKey,
    );
    if (!project) return false;
    flow.setProject(project);
    rememberProject(project);
    return true;
  };

  const selectedModel = flow.selectedModel;
  return {
    kind: "draft",
    draftKey: flow.draftKey,
    environmentId,
    threadId: null,
    title: projectLabel ?? m(msg("New thread")),
    projectId: selectedProject?.id ?? null,
    projectCwd: flow.workspaceCwd,
    serverConfig,
    connectionState,
    canOperate: hasOperateScope || !environmentConnected,
    provider: flow.selectedProviderStatus,
    model: {
      selection: selectedModel,
      setOptions: flow.setSelectedModelOptions,
      options: flow.modelOptions,
      canChange: !locked && flow.draftKey !== null,
      unavailable:
        environmentConnected &&
        isModelSelectionUnavailable(serverConfig, selectedModel, selectedProject?.id ?? null),
      select: (option) => flow.setSelectedModelKey(option.key),
      // The classic draft's model settings route is not part of the new interface's navigator.
      openOptions: null,
    },
    mode: {
      state: deriveMatterMobileInteractionMode({
        draftInteractionMode: draft.interactionMode,
        thread: undefined,
        isServerThread: false,
        provider: flow.selectedProviderStatus,
      }),
      canChange: !locked && flow.draftKey !== null,
      set: flow.setInteractionMode,
    },
    permissions: {
      current: flow.runtimeMode,
      canChange: !locked && flow.draftKey !== null,
      set: flow.setRuntimeMode,
    },
    project: {
      label: projectLabel ?? m(msg("New thread")),
      actions: projectActions,
      pick: pickProjectAction,
    },
    orchestrate,
    attachments: {
      pickMedia: attachmentActions.onPickDraftMedia,
      pickFiles: attachmentActions.onPickDraftFiles,
      addImages: attachmentActions.onNativePasteImages,
      pasteText: attachmentActions.onNativePasteText,
      remove: flow.removeAttachment,
    },
    sendBlockedReason,
    send,
  };
}
