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
import { buildModelOptions } from "../../../../../lib/modelOptions";
import { withImplicitFastModeSelection } from "../../../../../lib/providerOptions";
import { useEnvironmentServerConfig } from "../../../../../state/entities";
import { useEnvironmentQuery } from "../../../../../state/query";
import { usePaginatedBranches } from "../../../../../state/queries";
import { serverEnvironment } from "../../../../../state/server";
import { readEnvironmentScope, useEnvironmentScope } from "../../../../../state/session";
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
import { useMatterBots } from "../../api/matterBots";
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
  gmailBindingChanged,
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
  const saved = useRef(false);

  const ownerKey = editor ? `${voiceOwnerKey}:${editor.environmentId}` : null;
  const [trigger, setTrigger] = useState<{
    readonly ownerKey: string | null;
    readonly draft: MatterTriggerDraft;
  } | null>(null);
  const routine = editor && "routine" in editor ? editor.routine : undefined;
  const originalTrigger = matterTriggerDraft(editor?.draft.task ?? routine ?? null);
  const triggerDraft = trigger?.ownerKey === ownerKey ? trigger.draft : originalTrigger;
  const triggerChanged = !sameMatterTriggerDraft(triggerDraft, originalTrigger);
  const dirty = hasChanges || triggerChanged || saving;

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
      (!dirty && gmailBindingChanged(editor.draft.task, linkedTask)));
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
    if (saved.current) {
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
      readDraft={() => {
        const current = readEditor();
        return current?.environmentId === editor.environmentId ? current.draft : null;
      }}
      saving={saving}
      setSaving={setSaving}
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
        saved.current = true;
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
  readonly readDraft: () => ScheduledTaskDraft | null;
  readonly saving: boolean;
  readonly setSaving: (saving: boolean) => void;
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
  const live = liveTask(draft.task?.id);
  const { routine } = props;
  const isBotRoutine =
    !!routine || draft.task?.botId != null || draft.task?.matterTrigger?.type === "gmail";
  const roster = useMatterBots();
  const bot = routine
    ? roster.bots.find(
        (entry) => entry.environmentId === environmentId && entry.bot.id === routine.botId,
      )?.bot
    : null;
  const targetId = routine ? environmentId : null;
  const { synced } = useEnvironmentShellReadiness(targetId);
  const removed = useShellRemovedThread(targetId, routine?.threadId ?? null);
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
    draft.task !== null && live !== undefined && gmailBindingChanged(draft.task, live);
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
    saving ||
    dictationPending ||
    taskMissing ||
    !!duplicate ||
    !!unavailable ||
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

  const save = async () => {
    const current = props.readDraft();
    if (
      !current ||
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
      creationSource: current.task?.creationSource ?? "mobile",
      ...(isBotRoutine
        ? {
            matterTrigger: matterTriggerFromDraft(
              props.trigger,
              current.schedule.mode,
              current.projectId,
            ),
          }
        : {}),
    };
    submissionPending.current = true;
    props.setSaving(true);
    const result = await upsert({ environmentId, input });
    props.setSaving(false);
    if (result._tag === "Failure") {
      submissionPending.current = false;
      if (!isAtomCommandInterrupted(result)) {
        errorHaptic();
        Dialog.alert(gt`Could Not Save Task`, String(squashAtomCommandFailure(result)));
      }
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
      {isBotRoutine ? (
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
              ...(webhookDenial === undefined || draft.schedule.mode === "webhook"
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
          bindingChanged ||
          environmentUnavailable ||
          !canOperate ||
          duplicate ||
          unavailable ? (
            <MSection>
              {duplicate ? (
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
                  draft.threadId === null && draft.threadMode !== "new_thread"
                    ? gt`Started by the First Run`
                    : destinationLabel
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
