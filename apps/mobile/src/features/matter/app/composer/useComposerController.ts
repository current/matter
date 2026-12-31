import { useAtomValue } from "@effect/atom-react";
import { offersLinkedEnvironments } from "@t3tools/client-runtime/link-request";
import { isSkillReloadCommand } from "@t3tools/client-runtime/providerSkills";
import { pastedSecretReferenceFiles } from "@t3tools/client-runtime/secret-request";
import { clampFileAttachmentUploadBytes } from "@t3tools/client-runtime/state/attachments";
import {
  composerRunsDraftLocally,
  FORK_UNAVAILABLE,
  type ActiveTurnComposerAction,
} from "@t3tools/client-runtime/state/composer-dispatch";
import { resolveInteractionModeSend } from "@t3tools/client-runtime/matter/interaction-mode";
import { parseMatterOrchestrateCommand } from "@t3tools/client-runtime/matter/orchestrator-asks";
import { settlePromise, squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { pastedTextDisposition, replaceTextSelection } from "@t3tools/client-runtime/text-paste";
import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import {
  PROVIDER_SEND_TURN_MAX_ATTACHMENTS,
  PROVIDER_SEND_TURN_MAX_INPUT_CHARS,
} from "@t3tools/contracts/chatAttachment";
import { isMatterBotFamilyThread } from "@t3tools/contracts/orchestrationV2";
import { isForkComposerCommand } from "@t3tools/shared/composerTrigger";
import {
  collectProviderUsageLimits,
  hasProviderUsageLimits,
  isUsageLimitsCommand,
} from "@t3tools/shared/usageLimits";
import { formatTokens } from "@t3tools/shared/usageFormat";
import { CommonActions, useNavigation } from "@react-navigation/native";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { msg, useGT, useMessages } from "gt-react-native";
import { useRef, useState, type RefObject } from "react";
import { Keyboard, Linking } from "react-native";

import type { ComposerEditorHandle } from "../../../../components/ComposerEditor";
import * as Dialog from "../../../../components/ui/Dialog";
import type { FilePreviewSource } from "../../../../components/ui/FilePreviewModal";
import type { VideoPreviewSource } from "../../../../components/ui/VideoPreviewModal";
import { composerAttachmentUploadKey } from "../../../../lib/composerAttachmentUploadQueue";
import type { ComposerDocumentAttachment } from "../../../../lib/composerContext";
import { composerImageGallery } from "../../../../lib/composerImageGallery";
import {
  composerStripAttachments,
  type DraftComposerFileAttachment,
} from "../../../../lib/composerImages";
import { filePreviewGallery } from "../../../../lib/filePreviewGallery";
import { buildModelOptions, findSelectedModel } from "../../../../lib/modelOptions";
import { appAtomRegistry } from "../../../../state/atom-registry";
import { keptQueuedEditAttachments } from "../../../../state/queued-run-edit";
import {
  composerAttachmentUploadBlockReason,
  composerAttachmentsStillUploading,
  composerAttachmentUploadsAtom,
} from "../../../../state/composer-attachment-uploads";
import { readThreadShell, useProject, useVisibleThreadShells } from "../../../../state/entities";
import { useMentionableEnvironments } from "../../../../state/environments";
import { useLinkedEnvironments } from "../../../../state/peerLinks";
import { saveMobilePreferences } from "../../../../state/preferences";
import { serverEnvironment } from "../../../../state/server";
import { useAtomCommand } from "../../../../state/use-atom-command";
import {
  captureComposerDraftInsertion,
  composerContextImportsAtom,
  countComposerDraftAttachmentsAfterSelection,
  getComposerDraftSnapshot,
  insertComposerDraftText,
  setComposerDraftText,
  useComposerDraft,
  useComposerDraftResetGeneration,
  type ComposerDraftInsertion,
} from "../../../../state/use-composer-drafts";
import { armAgentAwarenessLiveActivityForLocalWork } from "../../../agent-awareness/remoteRegistration";
import { fileRoutePathSegments } from "../../../files/filePath";
import { resolveComposerSendPresentation } from "../../../threads/composerSendPresentation";
import { runtimeModeChoicesForSupportedModes } from "../../../threads/thread-settings-options";
import { useComposerCommandMenu } from "../../../threads/use-composer-command-menu";
import { useSecurePastedKeys } from "../../../threads/useSecurePastedKeys";
import { useSubmitAfterNativeImages } from "../../../threads/useSubmitAfterNativeImages";
import { watchMatterShownPage } from "../chat/useMatterForkFromRun";
import { startVoiceMode, useVoiceModeInChat, voiceModeSupported } from "../voice/voiceModeStore";
import { useAnyVoiceModeReady, useVoiceModeReadyForMachine } from "../voice/voiceReadiness";
import {
  composerVoiceTarget,
  resolveExpectedBotIdForThread,
  showsVoiceBesideStop,
} from "../voice/voiceModeScope";
import { rawAudioChoiceAtom, useGlobalVoiceInput } from "../../../voice-input/VoiceInputProvider";
import { attachVoiceRecording } from "../../../voice-input/rawAudio";
import { useVoiceInputController } from "../../../voice-input/useVoiceInputController";
import { hasEnvironmentVoiceCapture } from "../../../voice-input/voiceDestination";
import { resolveVoiceComposerPresentation } from "../../../voice-input/voiceInputPresentation";
import { useMachineBot } from "../api/matterBots";
import { useBotChat } from "../chat/bot/BotChatContext";
import { usePublishBotModelMenu } from "../chat/bot/botModelMenuStore";
import { openChatAction } from "../navigation/chatPlacement";
import { matterNavigationRef } from "../navigation/matterLinking";
import { useMatterRootNavigation } from "../navigation/matterRoutes";
import { chatOpensInPageNow } from "../navigation/regularShell";
import { tapHaptic } from "../ui/haptics";
import { COMPOSER_SUPPORTS_CAMERA, SYSTEM_CAMERA_SOURCE } from "./composerCamera";
import {
  PLUS_ACTION,
  buildModeMenuActions,
  buildModelMenuActions,
  buildPlusMenuActions,
  canSendDuringDictation,
  canShowComposerMic,
  composerEffort,
  composerModelLabel,
  composerSecretOptions,
  modeForAction,
  modelForAction,
  permissionsForAction,
  resolveCircleKind,
  withoutContextTokens,
  type PlusMenuModel,
  type PlusMenuPermissions,
} from "./composerLogic";
import { prewarmThreadSession } from "../../sessionPrewarm/prewarmThreadSession";
import type { ComposerSource, ComposerThreadRef } from "./composerSource";
import type { ComposerOrchestrate } from "../orchestrate/useComposerOrchestrate";
import type { ComposerThreadState } from "./useThreadComposerSource";

const NO_MACHINES: never[] = [];
// How long the circle keeps the arrow after a send when no run is reported.
const RUN_REPORT_WAIT_MS = 4000;

const FOLLOW_UP_ACTION_LABEL = {
  queue: msg({ context: "verb, send after the current turn" })`Queue`,
  steer: msg("Steer now"),
  restart: msg("Restart turn"),
} as const;

const FOLLOW_UP_ACTION_SUBTITLE = {
  queue: msg("Run after the current turn"),
  steer: msg("Interrupt what the agent is doing"),
  restart: msg("Start the turn over with this message"),
} as const;

/**
 * Everything the composer card does, for an existing thread or a new-thread draft: the draft,
 * the editor's paste and send, dictation, `/` `@` `$` suggestions, the + menu and row 2's chips
 * and circle. The source decides where state lives and where a send goes.
 */
export function useComposerController(input: {
  readonly source: ComposerSource;
  readonly thread: ComposerThreadState | null;
  readonly hidden: boolean;
  readonly editorRef: RefObject<ComposerEditorHandle | null>;
  readonly onSent: (thread: ComposerThreadRef) => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const navigation = useNavigation();
  const rootNavigation = useMatterRootNavigation();
  const { source, thread } = input;
  const draftKey = source.draftKey;
  const environmentId = source.environmentId;
  const readResetGeneration = useComposerDraftResetGeneration(draftKey);
  const draft = useComposerDraft(draftKey);
  const queuedEdit = thread?.queuedEdit ?? null;
  const queuedEditAttachments =
    queuedEdit === null ? [] : keptQueuedEditAttachments(queuedEdit.edit, draft.context);
  const choosesAbove = thread?.choosesAbove ?? false;
  const hasContent =
    !choosesAbove &&
    (draft.text.trim().length > 0 ||
      draft.attachments.length > 0 ||
      queuedEditAttachments.length > 0);
  const connected = source.connectionState === "connected";

  const pendingPastedTextRef = useRef(0);
  const pendingNativeImagePasteRef = useRef(0);
  const inFlightRef = useRef(false);
  const runWaitRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [pendingImageCount, setPendingImageCount] = useState(0);
  const [pendingPastedTextCount, setPendingPastedTextCount] = useState(0);
  const [resumingQueue, setResumingQueue] = useState(false);
  // From a send until the thread reports its run (or, on Home, until the new chat takes its place),
  // the circle keeps the send's spinner: the draft has cleared before stop is offered, and Voice
  // Mode would flash between the two.
  const [awaitingRun, setAwaitingRun] = useState(false);
  // From the tap until the send settles, whatever the field shows meanwhile.
  const [dispatching, setDispatching] = useState(false);
  // With the machine away a message is kept on this device, so its send waits for nothing. One
  // that answers an approval still needs the machine first.
  const keptHere = thread !== null && !connected && !thread.redirectsApproval;
  if (awaitingRun && ((thread?.canStop ?? false) || keptHere)) setAwaitingRun(false);
  const [previewFile, setPreviewFile] = useState<FilePreviewSource | null>(null);
  const [previewVideo, setPreviewVideo] = useState<VideoPreviewSource | null>(null);

  const uploadStates = useAtomValue(composerAttachmentUploadsAtom);
  const contextImports = useAtomValue(composerContextImportsAtom);
  const stripAttachments =
    environmentId === null
      ? []
      : composerStripAttachments(
          draft.attachments,
          (attachment) => uploadStates[composerAttachmentUploadKey(environmentId, attachment.id)],
        );
  const attachmentsUploading =
    connected &&
    environmentId !== null &&
    composerAttachmentsStillUploading({
      environmentId,
      attachments: draft.attachments,
      serverConfig: source.serverConfig,
      states: uploadStates,
    });
  const attachmentBlockReason =
    environmentId === null
      ? null
      : composerAttachmentUploadBlockReason(
          {
            environmentId,
            attachments: draft.attachments,
            connected,
            serverConfig: source.serverConfig,
            states: uploadStates,
          },
          messages,
        );

  const provider = source.provider;
  const modelSelection = source.model.selection;
  const usageLimitsOffered =
    thread !== null &&
    queuedEdit === null &&
    provider !== null &&
    hasProviderUsageLimits(
      provider.driver,
      source.serverConfig?.providers ?? [],
      source.serverConfig?.usageLimitSources ?? [],
    );
  const openUsageLimits = () => {
    if (thread === null || modelSelection === null) return false;
    const report = collectProviderUsageLimits(
      modelSelection.instanceId,
      source.serverConfig?.providers ?? [],
      source.serverConfig?.usageLimitSources ?? [],
      Date.now(),
      modelSelection.model,
    );
    thread.usageLimits.show(report);
    if (!report) {
      Dialog.alert(
        gt`Usage limits unavailable`,
        gt`This provider does not currently report limits.`,
      );
    }
    return report !== null;
  };

  const modeState = source.mode.state;
  const modeSwitchCommand =
    queuedEdit === null &&
    thread?.redirectsApproval !== true &&
    resolveInteractionModeSend({
      prompt: draft.text,
      nativeGoals: modeState.nativeGoals,
      planSupported: modeState.planSupported,
      attachmentCount: draft.attachments.length,
    })?.kind === "switch";
  const handlesFork =
    thread !== null &&
    thread.canOperate &&
    queuedEdit === null &&
    !thread.redirectsApproval &&
    thread.canForkCommand;
  const draftRunsLocally =
    modeSwitchCommand ||
    (thread !== null &&
      composerRunsDraftLocally({
        text: draft.text,
        holdsOnlyText: draft.attachments.length === 0,
        sideChat: !thread.redirectsApproval,
        usageLimits: usageLimitsOffered,
        codexFeedback: provider?.driver === "codex",
        fork: handlesFork,
        freshSession: thread.freshSession !== null && draft.context === undefined,
      }));
  const sendPresentation = resolveComposerSendPresentation(
    {
      editingQueuedMessage: queuedEdit !== null,
      running: (thread?.busy ?? false) && !draftRunsLocally,
      canSteer: thread?.canSteer ?? false,
      followUpBehavior: thread?.followUpBehavior ?? "queue",
      deliveryDeferred:
        !draftRunsLocally && (!connected || (thread?.queueCount ?? 0) > 0 || attachmentsUploading),
    },
    messages,
  );

  const project = useProject(
    environmentId !== null && source.projectId !== null
      ? scopeProjectRef(environmentId, source.projectId)
      : null,
  );
  const mentionableEnvironments = useMentionableEnvironments();
  const linkedEnvironments = useLinkedEnvironments(environmentId);
  const threadShells = useVisibleThreadShells();
  const onChangeDraftMessage = (text: string) => {
    if (draftKey !== null) setComposerDraftText(draftKey, text);
    if (
      source.kind === "thread" &&
      source.canOperate &&
      environmentId !== null &&
      source.threadId !== null
    ) {
      prewarmThreadSession(environmentId, {
        threadId: source.threadId,
        ...(modelSelection === null ? {} : { modelSelection }),
      });
    }
  };
  const mayStorePastedSecret = useAtomValue(
    serverEnvironment.storePastedSecret.permissionAtom(environmentId),
  );
  const secretOptions = composerSecretOptions(source, mayStorePastedSecret);
  const canAddSecret = secretOptions.canStore;
  const offerToSecurePastedKeys = useSecurePastedKeys(secretOptions);
  const [addingSecret, setAddingSecret] = useState<{
    readonly target: ComposerDraftInsertion;
    readonly takenNames: readonly string[];
  } | null>(null);
  // A caret, never a selection: edits made while the sheet is open must not be replaced.
  const openAddSecret = (target: ComposerDraftInsertion) => {
    Keyboard.dismiss();
    setAddingSecret({
      target: { ...target, end: target.start },
      takenNames: pastedSecretReferenceFiles(target.text).map((ref) => ref.name),
    });
  };
  const insertSecretReference = (reference: string) => {
    const target = addingSecret?.target;
    if (!target || draftKey === null) return;
    const before = target.text[target.start - 1];
    const prefix = before !== undefined && !/\s/u.test(before) ? " " : "";
    insertComposerDraftText(draftKey, `${prefix}${reference} `, target);
  };
  const onEditorChangeText = (text: string) => {
    const previous = draftKey === null ? "" : getComposerDraftSnapshot(draftKey).text;
    onChangeDraftMessage(text);
    if (draftKey !== null) offerToSecurePastedKeys(previous, text);
  };
  // Mentions name any model for the agent, not only the ones this thread can switch to.
  const modelOptions = buildModelOptions(
    source.serverConfig,
    modelSelection,
    undefined,
    source.projectId,
  );
  const composerMenu = useComposerCommandMenu({
    draftMessage: draft.text,
    ownerKey: draftKey,
    environmentId,
    threadShells,
    environments: offersLinkedEnvironments(source.serverConfig)
      ? mentionableEnvironments
      : NO_MACHINES,
    linkedEnvironments,
    currentThreadId: source.threadId,
    projectCwd: source.projectCwd,
    pullRequestProjectId: source.serverConfig ? (project?.id ?? null) : null,
    pullRequestRepository: project?.repositoryIdentity?.displayName ?? null,
    ...(thread ? { threadPullRequests: thread.shell.pullRequests } : {}),
    selectedProviderStatus: provider,
    hasThread: thread !== null,
    hasCompactableConversation: thread?.hasCompactableConversation ?? false,
    onChangeDraftMessage,
    offersUsageLimits: usageLimitsOffered,
    ...(usageLimitsOffered && draft.attachments.length === 0
      ? { onUsageLimits: openUsageLimits }
      : {}),
    onOpenModelPicker: () => source.model.openOptions?.(),
    modelOptions,
    modelProviders: source.serverConfig?.providers,
    ...(thread?.freshSession ? { onFreshSession: thread.freshSession } : {}),
    onForkLatest: thread?.onForkLatest,
    offersSideChat: thread?.offersSideChat === true,
    offersInteractionModes: queuedEdit === null,
    nativeGoalProvider: modeState.nativeGoals,
    planModeSupported: modeState.planSupported,
    onSelectInteractionMode: source.mode.set,
    ...(canAddSecret ? { onAddSecret: openAddSecret } : {}),
  });

  const rawAudioEnabled = useAtomValue(rawAudioChoiceAtom);
  const showingAudioHint = useRef(false);
  const savePreferences = useAtomCommand(saveMobilePreferences);
  const maxAudioBytes =
    source.serverConfig?.environment.capabilities.fileAttachments?.maxUploadBytes;
  const acceptsAudio =
    hasEnvironmentVoiceCapture &&
    maxAudioBytes !== undefined &&
    modelSelection !== null &&
    findSelectedModel(provider ?? undefined, modelSelection.model)?.supportsAudioInput === true;
  const composerLocked =
    draftKey === null || queuedEdit?.saving === true || contextImports[draftKey] === true;
  const openVoiceSettings = () => {
    rootNavigation.navigate("Main", {
      screen: "SettingsTab",
      params: { screen: "Voice", initial: false },
    });
  };
  const openDictationDraft = () => {
    if (!matterNavigationRef.isReady()) return;
    if (source.kind === "thread" && environmentId !== null && source.threadId !== null) {
      matterNavigationRef.dispatch(
        openChatAction(
          { environmentId: String(environmentId), threadId: String(source.threadId) },
          chatOpensInPageNow(),
        ),
      );
      return;
    }
    if (source.kind === "draft") {
      matterNavigationRef.dispatch(
        CommonActions.navigate({
          name: "Main",
          params: { screen: "HomeTab", params: { selected: undefined } },
          pop: true,
        }),
      );
    }
  };
  const voiceGlobal = useGlobalVoiceInput();
  const voiceInput = useVoiceInputController({
    disabled: !source.canOperate || composerLocked || choosesAbove,
    ownerKey: draftKey,
    recordingHandler:
      acceptsAudio && rawAudioEnabled && draftKey !== null
        ? (uri, { signal, durationMillis }) =>
            attachVoiceRecording({
              driver: provider?.driver,
              selectableModels: modelOptions
                .filter((option) => !option.isHidden)
                .map((option) => ({
                  driver: option.providerDriver,
                  supportsAudioInput: option.supportsAudioInput,
                })),
              capabilities: source.serverConfig?.environment.capabilities,
              durationMillis,
              draftKey,
              uri,
              signal,
              maxBytes: maxAudioBytes,
              readExistingCount: () => queuedEditAttachments.length,
            })
        : null,
    label: source.title,
    readDraftMessage: () => (draftKey === null ? null : getComposerDraftSnapshot(draftKey).text),
    selection: composerMenu.selection,
    hidden: input.hidden,
    open: openDictationDraft,
    onChangeDraftMessage,
    onChangeSelection: composerMenu.onSelectionChange,
  });
  const startVoiceInput = (): boolean => {
    if (voiceInput.state.phase === "error" && voiceInput.state.errorAction === "settings") {
      voiceInput.cancel();
      void Linking.openSettings();
      return false;
    }
    if (showingAudioHint.current) return false;
    if (!acceptsAudio || rawAudioEnabled !== undefined) {
      voiceInput.start();
      return true;
    }
    showingAudioHint.current = true;
    const dismiss = () => {
      showingAudioHint.current = false;
    };
    void savePreferences({ rawAudioEnabled: false });
    Dialog.alert(
      gt`Raw audio`,
      gt`This model accepts audio. You can turn on raw audio in Voice settings.`,
      [
        { text: gt`Cancel`, style: "cancel", onPress: dismiss },
        {
          text: gt`Voice settings`,
          onPress: () => {
            dismiss();
            openVoiceSettings();
          },
        },
        {
          text: gt`Start dictation`,
          onPress: () => {
            dismiss();
            voiceInput.start();
          },
        },
      ],
      { onDismiss: dismiss },
    );
    return false;
  };
  const voicePresentation = resolveVoiceComposerPresentation(
    voiceInput.state,
    messages,
    voiceInput.rawAudio,
  );
  const dictating = voiceInput.state.phase !== "idle" && voiceInput.state.phase !== "error";

  const settingsLocked = composerLocked || voiceInput.blocksSubmission;
  const locked = settingsLocked || choosesAbove;
  const sendBlockedReason =
    (queuedEdit?.saving === true ? gt`Saving…` : null) ??
    source.sendBlockedReason ??
    (pendingPastedTextCount > 0 ? gt`Attaching pasted text` : null) ??
    attachmentBlockReason;
  const canSendAfterDictation =
    source.canOperate &&
    !composerLocked &&
    !choosesAbove &&
    sendBlockedReason === null &&
    !source.model.unavailable;
  const canSend = canSendAfterDictation && hasContent && !voiceInput.blocksSubmission;

  const refreshProviders = useAtomCommand(serverEnvironment.refreshProviders, {
    reportFailure: false,
  });

  // A bot's chat is a conversation: its model and effort live in the bot's menu, and the +
  // menu keeps to attachments. A Plan or Goal mode still shows, so the reader can leave it.
  const botPresentation = useBotChat();
  const machineBot = useMachineBot(environmentId ?? "", botPresentation?.id ?? "");
  const botChat =
    thread !== null && (botPresentation !== null || isMatterBotFamilyThread(thread.shell));
  // A bot's chat is the bot's to run; Orchestrate is for agent chats.
  const orchestrate = botChat ? null : source.orchestrate;

  const handleSend = async (followUp?: ActiveTurnComposerAction) => {
    if (locked || sendBlockedReason !== null || draftKey === null) return;
    // Sending now would leave a still-converting pasted image out of the turn, so wait for it.
    if (nativeImageSubmit.deferSend(followUp)) return;
    if (pendingPastedTextRef.current > 0) return;
    if (usageLimitsOffered && isUsageLimitsCommand(draft.text) && draft.attachments.length === 0) {
      if (openUsageLimits()) onChangeDraftMessage("");
      return;
    }
    if (inFlightRef.current) return;
    inFlightRef.current = true;
    const stillOnSourcePage = watchMatterShownPage();
    // Asked before the press's own updates, so the read isn't queued behind their mount.
    const flushed = input.editorRef.current?.flushPendingInput();
    // On the tap, with the press: waiting for the server would make it lag the release.
    tapHaptic();
    // An earlier send's release would drop this send's arrow before its run is reported.
    clearTimeout(runWaitRef.current);
    setAwaitingRun(true);
    setDispatching(true);
    await flushed;
    const draftAtSend = getComposerDraftSnapshot(draftKey);
    if (
      handlesFork &&
      draftAtSend.attachments.length === 0 &&
      draftAtSend.context === undefined &&
      isForkComposerCommand(draftAtSend.text)
    ) {
      inFlightRef.current = false;
      setDispatching(false);
      setAwaitingRun(false);
      if (!stillOnSourcePage()) return;
      if (!thread?.onForkLatest) {
        Dialog.alert(messages(FORK_UNAVAILABLE));
        return;
      }
      await thread.onForkLatest(() => {
        const current = getComposerDraftSnapshot(draftKey);
        if (
          pendingPastedTextRef.current > 0 ||
          pendingNativeImagePasteRef.current > 0 ||
          appAtomRegistry.get(composerContextImportsAtom)[draftKey] ||
          current.text !== draftAtSend.text ||
          current.attachments.length > 0 ||
          current.context !== undefined
        ) {
          return false;
        }
        onChangeDraftMessage("");
        return true;
      });
      return;
    }
    const orchestrated = await applyOrchestrateCommand(
      queuedEdit === null ? orchestrate : null,
      draftKey,
    );
    const atSend = getComposerDraftSnapshot(draftKey);
    const stillSendable = () => {
      const current = getComposerDraftSnapshot(draftKey);
      return (
        pendingPastedTextRef.current === 0 &&
        pendingNativeImagePasteRef.current === 0 &&
        current.text === atSend.text &&
        current.attachments.length === atSend.attachments.length &&
        current.attachments.every(
          (attachment, index) => attachment.id === atSend.attachments[index]?.id,
        )
      );
    };
    // A standalone `/orchestrate`, or one that couldn't change the mode, sends nothing.
    const sent =
      orchestrated === "stop"
        ? null
        : await settlePromise(() =>
            source.send({ ...(followUp ? { followUp } : {}), stillSendable }),
          );
    inFlightRef.current = false;
    setDispatching(false);
    if (sent === null || AsyncResult.isFailure(sent) || !sent.value.sent) {
      setAwaitingRun(false);
      if (sent !== null && AsyncResult.isFailure(sent)) {
        console.error("[composer] send failed", squashAtomCommandFailure(sent));
      }
      return;
    }
    // A message that starts no run (a command, a queued follow-up) releases the arrow.
    runWaitRef.current = setTimeout(() => setAwaitingRun(false), RUN_REPORT_WAIT_MS);
    const target = sent.value.thread;
    if (isSkillReloadCommand(atSend.text) && source.projectCwd && modelSelection !== null) {
      void refreshProviders({
        environmentId: target.environmentId,
        input: { instanceId: modelSelection.instanceId, cwd: source.projectCwd, fresh: true },
      });
    }
    input.onSent(target);
    // Armed after the send so preference reads and Activity startup don't delay the tap's feedback.
    armAgentAwarenessLiveActivityForLocalWork({
      environmentId: target.environmentId,
      threadTitle: source.title,
      projectTitle: thread?.environmentLabel ?? "T3 Code",
    });
  };

  // Images show once, as tiles in the card's strip, so their inline tokens leave the text. The
  // draft keeps an image without its token; documents keep theirs.
  const addingImages = <T>(work: Promise<T>) => {
    const key = draftKey;
    return work.finally(() => {
      if (key === null) return;
      const current = getComposerDraftSnapshot(key);
      const imageIds = new Set(
        current.attachments.flatMap((attachment) =>
          attachment.type === "image" ? [attachment.id] : [],
        ),
      );
      const contextIds = new Set(
        (current.context?.records ?? []).flatMap((record) =>
          "attachmentId" in record && imageIds.has(record.attachmentId) ? [record.contextId] : [],
        ),
      );
      const text = withoutContextTokens(current.text, contextIds);
      if (text !== current.text) setComposerDraftText(key, text);
    });
  };
  const addImages = (uris: ReadonlyArray<string>) =>
    addingImages(source.attachments.addImages(uris));

  const nativeImageSubmit = useSubmitAfterNativeImages({
    draftKey: draftKey ?? "",
    readResetGeneration,
    blocked: locked || sendBlockedReason !== null,
    onPasteImages: addImages,
    onSubmit: (followUp) => {
      if (canSend) void handleSend(followUp);
    },
  });

  const handleDictationSend = (followUp?: ActiveTurnComposerAction) => {
    if (!canSendAfterDictation || draftKey === null || nativeImageSubmit.isPending()) return;
    voiceInput.queueSend(nativeImageSubmit.afterDictation(followUp));
  };

  const pasteImages = (uris: ReadonlyArray<string>) => {
    if (locked) return;
    pendingNativeImagePasteRef.current += 1;
    setPendingImageCount((count) => count + uris.length);
    void nativeImageSubmit.pasteImages(uris).finally(() => {
      pendingNativeImagePasteRef.current -= 1;
      setPendingImageCount((count) => count - uris.length);
    });
  };

  const pasteText = (paste: Parameters<typeof source.attachments.pasteText>[0]) => {
    if (locked || draftKey === null) return;
    const insertPaste = () => {
      const insertion = replaceTextSelection({
        value: paste.value,
        selection: paste.selection,
        text: paste.text,
      });
      onChangeDraftMessage(insertion.value);
      composerMenu.onSelectionChange({ start: insertion.cursor, end: insertion.cursor });
      offerToSecurePastedKeys(paste.value, insertion.value);
    };
    const advertisedMax =
      source.serverConfig?.environment.capabilities.fileAttachments?.maxUploadBytes;
    const maxBytes =
      advertisedMax === undefined ? null : clampFileAttachmentUploadBytes(advertisedMax);
    const wouldExceedInputLimit =
      paste.value.length -
        Math.max(0, paste.selection.end - paste.selection.start) +
        paste.text.length >
      PROVIDER_SEND_TURN_MAX_INPUT_CHARS;
    const canAttach =
      maxBytes !== null &&
      countComposerDraftAttachmentsAfterSelection(draftKey, {
        text: paste.value,
        ...paste.selection,
      }) < PROVIDER_SEND_TURN_MAX_ATTACHMENTS &&
      new TextEncoder().encode(paste.text).byteLength <= maxBytes;
    if (
      pastedTextDisposition({ text: paste.text, wouldExceedInputLimit, canAttach: true }) !==
      "attachment"
    ) {
      insertPaste();
      return;
    }
    if (canAttach) {
      pendingPastedTextRef.current += 1;
      setPendingPastedTextCount(pendingPastedTextRef.current);
      const finish = () => {
        pendingPastedTextRef.current = Math.max(0, pendingPastedTextRef.current - 1);
        setPendingPastedTextCount(pendingPastedTextRef.current);
      };
      void source.attachments.pasteText(paste).then(finish, finish);
    } else if (!wouldExceedInputLimit) {
      insertPaste();
    } else {
      Dialog.alert(
        gt`Pasted text is too large for this message`,
        gt`Remove some text or an attachment, then paste again.`,
      );
    }
  };

  const resume = thread?.resume ?? null;
  const showStop = !hasContent && (thread?.canStop ?? false) && queuedEdit === null;
  const showResume = !hasContent && !showStop && queuedEdit === null && resume !== null;
  // A chat's Voice Mode is that chat's (its machine and thread); only Home's draft opens it alone.
  const voiceTarget = composerVoiceTarget({
    inThread: source.kind === "thread" || thread !== null,
    environmentId: environmentId === null ? null : String(environmentId),
    threadId: source.threadId === null ? null : String(source.threadId),
  });
  const voiceHere = useVoiceModeInChat(
    environmentId === null ? null : String(environmentId),
    source.threadId === null ? null : String(source.threadId),
  );
  const machineVoiceReady = useVoiceModeReadyForMachine(
    voiceTarget.kind === "chat" ? voiceTarget.environmentId : null,
  );
  const anyVoiceReady = useAnyVoiceModeReady();
  const voiceModeReady = voiceTarget.kind === "chat" ? machineVoiceReady : anyVoiceReady;
  // While Voice Mode runs in this chat, its End replaces the circle's voice button.
  const voiceModeAvailable =
    voiceModeReady &&
    queuedEdit === null &&
    !choosesAbove &&
    !(thread?.operateDenied ?? false) &&
    !voiceHere &&
    voiceTarget.kind !== "none";
  const holdingSend = awaitingRun && !showStop;
  const dictationOwnsSend = voiceInput.sendPending;
  // From the tap, and once the draft has left until the run is reported: the send is in flight.
  const sending = (dispatching && !keptHere) || dictationOwnsSend || (holdingSend && !hasContent);
  const circleKind =
    holdingSend || dictationOwnsSend
      ? "send"
      : resolveCircleKind({ showStop, showResume, hasContent, voiceModeAvailable });
  const editable = source.canOperate && !locked;

  const openVoiceMode = () => {
    if (voiceTarget.kind === "none") return;
    Keyboard.dismiss();
    if (voiceTarget.kind === "screen") {
      navigation.navigate(...(["MatterVoiceMode"] as never));
      return;
    }
    if (environmentId === null || source.threadId === null) return;
    const shell = thread?.shell ?? readThreadShell({ environmentId, threadId: source.threadId });
    const expectedBotId = resolveExpectedBotIdForThread({
      threadId: voiceTarget.threadId,
      lineageRootThreadId: shell?.lineage?.rootThreadId ?? null,
      explicitExpectedBotId: botPresentation?.id ?? null,
    });
    // In a chat, Voice Mode runs in the chat's composer, beside whatever the turn is doing.
    if (voiceModeSupported) {
      startVoiceMode({
        environmentId,
        threadId: voiceTarget.threadId,
        title: source.title,
        expectedBotId,
        botName: machineBot?.bot.name ?? botPresentation?.name ?? null,
        botVoice: machineBot?.bot.voice ?? null,
      });
      return;
    }
    navigation.navigate(
      ...([
        "MatterVoiceMode",
        {
          environmentId: voiceTarget.environmentId,
          threadId: voiceTarget.threadId,
          threadTitle: source.title,
          ...(expectedBotId ? { expectedBotId } : {}),
        },
      ] as never),
    );
  };
  const resumeQueue = async () => {
    if (resumingQueue || resume === null) return;
    setResumingQueue(true);
    await resume();
    setResumingQueue(false);
  };

  const directBotChat = botPresentation?.direct === true;
  const botSendLabel =
    directBotChat && queuedEdit === null
      ? gt({ context: "verb, sends the message" })`Send`
      : sendPresentation.label;

  const circle = (() => {
    switch (circleKind) {
      case "stop":
        return {
          label: botChat ? gt`Stop` : gt`Stop agent`,
          hint: undefined,
          disabled: !(thread?.canOperate ?? false),
          busy: false,
          onPress: () => {
            tapHaptic();
            thread?.stop();
          },
        };
      case "resume":
        return {
          label: gt`Resume chat`,
          hint: undefined,
          disabled: !(thread?.canOperate ?? false) || resumingQueue,
          busy: resumingQueue,
          onPress: () => void resumeQueue(),
        };
      case "voice":
        return {
          label: gt`Voice Mode`,
          hint: botChat ? gt`Talk hands-free` : gt`Talk with the agent hands-free`,
          disabled: !source.canOperate,
          busy: false,
          onPress: openVoiceMode,
        };
      case "send":
        return {
          label: sendBlockedReason ?? botSendLabel,
          hint: undefined,
          disabled: sending || (!canSend && !holdingSend),
          busy: sending,
          onPress: () => void handleSend(),
        };
    }
  })();
  // While a reply streams, Voice Mode sits beside Stop instead of taking the circle's place
  // in agent chats; the bot pill keeps its single trailing circle.
  const voiceBesideStop =
    !botChat &&
    showsVoiceBesideStop({
      circleKind,
      voiceModeAvailable,
      voiceModeSupported,
      target: voiceTarget,
      dictating,
    })
      ? {
          label: gt`Voice Mode`,
          hint: gt`Talk with the agent while it works`,
          disabled: !source.canOperate || (voiceGlobal.isBusy && voiceGlobal.ownerKey !== draftKey),
          onPress: openVoiceMode,
        }
      : null;
  const followUpActions =
    !directBotChat &&
    circleKind === "send" &&
    sendPresentation.offersFollowUpChoice &&
    sendPresentation.action
      ? [sendPresentation.action, sendPresentation.alternate]
          .filter((action): action is ActiveTurnComposerAction => action !== null)
          .map((action) => ({
            id: action,
            title: messages(FOLLOW_UP_ACTION_LABEL[action]),
            subtitle: messages(FOLLOW_UP_ACTION_SUBTITLE[action]),
            state: action === sendPresentation.action ? ("on" as const) : ("off" as const),
          }))
      : null;

  // The + menu, and the chips that show in row 2 when there is room.
  const currentModel =
    modelSelection === null
      ? null
      : (source.model.options.find(
          (option) =>
            option.selection.instanceId === modelSelection.instanceId &&
            option.selection.model === modelSelection.model,
        ) ?? null);
  const effort = composerEffort(
    modelSelection,
    currentModel,
    source.model.reported ?? null,
    draft.text,
    messages,
  );
  const modelLabel = modelSelection
    ? composerModelLabel(currentModel ?? { label: modelSelection.model })
    : null;
  const plusModel: PlusMenuModel | null =
    modelLabel === null
      ? null
      : {
          options: source.model.options,
          currentKey: currentModel?.key ?? null,
          currentLabel: effort?.label ? `${modelLabel} ${effort.label}` : modelLabel,
          effortMenu: effort?.menu,
          canChange: source.model.canChange && !settingsLocked,
          hasMoreOptions: source.model.openOptions !== null,
        };
  const permissions: PlusMenuPermissions | null =
    queuedEdit === null
      ? {
          choices: runtimeModeChoicesForSupportedModes(provider?.supportedRuntimeModes),
          current: source.permissions.current,
          canChange: source.permissions.canChange && !settingsLocked,
        }
      : null;
  const modeMenu =
    queuedEdit === null
      ? {
          current: modeState.mode,
          canChange: source.mode.canChange && !settingsLocked,
          planSupported: modeState.planSupported,
          providerName: provider?.displayName,
        }
      : null;
  const pickModel = (actionId: string) => {
    if (!plusModel?.canChange) return;
    const options = effort?.pick?.(actionId);
    if (options) return source.model.setOptions(options);
    if (actionId === PLUS_ACTION.moreModelOptions) return source.model.openOptions?.();
    const option = modelForAction(actionId, plusModel);
    if (option !== null) source.model.select(option);
  };
  const pickPlus = (actionId: string) => {
    if (source.project?.pick(actionId)) return;
    if (actionId === PLUS_ACTION.photos) {
      return void addingImages(source.attachments.pickMedia("library"));
    }
    if (actionId === PLUS_ACTION.camera) {
      return void addingImages(source.attachments.pickMedia(SYSTEM_CAMERA_SOURCE));
    }
    if (actionId === PLUS_ACTION.files) return void source.attachments.pickFiles();
    if (actionId === PLUS_ACTION.secret) {
      if (canAddSecret && draftKey !== null) openAddSecret(captureComposerDraftInsertion(draftKey));
      return;
    }
    if (actionId === PLUS_ACTION.compact) return thread?.compactBeforeSend?.toggleKeepFullHistory();
    if (actionId === PLUS_ACTION.orchestrate) {
      if (orchestrate !== null) void orchestrate.set(!orchestrate.enabled);
      return;
    }
    pickModel(actionId);
    const mode = modeForAction(actionId, modeState.mode);
    if (mode !== null && (mode !== "plan" || modeState.planSupported)) source.mode.set(mode);
    const runtimeMode = permissionsForAction(actionId, permissions);
    if (runtimeMode !== null) source.permissions.set(runtimeMode);
  };
  const menuCompact = thread?.compactBeforeSend ?? null;
  const plusActions = buildPlusMenuActions(
    {
      model: botChat ? null : plusModel,
      attachmentsDisabled: locked || !source.canOperate,
      supportsFiles: source.serverConfig !== null,
      supportsCamera: COMPOSER_SUPPORTS_CAMERA,
      supportsSecret: canAddSecret && !choosesAbove,
      mode: botChat ? null : modeMenu,
      orchestrate: orchestrate === null || queuedEdit !== null ? null : orchestrate,
      permissions: botChat ? null : permissions,
      compact:
        !botChat && menuCompact !== null && !showResume && queuedEdit === null
          ? {
              tokens: formatTokens(menuCompact.tokens),
              compacts: !menuCompact.keepFullHistory,
              disabled: locked,
            }
          : null,
      ...(source.project ? { project: source.project.actions } : {}),
    },
    messages,
  );

  const compact = menuCompact;
  const showsCompact = !botChat && compact !== null && !showResume && queuedEdit === null;
  usePublishBotModelMenu(
    botChat ? (thread?.threadKey ?? null) : null,
    botChat && plusModel !== null
      ? {
          label: plusModel.currentLabel,
          actions: buildModelMenuActions(plusModel, messages),
          onPick: pickModel,
        }
      : null,
  );

  const onPressPreview = (preview: FilePreviewSource) => {
    setPreviewVideo(null);
    setPreviewFile(
      (current) =>
        current ?? {
          ...preview,
          gallery: filePreviewGallery(preview, composerImageGallery(draft.attachments)),
        },
    );
  };
  const onPressVideo = (attachment: DraftComposerFileAttachment, sourceIdentifier: string) => {
    setPreviewFile(null);
    setPreviewVideo((current) => current ?? { type: "local", attachment, sourceIdentifier });
  };
  const openDocument =
    thread === null || environmentId === null || source.threadId === null || draftKey === null
      ? undefined
      : (attachment: ComposerDocumentAttachment) => {
          Keyboard.dismiss();
          navigation.navigate(
            ...([
              "ThreadAttachment",
              {
                environmentId: String(environmentId),
                threadId: String(source.threadId),
                attachmentId: attachment.attachmentId,
                name: attachment.name,
                mimeType: attachment.mimeType,
                sizeBytes: String(attachment.sizeBytes),
                draftKey,
              },
            ] as never),
          );
        };
  const openMention =
    thread === null || environmentId === null || source.threadId === null
      ? undefined
      : (path: string) => {
          Keyboard.dismiss();
          navigation.navigate(
            ...([
              "ThreadFile",
              {
                environmentId: String(environmentId),
                threadId: String(source.threadId),
                path: fileRoutePathSegments(path),
              },
            ] as never),
          );
        };

  return {
    source,
    thread,
    draftKey,
    environmentId,
    draft,
    hasContent,
    locked,
    editable,
    readResetGeneration,
    composerMenu,
    sendPresentation,
    followUpLabels: {
      submit: botSendLabel,
      alternate:
        directBotChat || sendPresentation.alternate === null
          ? botSendLabel
          : messages(FOLLOW_UP_ACTION_LABEL[sendPresentation.alternate]),
    },
    handleSend,
    submitFromKeyboard: (alternate: boolean) =>
      void handleSend(
        alternate && sendPresentation.alternate !== null ? sendPresentation.alternate : undefined,
      ),
    onChangeDraftMessage,
    onEditorChangeText,
    pasteImages,
    pasteText,
    addSecret:
      addingSecret !== null && environmentId !== null && source.threadId !== null
        ? {
            environmentId,
            threadId: source.threadId,
            takenNames: addingSecret.takenNames,
            onAdded: insertSecretReference,
            onClose: () => setAddingSecret(null),
          }
        : null,
    addPendingImages: (delta: number) => setPendingImageCount((count) => count + delta),
    attachments: {
      strip: stripAttachments,
      queued: queuedEditAttachments,
      pendingImageCount,
      blockReason: attachmentBlockReason,
      remove: (attachmentId: string) => {
        source.attachments.remove(attachmentId);
        // The attachment's inline reference leaves its separator behind; an otherwise empty draft
        // would hide the placeholder behind a lone space.
        if (draftKey === null) return;
        const text = getComposerDraftSnapshot(draftKey).text;
        if (text.length > 0 && text.trim().length === 0) onChangeDraftMessage("");
      },
      removeQueued: queuedEdit?.removeAttachment ?? (() => undefined),
      onPressPreview,
      onPressVideo,
      openDocument,
    },
    openMention,
    previews: {
      file: previewFile,
      video: previewVideo,
      close: () => {
        setPreviewFile(null);
        setPreviewVideo(null);
      },
    },
    voice: {
      controller: voiceInput,
      presentation: voicePresentation,
      dictating,
      start: startVoiceInput,
      openSettings: openVoiceSettings,
      rawAudio: acceptsAudio && rawAudioEnabled === true,
      canSend: canSendDuringDictation({
        phase: voiceInput.state.phase,
        canSendAfterDictation,
        sendPending: voiceInput.sendPending,
        rawAudio: voiceInput.rawAudio,
      }),
      send: () => handleDictationSend(),
      sendPending: voiceInput.sendPending,
      sendLabel: sendBlockedReason ?? botSendLabel,
      // Shown with or without a draft when dictation is available, so the rest of a typed message
      // can be dictated. Hidden while Voice Mode runs here: its Mute sits just above and the mic
      // is already live.
      showsMic: canShowComposerMic({ voiceHere, isAvailable: voiceInput.isAvailable }),
      // The tabletop pad offers its large mic only over an empty draft when dictation is available.
      padPrompt: !hasContent && !choosesAbove && !voiceHere && voiceInput.isAvailable,
      // Another composer is dictating.
      micBusy: voiceGlobal.isBusy && voiceGlobal.ownerKey !== draftKey,
      error: voiceInput.state.phase === "error" ? voiceInput.state.error : null,
    },
    circle: {
      kind: circleKind,
      ...circle,
      menu:
        followUpActions === null
          ? undefined
          : {
              actions: followUpActions,
              onPick: (id: string) => void handleSend(id as ActiveTurnComposerAction),
            },
    },
    voiceBesideStop,
    plus: { actions: plusActions, onPick: pickPlus, disabled: !source.canOperate },
    chips: {
      mode:
        modeState.mode === "default" || modeMenu === null
          ? null
          : {
              mode: modeState.mode,
              actions: buildModeMenuActions(modeState.mode, messages, {
                planSupported: modeState.planSupported,
                providerName: provider?.displayName,
              }),
              canChange: modeMenu.canChange,
              onPick: (id: string) => {
                const mode = modeForAction(id, modeState.mode);
                if (mode !== null && (mode !== "plan" || modeState.planSupported)) {
                  source.mode.set(mode);
                }
              },
            },
      model:
        plusModel === null || botChat
          ? null
          : {
              label: modelLabel ?? plusModel.currentLabel,
              effort: effort?.label ?? null,
              fullLabel: plusModel.currentLabel,
              actions: buildModelMenuActions(plusModel, messages),
              canChange: plusModel.canChange,
              onPick: pickModel,
            },
      compact:
        showsCompact && compact !== null
          ? {
              tokens: formatTokens(compact.tokens),
              compacts: !compact.keepFullHistory,
              toggle: compact.toggleKeepFullHistory,
            }
          : null,
      orchestrate:
        orchestrate?.enabled === true
          ? { turnOff: () => void orchestrate.set(false), canChange: !settingsLocked }
          : null,
    },
    usageLimitsOffered,
  };
}

export type ComposerController = ReturnType<typeof useComposerController>;

/**
 * `/orchestrate` changes the mode and sends nothing; with a prompt it turns Orchestrate on, then
 * sends the rest, as on the Mac. "stop" when nothing is to be sent.
 */
async function applyOrchestrateCommand(
  orchestrate: ComposerOrchestrate | null,
  draftKey: string,
): Promise<"send" | "stop"> {
  if (orchestrate === null) return "send";
  const command = parseMatterOrchestrateCommand(getComposerDraftSnapshot(draftKey).text);
  if (command === null) return "send";
  const changed = await orchestrate.set(command.enabled);
  if (!changed) return "stop";
  setComposerDraftText(draftKey, command.prompt ?? "");
  return command.prompt === null ? "stop" : "send";
}
