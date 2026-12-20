import { useAtomValue } from "@effect/atom-react";
import { usePreventRemove } from "@react-navigation/native";
import { managedCapabilityDenial } from "@t3tools/client-runtime/contract-labels";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import {
  DEFAULT_WEBHOOK_PROMPT,
  parseMaxDeliveryAge,
  parseWebhookFilterDrafts,
} from "@t3tools/client-runtime/scheduled-task-webhook";
import { scheduledTaskWorktreeBaseRef } from "@t3tools/client-runtime/scheduled-task-worktree";
import { scheduleTimeZoneLabel } from "@t3tools/client-runtime/scheduled-task-time-zone";
import {
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  AuthSettingsWriteScope,
  clampManagedRuntimeMode,
  isMatterBotDirectChat,
  MAX_WEBHOOK_DELIVERY_AGE_MINUTES,
  resolveEnvironmentMachineKind,
  trimAsciiWhitespace,
  type EnvironmentId,
  type ScheduledTask,
  type ScheduledTaskUpsertInput,
} from "@t3tools/contracts";
import { resolvePastedPath } from "@t3tools/shared/path";
import * as Equal from "effect/Equal";
import { useGT, useMessages } from "gt-react-native";
import {
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ComponentRef,
  type ReactNode,
} from "react";
import {
  AccessibilityInfo,
  ActivityIndicator,
  findNodeHandle,
  useWindowDimensions,
  View,
  type ScrollView,
} from "react-native";

import type { ComposerEditorSelection } from "../../../../../components/ComposerEditor";
import { ENVIRONMENT_MACHINE_SYMBOLS } from "../../../../../components/EnvironmentMachineSymbol";
import * as Dialog from "../../../../../components/ui/Dialog";
import { useBarInset } from "../../../../../components/ui/useBarInset";
import { useDeadlinePassed } from "../../../../../lib/clock";
import { useStableCallback } from "../../../../../lib/useStableCallback";
import { buildModelOptions } from "../../../../../lib/modelOptions";
import { withImplicitFastModeSelection } from "../../../../../lib/providerOptions";
import { appAtomRegistry } from "../../../../../state/atom-registry";
import { useEnvironmentServerConfig } from "../../../../../state/entities";
import { connectedEnvironmentIdsAtom } from "../../../../../state/presentation";
import { useEnvironmentQuery } from "../../../../../state/query";
import { usePaginatedBranches } from "../../../../../state/queries";
import { serverEnvironment } from "../../../../../state/server";
import {
  environmentSession,
  readEnvironmentScope,
  useEnvironmentScope,
  usePreparedConnection,
} from "../../../../../state/session";
import { useEnvironmentShellReadiness, useShellRemovedThread } from "../../../../../state/shell";
import { useAtomCommand } from "../../../../../state/use-atom-command";
import {
  useScheduledTaskDestinationLabel,
  useScheduledTaskEditor,
  useScheduledTaskThread,
} from "../../../../settings/scheduled-task-editor";
import {
  discardScheduledTaskEditor,
  markScheduledTaskEditorSaved,
  type ScheduledTaskEditor,
} from "../../../../settings/scheduled-task-editor-state";
import {
  DEFAULT_SCHEDULE,
  editDraft,
  parseIntervalMinutes,
  unbindDraftFromThread,
  type ScheduleDraft,
  type ScheduledTaskDraft,
} from "../../../../settings/scheduledTaskDraft";
import {
  useSettingsEnvironmentFilter,
  type SettingsTarget,
} from "../../../../settings/settings-environment-filter";
import { resolveNewTaskBranchLabel } from "../../../../threads/new-task-context-presentation";
import { useVoiceInputController } from "../../../../voice-input/useVoiceInputController";
import { isBotReadCurrent, useMatterBots } from "../../api/matterBots";
import { routineAlreadyExists, routineChat } from "../../bots/botRoutineStarters";
import { useMatterNavigation, useMatterRoute } from "../../navigation/matterRoutes";
import { errorHaptic, successHaptic } from "../../ui/haptics";
import { MEmptyState } from "../../ui/MEmptyState";
import { MRow, MSection, MSwitchRow } from "../../ui/MList";
import { MGroupedScreen } from "../../ui/MScreen";
import { MatterColors, useMatterTintFill } from "../../ui/tokens";
import { MCheckRow, MMenuRow, MNoteRow, MSegmentedRow } from "../kit/MSettingsRows";
import type { ScheduledTaskSheetParamList } from "./routes";
import {
  DateRow,
  FieldRow,
  Footer,
  FormErrorReveal,
  type FormErrorPlace,
  PromptRow,
  RepeatRow,
} from "./ScheduledTaskFields";
import { WebhookSections } from "./ScheduledTaskWebhookSections";
import { MatterRoutineTriggerSections, MatterWebhookOptionsSection } from "./matterRoutineTrigger";
import {
  matterTriggerDraft,
  matterTriggerError,
  matterTriggerFromDraft,
  routineScheduleToSave,
  sameMatterTriggerDraft,
  watchIntervalMinutes,
  type MatterTriggerDraft,
  type MatterTriggerKind,
} from "./matterRoutineTriggerDraft";
import {
  scheduledRoutineStatus,
  THREAD_MODE_LABELS,
  THREAD_MODES,
  timeOfDayDate,
  timeOfDayFromDate,
} from "./scheduledTaskFormat";
import { currentInputTarget, RoutineInputsSection } from "./RoutineInputsSection";
import {
  inputSaveRequest,
  hasRoutineInputs,
  isMainDestination,
  routineChanged,
  sameFiles,
  savedInputsMatch,
  type InputFiles,
} from "./routineInputs";
import { useScheduledTaskProjects } from "./scheduledTaskProjects";

type Navigation = ReturnType<typeof useMatterNavigation<ScheduledTaskSheetParamList>>;

type FormErrors = {
  readonly task: string | null;
  readonly context: string | null;
  readonly workspace: string | null;
  readonly schedule: string | null;
  readonly maxAge: string | null;
  readonly filters: string | null;
  readonly dedupe: string | null;
  readonly trigger: string | null;
};

const NO_ERRORS: FormErrors = {
  task: null,
  context: null,
  workspace: null,
  schedule: null,
  maxAge: null,
  filters: null,
  dedupe: null,
  trigger: null,
};

/**
 * One scheduled task, new or edited. The draft lives in the classic editor atom, so it survives
 * while a picker page is pushed on top, and both interfaces save the same payload.
 */
