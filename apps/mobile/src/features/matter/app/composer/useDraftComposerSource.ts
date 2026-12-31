import { useAtomValue } from "@effect/atom-react";
import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import { isScratchProject } from "@t3tools/client-runtime/state/projects";
import {
  runAtomCommand,
  settlePromise,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { PROVIDER_SEND_TURN_MAX_ATTACHMENTS } from "@t3tools/contracts/chatAttachment";
import { threadContextsOutsideEnvironment } from "@t3tools/shared/composerContextReferences";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { msg, useMessages } from "gt-react-native";
import { useEffect } from "react";

import * as Dialog from "../../../../components/ui/Dialog";
import { makeTurnCommandMetadata } from "../../../../lib/commandMetadata";
import { composerContextSendBlockReason } from "../../../../lib/composerContext";
import {
  describeUnavailableModelSelection,
  isModelSelectionUnavailable,
  resolveSelectableModelSelection,
} from "../../../../lib/modelOptions";
import { scopedProjectKey, scopedThreadKey } from "../../../../lib/scopedEntities";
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
import { clearPendingThreadCreationOutcome } from "../../../../state/pending-thread-creation";
import { enqueueThreadOutboxMessage } from "../../../../state/thread-outbox";
import { useComposerAttachmentActions } from "../../../../state/use-composer-attachment-actions";
import {
  clearComposerDraftContent,
  composerContextImportsAtom,
  getComposerDraftSnapshot,
  markDraftProjectPicked,
  newTaskComposerDraftsAtom,
  scheduleUnusedComposerAttachmentCleanup,
  useComposerDraft,
} from "../../../../state/use-composer-drafts";
import { useRemoteEnvironmentRuntime } from "../../../../state/use-remote-environment-registry";
import { useThreadOutboxMessages } from "../../../../state/use-thread-outbox";
import { useWorkspaceEnvironments } from "../../../../state/workspace";
import { useNewTaskFlow } from "../../../threads/new-task-flow-provider";
import { readNewTaskFlowState } from "../../../threads/new-task-flow-state";
import {
  deriveMatterMobileInteractionMode,
  resolveMatterMobileModeSend,
} from "../../composer/matterComposerLogic";
import {
  useApplyDraftOrchestrate,
  useDraftOrchestrate,
} from "../orchestrate/useComposerOrchestrate";
import { draftOrchestrates, setDraftOrchestrate } from "../orchestrate/draftOrchestrate";
import { useKeyboardShown } from "../ui/useSoftwareKeyboard";
import { refusedForAgentSetup } from "../../agentSetup";
import {
  holdsWords,
  MATTER_HOME_DRAFT_FLOW_KEY,
  orchestratesAlready,
  putBackRefusedChat,
  sendIds,
  waitingRefusedChat,
} from "./carriedDrafts";
import type { ComposerSendResult, ComposerSource } from "./composerSource";
import { useDraftShareImport } from "./useDraftShareImport";
import {
  buildDraftProjectMenuActions,
  chooseHomeDraftProject,
  draftFollowsMachine,
  draftProjectLabel,
  parseDraftProjectAction,
  pickedHomeProject,
} from "./draftComposerLogic";

const NOT_SENT: ComposerSendResult = { sent: false };

/**
 * The composer on Home, before any thread exists: a new-thread draft whose send creates the
 * thread. Must be called inside
 * `<NewTaskFlowProvider active flowKey={MATTER_HOME_DRAFT_FLOW_KEY}>`.
 */
export function useDraftComposerSource(input: {
  /** The machine an unchosen draft starts on. Nobody filtered by it. */
  readonly environmentId: EnvironmentId | null;
}): ComposerSource {
  const m = useMessages();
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
  const orchestrate = useDraftOrchestrate(flow.draftKey, {
    environmentId,
    available: environmentConnected && hasOperateScope,
  });
  const applyDraftOrchestrate = useApplyDraftOrchestrate();

  const isScratch = (project: EnvironmentProject) =>
    isScratchProject(project, serverConfigs.get(project.environmentId)?.scratchWorkspaceRoot);
  const preferences = useAtomValue(mobilePreferencesAtom);
  // The remembered project decides the first pick, so wait for the saved preferences.
  const preferencesSettled =
    AsyncResult.isSuccess(preferences) || AsyncResult.isFailure(preferences);
  const connectedEnvironmentIds = new Set(
    workspaceEnvironments
      .filter((environment) => environment.connectionState === "connected")
      .map((environment) => environment.environmentId),
  );
  const savedPreferences = AsyncResult.isSuccess(preferences) ? preferences.value : undefined;
  const defaultProject = !preferencesSettled
    ? null
    : chooseHomeDraftProject({
        projects,
        scopes: flow.projectScopes,
        environmentId: input.environmentId,
        connectedEnvironmentIds,
        preferences: savedPreferences,
        isScratch,
      });

  // Until a project is applied the flow has no draft to type into.
  const { setProject, submitting } = flow;
  const hasDraft = flow.draftKey !== null;
  const nextProject =
    defaultProject !== null &&
    !submitting &&
    (!hasDraft ||
      draftFollowsMachine({
        draft,
        target: defaultProject,
        targetPicked: pickedHomeProject(projects, savedPreferences) !== null,
        connectedEnvironmentIds,
      }))
      ? defaultProject
      : null;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- stamps the flow's draft with its first project once projects load, and moves an untouched one to the project picked before or to a machine that comes online
  useEffect(() => {
    if (nextProject !== null) setProject(nextProject);
  }, [nextProject, setProject]);

  // Words from a chat its machine refused, now or before the app was closed, come back here.
  const drafts = useAtomValue(newTaskComposerDraftsAtom);
  const queued = useThreadOutboxMessages();
  const keyboardShown = useKeyboardShown();
  const refusedChat = waitingRefusedChat({
    drafts,
    queuedMessageIds: new Set(
      Object.values(queued).flatMap((messages) => messages.map((message) => message.messageId)),
    ),
    environmentIds: new Set(projects.map((project) => project.environmentId)),
    busy: !hasDraft || submitting || keyboardShown || holdsWords(draft),
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the outbox hands a refused chat's words back at any time, and the saved ones load from disk after launch
  useEffect(() => {
    if (refusedChat !== null) putBackRefusedChat(refusedChat);
  }, [refusedChat]);

  const rememberProject = (project: EnvironmentProject, picked: boolean) => {
    if (isScratch(project)) return;
    const current = appAtomRegistry.get(mobilePreferencesAtom);
    if (!AsyncResult.isSuccess(current)) return;
    const last = current.value.lastThreadProject;
    const same = last?.environmentId === project.environmentId && last.projectId === project.id;
    // A send from the picked project keeps it picked.
    if (same && (!picked || last.picked)) return;
    void runAtomCommand(appAtomRegistry, saveMobilePreferences, {
      lastThreadProject: {
        environmentId: project.environmentId,
        projectId: project.id,
        ...(picked ? { picked: true as const } : {}),
      },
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
  const isImportingShare = useDraftShareImport({
    flowKey: MATTER_HOME_DRAFT_FLOW_KEY,
    draftKey: flow.draftKey,
    project: selectedProject,
    serverConfig,
    submitting,
  });
  const locked = flow.submitting || isImportingContext || isImportingShare;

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
        ? m(msg("Starting the chat…"))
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
      (modeSend.text.trim().length === 0 && snapshot.attachments.length === 0) ||
      flow.submitting ||
      (workspaceSelection.mode === "worktree" && flow.isGitRepo && !workspaceSelection.branch)
    ) {
      return NOT_SENT;
    }
    if (
      environmentConnected &&
      refusedForAgentSetup({
        config: serverConfig,
        selection: modelSelection,
        projectId: project.id,
        environmentId: project.environmentId,
        resolve: m,
      })
    ) {
      return NOT_SENT;
    }
    if (!modelSelection) return NOT_SENT;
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
        m(msg("Attached chat unavailable")),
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
    // Words a machine refused keep the ids they had, so a chat it made after all is not made twice.
    const built = flow.buildPendingTaskMessage(sendIds(snapshot, makeTurnCommandMetadata()), {
      currentCheckoutBranch: queuesInsteadOfStarting ? null : flow.currentCheckoutBranchName,
      textOverride: modeSend.text,
      interactionModeOverride: modeSend.interactionMode,
    });
    if (!built) return NOT_SENT;
    const orchestrates = draftOrchestrates(draftKey);
    const message = orchestrates ? { ...built, orchestrate: true as const } : built;
    // Orchestrate is saved on the thread's id before the message can start its first turn.
    flow.setSubmitting(true);
    const thread = { environmentId: message.environmentId, threadId: message.threadId };
    const orchestrated = await applyDraftOrchestrate(
      thread,
      orchestrates,
      orchestratesAlready(snapshot, thread),
    );
    if (!orchestrated) {
      flow.setSubmitting(false);
      return NOT_SENT;
    }
    clearPendingThreadCreationOutcome(scopedThreadKey(message.environmentId, message.threadId));
    // Persist locally before clearing the draft; server setup runs on the thread.
    const saved = await settlePromise(() => enqueueThreadOutboxMessage(message));
    flow.setSubmitting(false);
    if (AsyncResult.isFailure(saved)) {
      const error = squashAtomCommandFailure(saved);
      Dialog.alert(
        m(msg("Could not queue task")),
        errorDisplayMessage(error, m) ?? m(msg("The task could not be saved to the outbox.")),
      );
      return NOT_SENT;
    }
    rememberProject(project, false);
    // The next chat starts without Orchestrate, as the mode resets.
    setDraftOrchestrate(draftKey, false);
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
    return { sent: true, thread };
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
      projectLabel: projectLabel ?? m(msg("New chat")),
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
    const { draftKey } = readNewTaskFlowState(MATTER_HOME_DRAFT_FLOW_KEY);
    if (draftKey !== null) markDraftProjectPicked(draftKey);
    rememberProject(project, true);
    return true;
  };

  const selectedModel = flow.selectedModel;
  return {
    kind: "draft",
    draftKey: flow.draftKey,
    environmentId,
    threadId: null,
    title: projectLabel ?? m(msg("New chat")),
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
      label: projectLabel ?? m(msg("New chat")),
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