export function ScheduledTaskScreen() {
  const gt = useGT();
  const navigation = useMatterNavigation<ScheduledTaskSheetParamList>();
  const params = useMatterRoute<ScheduledTaskSheetParamList, "ScheduledTask">().params;
  const {
    editor,
    voiceOwnerKey,
    readEditor,
    setEditor,
    startEditor,
    hasChanges,
    saving,
    setSaving,
    draftForEnvironment,
  } = useScheduledTaskEditor();
  const { availableTargets } = useSettingsEnvironmentFilter();
  const saved = useRef<string | null>(null);

  const ownerKey = editor ? `${voiceOwnerKey}:${editor.environmentId}` : null;
  const [trigger, setTrigger] = useState<{
    readonly ownerKey: string | null;
    readonly draft: MatterTriggerDraft;
  } | null>(null);
  const routine = editor && "routine" in editor ? editor.routine : undefined;
  const originalTrigger = matterTriggerDraft(editor?.draft.task ?? routine ?? null);
  const triggerDraft = trigger?.ownerKey === ownerKey ? trigger.draft : originalTrigger;
  const triggerChanged = !sameMatterTriggerDraft(triggerDraft, originalTrigger);
  const [inputEdit, setInputEdit] = useState<{ ownerKey: string | null; files: InputFiles } | null>(
    null,
  );
  const initialInputs = editor?.draft.task?.matterInputs;
  const editedFiles = inputEdit?.ownerKey === ownerKey ? inputEdit.files : null;
  const files = editedFiles ?? initialInputs?.files ?? [];
  const inputsChanged =
    editedFiles !== null &&
    (!!initialInputs?.invalid || !sameFiles(files, initialInputs?.files ?? []));
  const dirty = hasChanges || triggerChanged || inputsChanged || saving;

  const linkEnvironmentId = params?.environmentId ? (params.environmentId as EnvironmentId) : null;
  const linkTasks = useEnvironmentQuery(
    linkEnvironmentId !== null && params?.taskId
      ? serverEnvironment.scheduledTasksLive({ environmentId: linkEnvironmentId, input: {} })
      : null,
  );
  const linkedTask = linkTasks.data?.tasks.find((task) => task.id === params?.taskId) ?? null;
  const linkPending =
    linkedTask !== null &&
    (editor?.environmentId !== linkEnvironmentId ||
      editor?.draft.task?.id !== linkedTask.id ||
      (!dirty && routineChanged(editor.draft.task, linkedTask)));
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a link can open a task before its machine's list has loaded; the draft is seeded once it arrives
  useEffect(() => {
    if (!linkPending || linkEnvironmentId === null || linkedTask === null) return;
    startEditor({
      environmentId: linkEnvironmentId,
      environmentLabel:
        availableTargets.find((target) => target.environmentId === linkEnvironmentId)?.label ?? "",
      draft: editDraft(linkedTask),
    });
  }, [linkPending, linkEnvironmentId, linkedTask, availableTargets, startEditor]);

  const prompt = editor?.draft.prompt ?? "";
  const [selectionState, setSelectionState] = useState<{
    readonly ownerKey: string | null;
    readonly selection: ComposerEditorSelection;
  } | null>(null);
  const selection =
    selectionState?.ownerKey === ownerKey
      ? selectionState.selection
      : { start: prompt.length, end: prompt.length };
  const setSelection = (next: ComposerEditorSelection) =>
    setSelectionState({ ownerKey, selection: next });
  const setPrompt = (next: string) =>
    setEditor((current) =>
      current ? { ...current, draft: { ...current.draft, prompt: next } } : current,
    );
  const voiceInput = useVoiceInputController({
    ownerKey,
    label: editor?.draft.title.trim() || gt`Scheduled Task`,
    selection,
    readDraftMessage: () => {
      const current = readEditor();
      if (current?.environmentId !== editor?.environmentId) return null;
      return current?.draft.prompt ?? null;
    },
    onChangeSelection: setSelection,
    onChangeDraftMessage: (text) => {
      if (readEditor()?.environmentId === editor?.environmentId) setPrompt(text);
    },
    disabled: saving,
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the sheet's swipe is the parent stack's native option; it closes only while there is nothing to lose
  useLayoutEffect(() => {
    navigation.getParent()?.setOptions({ gestureEnabled: !dirty });
  }, [navigation, dirty]);

  usePreventRemove(dirty, ({ data }) => {
    if (saved.current === voiceOwnerKey) {
      navigation.dispatch(data.action);
      return;
    }
    if (saving) {
      Dialog.alert(gt`Saving Task`, gt`Wait for the task to finish saving before leaving.`);
      return;
    }
    Dialog.confirm({
      title: gt`Discard Changes?`,
      message: gt`Your unsaved changes will be lost.`,
      cancelText: gt`Keep Editing`,
      confirmText: gt`Discard Changes`,
      destructive: true,
      onConfirm: () => {
        if (readEditor() !== editor || !navigation.isFocused()) return;
        if (voiceInput.isBusy) voiceInput.cancel();
        discardScheduledTaskEditor();
        navigation.dispatch(data.action);
      },
    });
  });

  const waitsForLink =
    params?.taskId !== undefined &&
    (editor?.draft.task?.id !== params.taskId ||
      (linkEnvironmentId !== null && editor.environmentId !== linkEnvironmentId));
  if (!editor || waitsForLink) {
    return (
      <MGroupedScreen>
        <EditorChrome navigation={navigation} title={gt`Scheduled Task`} />
        {waitsForLink && linkTasks.error ? (
          <MEmptyState
            symbol="exclamationmark.triangle"
            title={gt`Couldn't Load Task`}
            description={linkTasks.error}
          />
        ) : waitsForLink && linkTasks.data && linkedTask === null ? (
          <MEmptyState
            symbol="clock.badge.questionmark"
            title={gt`Task Not Found`}
            description={gt`This task no longer exists.`}
          />
        ) : waitsForLink ? (
          <View style={{ paddingVertical: 24 }}>
            <ActivityIndicator color={MatterColors.secondaryLabel} />
          </View>
        ) : (
          <MEmptyState
            symbol="clock.badge.questionmark"
            title={gt`No Machine Connected`}
            description={
              availableTargets.length === 0
                ? gt`Connect a machine to create a scheduled task.`
                : gt`No machines match the current filter. Change it to create a task.`
            }
          />
        )}
      </MGroupedScreen>
    );
  }

  return (
    <TaskForm
      key={ownerKey}
      navigation={navigation}
      environmentId={editor.environmentId}
      environmentLabel={
        availableTargets.find((target) => target.environmentId === editor.environmentId)?.label ??
        editor.environmentLabel
      }
      availableTargets={availableTargets}
      draft={editor.draft}
      routine={routine}
      routineHost={"routineHost" in editor ? editor.routineHost : undefined}
      readDraft={() => {
        const current = readEditor();
        return current?.environmentId === editor.environmentId ? current.draft : null;
      }}
      saving={saving}
      setSaving={setSaving}
      files={files}
      inputsChanged={inputsChanged}
      setFiles={(next) => {
        if (!saving && readEditor() === editor && navigation.isFocused())
          setInputEdit({ ownerKey, files: next });
      }}
      trigger={triggerDraft}
      setTrigger={(update) => {
        if (!saving) setTrigger({ ownerKey, draft: update(triggerDraft) });
      }}
      dictationPending={voiceInput.blocksSubmission}
      promptRow={
        <PromptRow
          value={prompt}
          onChange={setPrompt}
          selection={selection}
          onChangeSelection={setSelection}
          disabled={saving}
          voiceInput={voiceInput}
        />
      }
      setDraft={(update) => {
        if (!saving)
          setEditor((current) =>
            current ? { ...current, draft: update(current.draft) } : current,
          );
      }}
      setEnvironmentDraft={(update) => {
        if (!saving)
          setEditor((current) =>
            current && current.environmentId === editor.environmentId
              ? { ...current, draft: update(current.draft) }
              : current,
          );
      }}
      onSaved={() => {
        saved.current = voiceOwnerKey;
        markScheduledTaskEditorSaved();
        successHaptic();
        if (navigation.isFocused()) navigation.goBack();
      }}
      onChangeEnvironment={(target) => {
        setEditor((current) =>
          !current || target.environmentId === current.environmentId
            ? current
            : {
                environmentId: target.environmentId,
                environmentLabel: target.label,
                draft: {
                  ...draftForEnvironment(target.environmentId),
                  title: current.draft.title,
                  prompt: current.draft.prompt,
                  schedule: current.draft.schedule,
                  enabled: current.draft.enabled,
                  gateScript: current.draft.gateScript,
                },
              },
        );
      }}
    />
  );
}

/** Cancel and a title while there is no form to save. */
function EditorChrome(props: { readonly navigation: Navigation; readonly title: string }) {
  const gt = useGT();
  const { navigation, title } = props;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the bar's items are native, set through the navigator's options
  useLayoutEffect(() => {
    navigation.setOptions({
      title,
      headerBackVisible: false,
      unstable_headerLeftItems: () => [
        { type: "button", label: gt`Cancel`, onPress: () => navigation.goBack() },
      ],
      unstable_headerRightItems: () => [],
    });
  }, [navigation, title, gt]);
  return null;
}

function TaskForm(props: {
  readonly navigation: Navigation;
  readonly environmentId: EnvironmentId;
  readonly environmentLabel: string;
  readonly availableTargets: readonly SettingsTarget[];
  readonly draft: ScheduledTaskDraft;
  readonly routine: ScheduledTaskEditor["routine"];
  readonly routineHost: ScheduledTaskEditor["routineHost"];
  readonly readDraft: () => ScheduledTaskDraft | null;
  readonly saving: boolean;
  readonly setSaving: (saving: boolean) => void;
  readonly files: InputFiles;
  readonly inputsChanged: boolean;
  readonly setFiles: (files: InputFiles) => void;
  readonly trigger: MatterTriggerDraft;
  readonly setTrigger: (update: (current: MatterTriggerDraft) => MatterTriggerDraft) => void;
  readonly dictationPending: boolean;
  readonly promptRow: ReactNode;
  readonly setDraft: (update: (current: ScheduledTaskDraft) => ScheduledTaskDraft) => void;
  readonly setEnvironmentDraft: (
    update: (current: ScheduledTaskDraft) => ScheduledTaskDraft,
  ) => void;
  readonly onSaved: () => void;
  readonly onChangeEnvironment: (target: SettingsTarget) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const { navigation, environmentId, draft, saving, dictationPending, setDraft } = props;
  const tasks = useEnvironmentQuery(
    serverEnvironment.scheduledTasksLive({ environmentId, input: {} }),
  );
  const projects = useScheduledTaskProjects(environmentId, draft);
  const automaticBaseRef = draft.workspace === "worktree" && !trimAsciiWhitespace(draft.baseRef);
  const automaticBaseRefCwd = automaticBaseRef
    ? (projects.find((project) => project.id === draft.projectId)?.workspaceRoot ?? null)
    : null;
  const automaticBaseRefs = usePaginatedBranches({
    environmentId,
    cwd: automaticBaseRefCwd,
    query: "",
  });
  const worktreeBaseRef = scheduledTaskWorktreeBaseRef(draft.baseRef, automaticBaseRefs.refs);
  // Until the project's refs load, the automatic base would save as `main`. A failed lookup falls back to it.
  const automaticBaseRefLoading =
    automaticBaseRefCwd !== null &&
    automaticBaseRefs.data === null &&
    automaticBaseRefs.error === null;
  const config = useEnvironmentServerConfig(environmentId);
  const destinationLabel = useScheduledTaskDestinationLabel(environmentId, draft.threadId);
  const boundThread = useScheduledTaskThread(environmentId, draft.threadId);
  // Bound runs use the thread's current model, so the locked row shows that one.
  const shownSelection =
    draft.threadId === null ? draft.modelSelection : (boundThread?.modelSelection ?? null);
  const modelOptions = buildModelOptions(config, null, undefined, draft.projectId);
  // Existing webhook tasks keep the option so they can still switch to a timer.
  const webhookDenial = managedCapabilityDenial(config?.managedPolicy, "webhookTasks", m);
  const canOperate = useAtomValue(
    serverEnvironment.upsertScheduledTask.permissionAtom(environmentId),
  );
  const upsert = useAtomCommand(serverEnvironment.upsertScheduledTask, {
    label: "scheduled task upsert",
    reportFailure: false,
  });
  const upsertWithInputs = useAtomCommand(serverEnvironment.upsertScheduledTaskWithInputs, {
    label: "scheduled task with inputs upsert",
    reportFailure: false,
  });
  const canWriteInputs = useAtomValue(
    serverEnvironment.upsertScheduledTaskWithInputs.permissionAtom(environmentId),
  );
  const submissionPending = useRef(false);
  const [showErrors, setShowErrors] = useState(false);
  // A save that fails brings its first error into view: Save sits in the bar, and the error may
  // be a screen below it.
  const [failedSaves, setFailedSaves] = useState(0);
  const scroll = useRef<ComponentRef<typeof ScrollView>>(null);
  const form = useRef<ComponentRef<typeof View>>(null);
  const [errorPlaces] = useState(() => new Set<FormErrorPlace>());
  const errorReveal = useMemo(
    () => ({
      attempt: failedSaves,
      found: (place: FormErrorPlace) => void errorPlaces.add(place),
    }),
    [failedSaves, errorPlaces],
  );
  const viewportHeight = useWindowDimensions().height;
  const barInset = useBarInset();
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- scrolls the native list to the first error after a failed save
  useEffect(() => {
    const places = [...errorPlaces];
    errorPlaces.clear();
    const content = form.current;
    if (failedSaves === 0 || content === null || places.length === 0) return;
    const spots: Array<{ place: FormErrorPlace; top: number; bottom: number }> = [];
    for (const place of places)
      place.view.measureLayout(content, (_x, y, _width, height) => {
        spots.push({ place, top: y, bottom: y + height });
        if (spots.length < places.length) return;
        spots.sort((a, b) => a.top - b.top);
        const line = spots.find((spot) => spot.place.control === undefined);
        const field = spots.find((spot) => spot.place.control !== undefined);
        // What to fix first: a field, unless an error about no one field stands above it.
        const first = field && (!line || field.top < line.top) ? field : line;
        if (!first) return;
        // Its error: printed in the field's own row, or the first line below it.
        const last = first === field && !field.place.ownsError && line ? line : first;
        const offset = Math.min(
          // The error just above the keyboard's line, so the rows it is about show above it,
          last.bottom - viewportHeight * 0.45,
          // and never so far down that the field itself is under the bar.
          first.top - barInset - 16,
        );
        // The first row rests below the bar at an offset above the list's start, where scrollTo
        // can't go: showing the list's first point takes it there.
        if (offset < 0)
          scroll.current?.scrollResponderZoomTo({
            x: 0,
            y: 0,
            width: 1,
            height: 1,
            animated: true,
          });
        else scroll.current?.scrollTo({ y: offset, animated: true });
        const node = findNodeHandle(first.place.control ?? first.place.view);
        if (node != null) AccessibilityInfo.setAccessibilityFocus(node);
      });
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- once per failed save
  }, [failedSaves]);
  const liveTask = (id: ScheduledTask["id"] | undefined) =>
    tasks.data?.tasks.find((task) => task.id === id);
  const taskMissing =
    draft.task !== null && tasks.data !== null && liveTask(draft.task.id) === undefined;
  const timeZone = scheduleTimeZoneLabel(tasks.data?.timeZone);
  const environmentUnavailable = !props.availableTargets.some(
    (target) => target.environmentId === environmentId,
  );
  const offersOnce =
    config?.environment.capabilities.oneTimeSchedules === true ||
    draft.task?.schedule.type === "once";
  const offersGateScripts = config?.environment.capabilities.scheduledTaskGateScripts === true;
  const live = liveTask(draft.task?.id);
  const { routine } = props;
  const isBotRoutine =
    !!routine || draft.task?.botId != null || draft.task?.matterTrigger?.type === "gmail";
  const roster = useMatterBots();
  const botId = routine?.botId ?? draft.task?.botId;
  const bot = botId
    ? roster.bots.find((entry) => entry.environmentId === environmentId && entry.bot.id === botId)
        ?.bot
    : null;
  const targetId = botId ? environmentId : null;
  const { synced } = useEnvironmentShellReadiness(targetId);
  const removed = useShellRemovedThread(targetId, draft.threadId);
  const canRead = useEnvironmentScope(targetId, AuthOrchestrationReadScope);
  const canSeeAccounts = useEnvironmentScope(targetId, AuthSettingsWriteScope);
  const duplicate =
    routine &&
    tasks.data &&
    (routineAlreadyExists(routine, routine.botId, tasks.data.tasks) ||
      (draft.title !== routine.title &&
        tasks.data.tasks.some(
          (task) =>
            task.botId === routine.botId &&
            task.title.trim().toLowerCase() === draft.title.trim().toLowerCase(),
        )));
  const unavailable =
    routine &&
    (!synced ||
      !canRead ||
      removed ||
      !tasks.isSuccess ||
      roster.failedIds.includes(environmentId) ||
      config?.environment.capabilities.scheduledTaskThreadModes !== true ||
      (routine.matterTrigger?.type === "gmail" &&
        (!canSeeAccounts || config.environment.capabilities.matterGmailWatchQuery !== true)) ||
      !bot ||
      bot.projectId !== routine.botProjectId ||
      !routineChat(bot, boundThread) ||
      boundThread?.id !== routine.threadId ||
      boundThread.projectId !== routine.projectId ||
      !projects.some((project) => project.id === routine.projectId && project.archivedAt == null));
  const bindingChanged =
    draft.task !== null && live !== undefined && routineChanged(draft.task, live);
  const { files, inputsChanged } = props;
  const withInputs = hasRoutineInputs(draft.task) || files.length > 0;
  const invalidInputs = !!draft.task?.matterInputs?.invalid;
  const timed =
    props.trigger.kind === "schedule" &&
    draft.schedule.mode !== "webhook" &&
    !draft.task?.matterTrigger &&
    draft.task?.schedule.type !== "webhook";
  const supported = config?.environment.capabilities.matterRoutineInputs === true;
  const session = useAtomValue(environmentSession.sessionStateValueAtom(environmentId));
  const expired = useDeadlinePassed(session?.expiresAt?.epochMilliseconds ?? null);
  const prepared = usePreparedConnection(targetId);
  const connected = useAtomValue(connectedEnvironmentIdsAtom, (ids) => ids.includes(environmentId));
  const origin =
    prepared._tag === "Some" && prepared.value.environmentId === environmentId
      ? prepared.value.httpBaseUrl
      : null;
  const host =
    botId && session?.sessionId && origin
      ? { environmentId, botId, sessionId: session.sessionId, origin }
      : null;
  const [openedHost, setOpenedHost] = useState(
    props.routineHost && botId ? { environmentId, botId, ...props.routineHost } : host,
  );
  if (!openedHost && host) setOpenedHost(host);
  const hostChanged =
    !!openedHost &&
    !!host &&
    (openedHost.sessionId !== host.sessionId ||
      openedHost.origin !== host.origin ||
      openedHost.botId !== host.botId);
  const canUseHost = !!host && !hostChanged && !expired && connected && canRead;
  const validDestination =
    canUseHost &&
    !environmentUnavailable &&
    tasks.isSuccess &&
    synced &&
    !removed &&
    !roster.failedIds.includes(environmentId) &&
    isMainDestination(bot, boundThread, routine ?? draft.task) &&
    boundThread &&
    draft.threadId === boundThread.id &&
    isMatterBotDirectChat(
      "source" in boundThread ? boundThread.source : boundThread,
      boundThread.id,
    ) &&
    draft.projectId === boundThread.projectId &&
    projects.some((project) => project.id === draft.projectId && project.archivedAt == null);
  const inputTarget =
    validDestination && supported && timed && !unavailable && !taskMissing && !bindingChanged
      ? host
      : null;
  const needsPause = files.length > 0 && bot?.enabled === false && draft.enabled;
  const inputUnavailable = !supported
    ? gt`Update this machine to edit saved inputs.`
    : !inputTarget
      ? gt`Saved inputs need a connection to the bot’s main chat.`
      : needsPause
        ? gt`This bot is paused. Turn off the routine to save inputs.`
        : null;
  const status =
    live?.botId &&
    draft.task?.createdAt === live.createdAt &&
    draft.task.botId === live.botId &&
    draft.task.threadId === live.threadId &&
    draft.task.projectId === live.projectId &&
    Equal.equals(draft.task.matterTrigger, live.matterTrigger)
      ? scheduledRoutineStatus(live, m)
      : null;
  const offersThreadModes =
    !isBotRoutine && config?.environment.capabilities.scheduledTaskThreadModes === true;
  const editable = !saving && !dictationPending && !environmentUnavailable;
  const saveDisabled =
    !canOperate ||
    (!!botId && !canUseHost) ||
    (isBotRoutine && supported && !tasks.isSuccess) ||
    saving ||
    dictationPending ||
    taskMissing ||
    !!duplicate ||
    !!unavailable ||
    (withInputs &&
      (!inputTarget ||
        needsPause ||
        !canWriteInputs ||
        (invalidInputs && (!inputsChanged || files.length !== 0)))) ||
    bindingChanged ||
    environmentUnavailable ||
    automaticBaseRefLoading ||
    draft.prompt.trim().length === 0 ||
    // The server refuses an enabled webhook task under this policy.
    (draft.enabled && draft.schedule.mode === "webhook" && webhookDenial !== undefined);

  const setSchedule = (update: (schedule: ScheduleDraft) => ScheduleDraft) =>
    setDraft((current) => ({ ...current, schedule: update(current.schedule) }));
  const storedBearer =
    live?.matterTrigger?.type === "webhook" && live.matterTrigger.hasBearerSecret;
  const triggerKind = isBotRoutine ? props.trigger.kind : "schedule";
  // The schedule as it was before a watch or event took it over, so tapping back to Schedule
  // after looking at the other kinds restores it.
  const scheduleBeforeTrigger = useRef<ScheduleDraft | null>(
    routine?.matterTrigger?.type === "event" ? DEFAULT_SCHEDULE : null,
  );
  const setTriggerKind = (kind: MatterTriggerKind) => {
    if (withInputs) return;
    props.setTrigger((current) => ({ ...current, kind }));
    if (kind === "schedule") {
      const before = scheduleBeforeTrigger.current;
      scheduleBeforeTrigger.current = null;
      if (before) setSchedule(() => before);
      return;
    }
    if (triggerKind === "schedule") scheduleBeforeTrigger.current = draft.schedule;
    if (kind === "watch")
      setSchedule((current) => ({
        ...current,
        mode: "interval",
        intervalMinutes: watchIntervalMinutes(current.intervalMinutes),
      }));
    // An event routine is a webhook only Matter calls. It hides the webhook settings, so it
    // also drops their values: one left invalid would refuse Save with its error out of sight.
    if (kind === "event")
      setSchedule((current) => ({
        ...current,
        mode: "webhook",
        signature: null,
        maxDeliveryAgeMinutes: DEFAULT_SCHEDULE.maxDeliveryAgeMinutes,
        replayKey: DEFAULT_SCHEDULE.replayKey,
        coalesceKey: DEFAULT_SCHEDULE.coalesceKey,
        coalesceWindowSeconds: DEFAULT_SCHEDULE.coalesceWindowSeconds,
        filters: DEFAULT_SCHEDULE.filters,
      }));
  };
  const scheduleToSave = (current: ScheduledTaskDraft) =>
    routineScheduleToSave(triggerKind, current.schedule, liveTask(current.task?.id));
  const validate = (current: ScheduledTaskDraft): FormErrors => {
    const parsed = scheduleToSave(current);
    const webhook = current.schedule.mode === "webhook";
    const maxAgeInvalid =
      webhook && parseMaxDeliveryAge(current.schedule.maxDeliveryAgeMinutes) === undefined;
    const filterResult = parseWebhookFilterDrafts(current.schedule.filters, m);
    const filterError = webhook && "error" in filterResult ? filterResult.error : null;
    const triggerError = isBotRoutine
      ? matterTriggerError(
          props.trigger,
          current.schedule.mode,
          current.schedule.intervalMinutes,
          storedBearer,
        )
      : null;
    return {
      // Save is off without a prompt, so the name is all this can miss.
      task: !current.title.trim() ? gt`Add a name.` : null,
      context: !current.projectId
        ? gt`Choose a project.`
        : !projects.some((project) => project.id === current.projectId)
          ? gt`Choose a project on this machine.`
          : !current.modelSelection
            ? gt`Choose a model.`
            : null,
      workspace:
        current.workspace === "existing_worktree" && !current.checkoutPath.trim()
          ? gt`Enter the checkout path.`
          : null,
      schedule:
        current.schedule.mode === "once" && !offersOnce
          ? gt`This machine runs an older ${{ product: "T3 Code" }}. Update it to schedule a one-time task, or pick another schedule.`
          : parsed === null && !webhook
            ? current.schedule.mode === "fixed_time"
              ? gt`Choose at least one day.`
              : current.schedule.mode === "once"
                ? gt`Choose a date and time.`
                : current.schedule.mode === "interval"
                  ? gt`Enter an interval of at least 1 minute.`
                  : null
            : null,
      maxAge: maxAgeInvalid
        ? gt`Enter whole minutes from 1 to ${{ max: MAX_WEBHOOK_DELIVERY_AGE_MINUTES }}, or leave it blank.`
        : null,
      filters: filterError,
      dedupe:
        webhook && parsed === null && !maxAgeInvalid && filterError === null
          ? gt`Each dedupe key must contain a valid request placeholder. The coalesce window must be whole seconds from 10 to 3600, or blank.`
          : null,
      trigger: triggerError === null ? null : m(triggerError),
    };
  };
  const errors = showErrors ? validate(draft) : NO_ERRORS;

  // The subscription can deliver this save before its RPC returns, or still show the original.
  const matchesLiveTask = useStableCallback((savedTask: ScheduledTask) => {
    const latest = liveTask(savedTask.id);
    if (!latest) return draft.task === null;
    return (
      !routineChanged(savedTask, latest) ||
      (draft.task !== null && !routineChanged(draft.task, latest))
    );
  });
  const currentSave = useStableCallback(
    (submitted: ScheduledTaskDraft, selected: InputFiles) =>
      !!host &&
      canUseHost &&
      !environmentUnavailable &&
      !taskMissing &&
      (!withInputs || validDestination) &&
      props.readDraft() === submitted &&
      sameFiles(files, selected) &&
      navigation.isFocused() &&
      isBotReadCurrent(host, host) &&
      readEnvironmentScope(environmentId, AuthOrchestrationOperateScope) &&
      (routine?.matterTrigger?.type !== "gmail" ||
        readEnvironmentScope(environmentId, AuthSettingsWriteScope)),
  );
  const save = async () => {
    const current = props.readDraft();
    if (
      !current ||
      !navigation.isFocused() ||
      (isBotRoutine && current !== draft) ||
      (botId && !currentSave(current, files)) ||
      (routine &&
        (current.task !== null ||
          current.threadId !== routine.threadId ||
          current.projectId !== routine.projectId ||
          current.workspace !== "root" ||
          current.threadMode !== "continue")) ||
      !readEnvironmentScope(environmentId, AuthOrchestrationOperateScope) ||
      submissionPending.current ||
      saveDisabled
    )
      return;
    if (isBotRoutine && (withInputs || supported)) {
      const latest = appAtomRegistry.get(
        serverEnvironment.scheduledTasksLive({ environmentId, input: {} }),
      );
      const existing =
        latest._tag === "Success"
          ? latest.value.tasks.find((task) => task.id === current.task?.id)
          : null;
      if (
        latest._tag !== "Success" ||
        (current.task && (!existing || routineChanged(current.task, existing))) ||
        (routine && routineAlreadyExists(routine, routine.botId, latest.value.tasks))
      )
        return;
      if (withInputs && (!inputTarget || !currentInputTarget(inputTarget, true))) return;
    }
    const found = validate(current);
    const schedule = scheduleToSave(current);
    if (
      Object.values(found).some((error) => error !== null) ||
      schedule === null ||
      !current.prompt.trim() ||
      current.projectId === null ||
      current.modelSelection === null
    ) {
      setShowErrors(true);
      setFailedSaves((count) => count + 1);
      errorHaptic();
      return;
    }
    const input: ScheduledTaskUpsertInput = {
      ...(current.task ? { id: current.task.id, requireExisting: true } : {}),
      title: current.title.trim(),
      prompt: current.prompt.trim(),
      projectId: current.projectId,
      modelSelection: withImplicitFastModeSelection(
        current.modelSelection,
        config?.providers ?? [],
      ),
      schedule,
      enabled: current.enabled,
      threadId: current.threadId,
      ...(current.threadId === null && current.task?.threadId != null
        ? { unbindThread: true }
        : {}),
      ...(routine ? { botId: routine.botId } : {}),
      ...(offersThreadModes || routine ? { threadMode: current.threadMode } : {}),
      workspaceStrategy:
        current.workspace === "root"
          ? { type: "root" }
          : current.workspace === "existing_worktree"
            ? { type: "existing_worktree", worktreePath: current.checkoutPath.trim() }
            : {
                type: "worktree",
                baseRef: worktreeBaseRef,
                startFromOrigin: current.startFromOrigin,
              },
      // Tasks have no mode picker; a mode above the administrator's ceiling is refused.
      runtimeMode:
        clampManagedRuntimeMode(config?.managedPolicy, current.runtimeMode) ?? current.runtimeMode,
      interactionMode: current.task?.interactionMode ?? "default",
      ...(offersGateScripts ? { gateScript: current.gateScript.trim() || null } : {}),
      creationSource: current.task?.creationSource ?? "mobile",
      ...(isBotRoutine
        ? {
            inChat: triggerKind === "watch" || triggerKind === "gmail" ? false : current.inChat,
            matterTrigger: matterTriggerFromDraft(
              props.trigger,
              current.schedule.mode,
              current.projectId,
            ),
          }
        : {}),
    };
    const inputSave =
      withInputs && inputTarget
        ? inputSaveRequest(input, inputTarget.botId, current.task, files)
        : null;
    if (withInputs && !inputSave) return;
    submissionPending.current = true;
    props.setSaving(true);
    const result = inputSave
      ? await upsertWithInputs({ environmentId, input: inputSave })
      : await upsert({ environmentId, input });
    if (!props.readDraft()) return;
    props.setSaving(false);
    submissionPending.current = false;
    if (
      (botId && !currentSave(current, files)) ||
      (inputSave && (!inputTarget || !currentInputTarget(inputTarget, true)))
    )
      return;
    if (result._tag === "Failure") {
      if (!isAtomCommandInterrupted(result)) {
        errorHaptic();
        Dialog.alert(
          gt`Could Not Save Task`,
          inputSave
            ? gt`Check the saved inputs and reopen the routine if it changed on another device.`
            : String(squashAtomCommandFailure(result)),
        );
      }
      return;
    }
    if (
      inputSave &&
      (!savedInputsMatch(inputSave, result.value.task) || !matchesLiveTask(result.value.task))
    ) {
      errorHaptic();
      Dialog.alert(
        gt`Couldn’t Verify Saved Inputs`,
        gt`Reopen the routine to check which versions were saved.`,
      );
      return;
    }
    props.onSaved();
  };
  const onSave = useEffectEvent(() => void save());

  const title = draft.task
    ? draft.task.botId != null
      ? gt`Edit Routine`
      : gt`Edit Scheduled Task`
    : routine
      ? gt`New Routine`
      : gt`New Scheduled Task`;
  const tintFill = useMatterTintFill();
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Cancel and Save are native bar items, set through the navigator's options
  useLayoutEffect(() => {
    navigation.setOptions({
      title,
      headerBackVisible: false,
      unstable_headerLeftItems: () => [
        { type: "button", label: gt`Cancel`, onPress: () => navigation.goBack() },
      ],
      unstable_headerRightItems: () => [
        {
          type: "button",
          label: draft.task || routine ? gt`Save` : gt`Add`,
          // A disabled done-style item still reads as enabled in dark, so it stays plain until valid.
          variant: saveDisabled ? "plain" : "done",
          tintColor: saveDisabled ? undefined : tintFill,
          disabled: saveDisabled,
          onPress: () => onSave(),
        },
      ],
    });
  }, [navigation, gt, title, draft.task, routine, saveDisabled, tintFill]);

  const selectedProject = projects.find((project) => project.id === draft.projectId);
  const modelLabel =
    modelOptions.find(
      (option) =>
        option.selection.instanceId === shownSelection?.instanceId &&
        option.selection.model === shownSelection?.model,
    )?.label ??
    shownSelection?.model ??
    (modelOptions.length ? gt`Choose` : gt`None Available`);
  const destinationFooter =
    draft.threadMode === "new_thread"
      ? gt`Each run starts a new thread.`
      : draft.threadMode === "continue"
        ? draft.threadId === null
          ? gt`Runs continue one conversation. The first run starts the thread. Deleting it also deletes this task.`
          : gt`Runs continue one conversation. Deleting it also deletes this task.`
        : draft.threadId === null
          ? gt`Runs share one thread, each in a fresh session without earlier runs' context. The first run starts the thread. Deleting it also deletes this task.`
          : gt`Runs share one thread, each in a fresh session without earlier runs' context. Deleting it also deletes this task.`;
  const intervalInvalid = !(parseIntervalMinutes(draft.schedule.intervalMinutes) >= 1);

  // How and when the task starts. A bot routine leads with it, right under its prompt, as the
  // Mac's routine editor does; a scheduled task keeps it last.
  const enabledRow = (
    <MSwitchRow
      title={gt({ context: "switch label, whether the task runs" })`Enabled`}
      value={draft.enabled}
      disabled={saving}
      onValueChange={(enabled) => setDraft((current) => ({ ...current, enabled }))}
    />
  );
  const starts = (
    <>
      {isBotRoutine && !withInputs ? (
        <MatterRoutineTriggerSections
          task={tasks.data ? (live ?? draft.task) : draft.task}
          draft={props.trigger}
          supportsGmailQuery={config?.environment.capabilities.matterGmailWatchQuery === true}
          onChange={props.setTrigger}
          onKind={setTriggerKind}
          intervalMinutes={draft.schedule.intervalMinutes}
          onIntervalChange={(intervalMinutes) =>
            setSchedule((current) => ({ ...current, intervalMinutes }))
          }
          error={triggerKind === "schedule" ? null : errors.trigger}
          disabled={saving}
        />
      ) : null}

      {triggerKind === "schedule" ? (
        <MSection
          header={gt({ context: "noun, section heading" })`Schedule`}
          footer={
            <Footer error={errors.schedule}>
              {draft.schedule.mode === "fixed_time"
                ? gt`Times use the machine's time zone, which may differ from your phone's.`
                : draft.schedule.mode === "interval"
                  ? intervalInvalid
                    ? null
                    : draft.task?.schedule.type === "interval" &&
                        draft.task.schedule.everyMs < 60_000
                      ? gt`This task previously ran more than once per minute. Saving requires an interval of at least 1 minute.`
                      : null
                  : draft.schedule.mode === "webhook"
                    ? gt`Runs each time the machine receives a request at the task's URL.`
                    : null}
            </Footer>
          }
        >
          <MSegmentedRow
            choices={[
              { value: "fixed_time" as const, label: gt`At a Time` },
              // Older servers reject one-time schedules on save.
              ...(offersOnce || draft.schedule.mode === "once"
                ? [
                    {
                      value: "once" as const,
                      label: gt({ context: "one-time schedule option" })`Once`,
                    },
                  ]
                : []),
              { value: "interval" as const, label: gt`Interval` },
              ...(!withInputs && (webhookDenial === undefined || draft.schedule.mode === "webhook")
                ? [{ value: "webhook" as const, label: gt`Webhook` }]
                : []),
            ]}
            selected={draft.schedule.mode}
            disabled={saving}
            onSelect={(mode) =>
              setDraft((current) => ({
                ...current,
                prompt:
                  mode === "webhook" && !current.prompt.trim()
                    ? DEFAULT_WEBHOOK_PROMPT
                    : current.prompt,
                schedule: {
                  ...current.schedule,
                  mode,
                  runAt:
                    mode === "once" && !current.schedule.runAt
                      ? new Date(Math.ceil(Date.now() / 3_600_000) * 3_600_000).toISOString()
                      : current.schedule.runAt,
                },
              }))
            }
          />
          {draft.schedule.mode === "fixed_time" ? (
            <DateRow
              title={gt({ context: "time of day" })`Time`}
              value={timeOfDayDate(draft.schedule.timeOfDay)}
              components={["hourAndMinute"]}
              trailing={timeZone}
              disabled={saving}
              onChange={(date) =>
                setSchedule((current) => ({ ...current, timeOfDay: timeOfDayFromDate(date) }))
              }
            />
          ) : null}
          {draft.schedule.mode === "fixed_time" ? (
            <RepeatRow
              weekdays={draft.schedule.weekdays}
              disabled={saving}
              onChange={(weekdays) => setSchedule((current) => ({ ...current, weekdays }))}
            />
          ) : null}
          {draft.schedule.mode === "once" ? (
            <DateRow
              title={gt`Runs At`}
              value={runAtDate(draft.schedule.runAt)}
              components={["date", "hourAndMinute"]}
              disabled={saving}
              onChange={(date) =>
                setSchedule((current) => ({ ...current, runAt: date.toISOString() }))
              }
            />
          ) : null}
          {draft.schedule.mode === "interval" ? (
            <FieldRow
              title={gt`Minutes Between Runs`}
              value={draft.schedule.intervalMinutes}
              keyboardType="decimal-pad"
              disabled={saving}
              invalid={intervalInvalid}
              error={errors.schedule}
              onChangeText={(intervalMinutes) =>
                setSchedule((current) => ({ ...current, intervalMinutes }))
              }
            />
          ) : null}
          {/* After a failed save the footer says it, where the form scrolls to. */}
          {draft.schedule.mode === "interval" && intervalInvalid && errors.schedule === null ? (
            <MNoteRow symbol="exclamationmark.triangle.fill" tone="red">
              {gt`Intervals must be at least 1 minute. Update this interval before saving.`}
            </MNoteRow>
          ) : null}
          {draft.schedule.mode === "webhook" && webhookDenial !== undefined && draft.enabled ? (
            <MNoteRow symbol="lock.fill" tone="orange">
              {gt`${{ reason: webhookDenial }} Switch the task to a timer, or turn it off, to save it.`}
            </MNoteRow>
          ) : null}
        </MSection>
      ) : null}

      {offersGateScripts && triggerKind === "schedule" && draft.schedule.mode !== "webhook" ? (
        <MSection footer={gt`Runs before each scheduled run. The agent starts only if it exits 0.`}>
          <FieldRow
            stacked
            title={gt`Gate script (optional)`}
            value={draft.gateScript}
            // oxlint-disable-next-line t3code/no-untranslated-copy -- example shell command
            placeholder='test -n "$(git status --porcelain)"'
            disabled={saving}
            multiline
            onChangeText={(gateScript) => setDraft((current) => ({ ...current, gateScript }))}
          />
        </MSection>
      ) : null}

      {triggerKind === "schedule" && draft.schedule.mode === "webhook" ? (
        <WebhookSections
          environmentId={environmentId}
          // Use the live row for rotated URLs; hide the URL once a loaded list no longer contains the task.
          task={tasks.data ? (liveTask(draft.task?.id) ?? null) : draft.task}
          schedule={draft.schedule}
          disabled={saving}
          rotateDisabled={!canOperate || saving || environmentUnavailable}
          errors={errors}
          onChange={setSchedule}
        />
      ) : null}
      {isBotRoutine && triggerKind === "schedule" && draft.schedule.mode === "webhook" ? (
        <MatterWebhookOptionsSection
          draft={props.trigger}
          onChange={props.setTrigger}
          hasStoredBearer={storedBearer}
          error={errors.trigger}
          disabled={saving}
        />
      ) : null}
    </>
  );

  return (
    <MGroupedScreen keyboard scrollRef={scroll}>
      <FormErrorReveal value={errorReveal}>
        <View
          ref={form}
          collapsable={false}
          pointerEvents={saving ? "none" : "auto"}
          accessibilityElementsHidden={saving}
          importantForAccessibility={saving ? "no-hide-descendants" : "auto"}
        >
          {taskMissing ||
          hostChanged ||
          bindingChanged ||
          environmentUnavailable ||
          !canOperate ||
          duplicate ||
          unavailable ? (
            <MSection>
              {hostChanged ? (
                <MNoteRow symbol="exclamationmark.triangle.fill" tone="orange">
                  {gt`The connection changed. Reopen this routine before saving.`}
                </MNoteRow>
              ) : duplicate ? (
                <MNoteRow symbol="exclamationmark.triangle.fill" tone="orange">
                  {gt`This routine already exists. Open it from Routines to make changes.`}
                </MNoteRow>
              ) : unavailable && canOperate && !environmentUnavailable ? (
                <MNoteRow symbol="exclamationmark.triangle.fill" tone="orange">
                  {gt`This suggestion is unavailable. Reopen Routines to check the bot and its chat.`}
                </MNoteRow>
              ) : null}
              {bindingChanged ? (
                <MNoteRow symbol="exclamationmark.triangle.fill" tone="orange">
                  {gt`This routine changed on another device. Reopen it before saving.`}
                </MNoteRow>
              ) : null}
              {taskMissing ? (
                <MNoteRow symbol="exclamationmark.triangle.fill" tone="red">
                  {gt`This task no longer exists.`}
                </MNoteRow>
              ) : null}
              {environmentUnavailable ? (
                <MNoteRow symbol="bolt.horizontal.circle" tone="orange">
                  {gt`This machine is disconnected. Reconnect before saving.`}
                </MNoteRow>
              ) : null}
              {!canOperate && !environmentUnavailable ? (
                <MNoteRow symbol="lock.fill">
                  {gt`This device can view scheduled tasks on this machine but can't change them.`}
                </MNoteRow>
              ) : null}
            </MSection>
          ) : null}

          <MSection>
            <FieldRow
              title={gt`Name`}
              value={draft.title}
              placeholder={gt`Check for issues`}
              autoCapitalize="sentences"
              disabled={saving}
              // Under the name itself: the section's footer is below the prompt, however long.
              error={errors.task}
              showsError
              onChangeText={(value) => setDraft((current) => ({ ...current, title: value }))}
            />
            {props.promptRow}
            {isBotRoutine ? null : enabledRow}
          </MSection>

          {withInputs ||
          (!hostChanged && botId && timed && supported && canOperate && canWriteInputs) ? (
            <RoutineInputsSection
              key={JSON.stringify([inputTarget, canWriteInputs])}
              target={inputTarget}
              files={files}
              invalid={invalidInputs}
              cleared={inputsChanged && files.length === 0}
              disabled={saving || !canOperate || !canWriteInputs}
              unavailable={hostChanged ? null : inputUnavailable}
              onChange={props.setFiles}
            />
          ) : null}

          {status && (status.warning || status.activity || status.next) ? (
            <MSection header={gt`Status`}>
              {status.warning ? (
                <MNoteRow symbol="exclamationmark.triangle.fill" tone="red">
                  {status.warning}
                </MNoteRow>
              ) : null}
              {status.activity ? <MNoteRow>{status.activity}</MNoteRow> : null}
              {status.next ? <MNoteRow>{status.next}</MNoteRow> : null}
            </MSection>
          ) : null}
          {isBotRoutine ? starts : null}
          {isBotRoutine && triggerKind !== "watch" && triggerKind !== "gmail" ? (
            <MSection
              footer={
                draft.inChat
                  ? gt`Runs directly in the bot’s main chat with full conversation history.`
                  : gt`Runs in an isolated session beside Main so routine work stays out of the conversation until it reports.`
              }
            >
              <MSwitchRow
                title={gt`Run in Chat`}
                value={draft.inChat}
                disabled={saving}
                onValueChange={(inChat) => setDraft((current) => ({ ...current, inChat }))}
              />
            </MSection>
          ) : null}
          {isBotRoutine ? (
            <MSection
              footer={
                routine && !draft.enabled ? gt`Save now to keep this routine paused.` : undefined
              }
            >
              {enabledRow}
            </MSection>
          ) : null}

          <MSection
            footer={
              <Footer error={errors.context}>
                {draft.threadId !== null
                  ? gt`Runs in an existing thread use that thread's model.`
                  : null}
              </Footer>
            }
          >
            {draft.task || routine || props.availableTargets.length < 2 || !editable ? (
              <MRow
                title={gt`Runs On`}
                subtitle={routine ? props.environmentLabel : undefined}
                value={routine ? undefined : props.environmentLabel}
              />
            ) : (
              <MMenuRow
                title={gt`Runs On`}
                choices={props.availableTargets.map((target) => ({
                  value: target.environmentId,
                  label: target.label,
                  icon: ENVIRONMENT_MACHINE_SYMBOLS[
                    resolveEnvironmentMachineKind(target.serverConfig)
                  ],
                }))}
                selected={environmentId}
                placeholder={props.environmentLabel}
                onSelect={(id) => {
                  const target = props.availableTargets.find((entry) => entry.environmentId === id);
                  if (target) props.onChangeEnvironment(target);
                }}
              />
            )}
            <MRow
              title={gt`Project`}
              value={selectedProject?.title ?? (projects.length ? gt`Choose` : gt`None Available`)}
              {...(!isBotRoutine && {
                disabled: !editable || projects.length === 0,
                onPress: () => navigation.navigate("ScheduledTaskProject"),
              })}
            />
            <MRow
              title={gt`Model`}
              value={modelLabel}
              // The saved selection only seeds new threads; bound runs ignore it.
              disabled={!editable || draft.threadId !== null}
              onPress={() => navigation.navigate("ScheduledTaskModel")}
            />
          </MSection>

          {!isBotRoutine ? (
            <MSection header={gt`Workspace`} footer={<Footer error={errors.workspace} />}>
              <MMenuRow
                title={gt`Run In`}
                choices={[
                  { value: "worktree" as const, label: gt`New Worktree` },
                  { value: "root" as const, label: gt`Project Checkout` },
                  { value: "existing_worktree" as const, label: gt`Specific Checkout` },
                ]}
                selected={draft.workspace}
                disabled={saving}
                onSelect={(workspace) => setDraft((current) => ({ ...current, workspace }))}
              />
              {draft.workspace === "worktree" ? (
                <MRow
                  title={gt`Base Branch`}
                  value={resolveNewTaskBranchLabel(
                    {
                      branchName: automaticBaseRefLoading ? null : worktreeBaseRef,
                      startFromOrigin: draft.startFromOrigin,
                      workspaceMode: "worktree",
                    },
                    m,
                  )}
                  disabled={!draft.projectId || !editable}
                  onPress={() => navigation.navigate("ScheduledTaskBranch")}
                />
              ) : null}
              {draft.workspace === "existing_worktree" ? (
                <FieldRow
                  stacked
                  title={gt`Checkout Path`}
                  value={draft.checkoutPath}
                  placeholder="/Users/me/project-feature"
                  disabled={saving}
                  error={errors.workspace}
                  onChangeText={(checkoutPath) =>
                    props.setEnvironmentDraft((current) => ({
                      ...current,
                      checkoutPath: resolvePastedPath(current.checkoutPath, checkoutPath),
                    }))
                  }
                />
              ) : null}
            </MSection>
          ) : null}

          <MSection
            header={offersThreadModes ? gt`Runs Go To` : gt`Destination`}
            footer={destinationFooter}
          >
            {offersThreadModes
              ? THREAD_MODES.map((mode) => (
                  <MCheckRow
                    key={mode}
                    title={m(THREAD_MODE_LABELS[mode])}
                    checked={draft.threadMode === mode}
                    disabled={saving}
                    onPress={() =>
                      mode === "new_thread"
                        ? setDraft((current) => ({
                            ...unbindDraftFromThread(current),
                            threadMode: mode,
                          }))
                        : setDraft((current) => ({ ...current, threadMode: mode }))
                    }
                  />
                ))
              : null}
            {!offersThreadModes || draft.threadMode !== "new_thread" ? (
              <MRow
                title={gt`Thread`}
                value={
                  draft.threadId !== null
                    ? destinationLabel
                    : draft.threadMode === "new_thread"
                      ? m(THREAD_MODE_LABELS.new_thread)
                      : gt`Started by the First Run`
                }
                {...(!isBotRoutine && {
                  disabled: !draft.projectId || !editable,
                  onPress: () => navigation.navigate("ScheduledTaskThread"),
                })}
              />
            ) : null}
          </MSection>

          {isBotRoutine ? null : starts}
        </View>
      </FormErrorReveal>
    </MGroupedScreen>
  );
}

function runAtDate(value: string): Date {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? new Date() : date;
}
