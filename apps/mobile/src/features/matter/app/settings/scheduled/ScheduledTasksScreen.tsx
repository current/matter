import { runScheduledTaskOnce } from "../../../runScheduledTaskOnce";
import { commandErrorText } from "@t3tools/client-runtime/matter/command-error";
import { plainErrorText } from "@t3tools/client-runtime/matter/plain-error";
import { useAtomValue } from "@effect/atom-react";
import type { MenuAction } from "@react-native-menu/menu";
import { useFocusEffect } from "@react-navigation/native";
import type { NativeStackHeaderItem } from "@react-navigation/native-stack";
import {
  isAtomCommandOutcomeUnknown,
  squashAtomCommandFailure,
  type AtomCommandResult,
} from "@t3tools/client-runtime/state/runtime";
import { webhookAddress } from "@t3tools/client-runtime/webhook-address";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import type { ProjectId } from "@t3tools/contracts/baseSchemas";
import { scheduledTaskThreadMode, type ScheduledTask } from "@t3tools/contracts/scheduledTask";
import { resolveEnvironmentMachineKind } from "@t3tools/contracts/server";
import type { SFSymbol } from "expo-symbols";
import { useGT, useLocale, useMessages } from "gt-react-native";
import { useEffectEvent, useLayoutEffect, useState } from "react";
import {
  AccessibilityInfo,
  AppState,
  Pressable,
  PlatformColor,
  StyleSheet,
  useColorScheme,
  View,
} from "react-native";

import { ENVIRONMENT_MACHINE_SYMBOLS } from "../../../../../components/EnvironmentMachineSymbol";
import * as Dialog from "../../../../../components/ui/Dialog";
import { tryCopyTextWithHaptic } from "../../../../../lib/copyTextWithHaptic";
import { appAtomRegistry } from "../../../../../state/atom-registry";
import { useEnvironmentQuery } from "../../../../../state/query";
import { serverEnvironment } from "../../../../../state/server";
import {
  readEnvironmentScope,
  useEnvironmentSessionId,
  usePreparedConnection,
} from "../../../../../state/session";
import { useAtomCommand } from "../../../../../state/use-atom-command";
import { hasCloudPublicConfig } from "../../../../cloud/publicConfig";
import { useScheduledTaskEditor } from "../../../../settings/scheduled-task-editor";
import { editDraft } from "../../../../settings/scheduledTaskDraft";
import { formatNextScheduledTaskRun } from "../../../../settings/scheduledTaskPresentation";
import {
  useSettingsEnvironmentFilter,
  type SettingsTarget,
} from "../../../../settings/settings-environment-filter";
import { settingsTargetsForProject } from "../../../../settings/settings-environment-filter.logic";
import { useMatterNavigation } from "../../navigation/matterRoutes";
import { useOpenChat } from "../../navigation/useOpenChat";
import { MachineNotes } from "../../tasks/MachineNotes";
import { MachinesAway, useMachinesReach } from "../../tasks/MachinesAway";
import { AccessibleMenuView } from "../../ui/AccessibleMenuView";
import { errorHaptic, successHaptic, tapHaptic } from "../../ui/haptics";
import { noteMenusShut, useFilterGlyph } from "../../ui/filterGlyph";
import { MButton } from "../../ui/MButton";
import { MEmptyState } from "../../ui/MEmptyState";
import { MRow, MSection } from "../../ui/MList";
import { MGroupedScreen } from "../../ui/MScreen";
import { MSkeletonSection } from "../../ui/MSkeleton";
import { MSymbol } from "../../ui/MSymbol";
import { MText } from "../../ui/MText";
import { MatterSpace, useMatterTint } from "../../ui/tokens";
import { MNoteRow } from "../kit/MSettingsRows";
import type { MatterSettingsStackParamList } from "../MatterSettingsTab";
import { currentInputTarget } from "./RoutineInputsSection";
import { hasRoutineInputs, routineChanged } from "./routineInputs";
import { describeSchedule, scheduledRoutineStatus, scheduledRunState } from "./scheduledTaskFormat";

const PRESSED = PlatformColor("systemGray4");

const SCHEDULE_SYMBOL: Record<ScheduledTask["schedule"]["type"], SFSymbol> = {
  fixed_time: "clock",
  once: "calendar",
  interval: "arrow.clockwise",
  webhook: "bolt.horizontal",
};

type TaskAction = "edit" | "thread" | "run" | "toggle" | "copy" | "rotate" | "delete";

/** Every connected machine's scheduled tasks, filtered by the bar's machine and project menu. */
export function ScheduledTasksScreen() {
  const gt = useGT();
  const navigation = useMatterNavigation<MatterSettingsStackParamList>();
  const [now, setNow] = useState(Date.now);
  useFocusEffect(() => {
    const updateNow = () => setNow(Date.now());
    updateNow();
    const timer = setInterval(updateNow, 60_000);
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") updateNow();
    });
    return () => {
      clearInterval(timer);
      subscription.remove();
    };
  });
  const {
    availableTargets,
    selectedTargets,
    selectedIds,
    selectAll,
    toggleEnvironment,
    selectableProjectGroups,
    selectedProjectKey,
    selectProject,
    projectGroups,
  } = useSettingsEnvironmentFilter();
  const selectedGroup = projectGroups.find((group) => group.key === selectedProjectKey);
  const visibleEnvironments = settingsTargetsForProject(
    selectedTargets,
    selectedProjectKey === null ? null : selectedGroup,
  );
  const reach = useMachinesReach();
  const { startEditor, draftForEnvironment } = useScheduledTaskEditor();
  const newTask = (target: SettingsTarget | undefined) => {
    if (!target) return;
    startEditor({
      environmentId: target.environmentId,
      environmentLabel: target.label,
      draft: draftForEnvironment(target.environmentId),
    });
    navigation.navigate("ScheduledTaskSheet", {
      screen: "ScheduledTask",
      params: { environmentId: target.environmentId },
    });
  };
  const editTask = (target: SettingsTarget, task: ScheduledTask) => {
    startEditor({
      environmentId: target.environmentId,
      environmentLabel: target.label,
      draft: editDraft(task),
    });
    navigation.navigate("ScheduledTaskSheet", {
      screen: "ScheduledTask",
      params: { environmentId: target.environmentId, taskId: task.id },
    });
  };

  const showMachines = availableTargets.length > 1;
  const showProjects = selectableProjectGroups.length > 0;
  const filtered = selectedIds !== null || selectedProjectKey !== null;
  const { glyph, hold } = useFilterGlyph(filtered);
  const firstVisible = visibleEnvironments[0];
  const hasVisible = firstVisible !== undefined;
  const onNewTask = useEffectEvent(() => newTask(firstVisible));
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the filter menu and New Scheduled Task are native bar items, set through the navigator's options
  useLayoutEffect(() => {
    navigation.setOptions({
      unstable_headerRightItems: (): NativeStackHeaderItem[] => [
        ...(showMachines || showProjects
          ? [
              {
                type: "menu" as const,
                label: gt`Filter`,
                icon: { type: "sfSymbol" as const, name: glyph },
                menu: {
                  title: gt`Show Tasks From`,
                  items: [
                    ...(showMachines
                      ? [
                          {
                            type: "submenu" as const,
                            label: gt`Machines`,
                            inline: true,
                            items: [
                              {
                                type: "action" as const,
                                label: gt`All Machines`,
                                state: selectedIds === null ? ("on" as const) : ("off" as const),
                                onPress: () => {
                                  noteMenusShut();
                                  selectAll();
                                },
                              },
                              ...availableTargets.map((entry) => ({
                                type: "action" as const,
                                label: entry.label,
                                subtitle: entry.displayUrl ?? undefined,
                                icon: {
                                  type: "sfSymbol" as const,
                                  name: ENVIRONMENT_MACHINE_SYMBOLS[
                                    resolveEnvironmentMachineKind(entry.serverConfig)
                                  ],
                                },
                                state:
                                  selectedIds !== null && selectedIds.has(entry.environmentId)
                                    ? ("on" as const)
                                    : ("off" as const),
                                keepsMenuPresented: true,
                                onPress: () => {
                                  hold();
                                  toggleEnvironment(entry.environmentId);
                                },
                              })),
                            ],
                          },
                        ]
                      : []),
                    ...(showProjects
                      ? [
                          {
                            type: "submenu" as const,
                            label: gt`Project`,
                            inline: true,
                            items: [
                              {
                                type: "action" as const,
                                label: gt`All Projects`,
                                state:
                                  selectedProjectKey === null ? ("on" as const) : ("off" as const),
                                onPress: () => {
                                  noteMenusShut();
                                  selectProject(null);
                                },
                              },
                              ...selectableProjectGroups.map((group) => ({
                                type: "action" as const,
                                label: group.label,
                                subtitle: group.archived ? gt`Archived` : undefined,
                                state:
                                  selectedProjectKey === group.key
                                    ? ("on" as const)
                                    : ("off" as const),
                                onPress: () => {
                                  noteMenusShut();
                                  selectProject(group.key);
                                },
                              })),
                            ],
                          },
                        ]
                      : []),
                  ],
                },
              },
            ]
          : []),
        {
          type: "button" as const,
          label: gt`New Scheduled Task`,
          icon: { type: "sfSymbol" as const, name: "plus" },
          disabled: !hasVisible,
          onPress: () => onNewTask(),
        },
      ],
    });
  }, [
    navigation,
    gt,
    showMachines,
    showProjects,
    glyph,
    hold,
    availableTargets,
    selectedIds,
    selectAll,
    toggleEnvironment,
    selectableProjectGroups,
    selectedProjectKey,
    selectProject,
    hasVisible,
  ]);

  if (reach.connected.length === 0) {
    return (
      <MGroupedScreen>
        <MachinesAway
          none={gt`Connect a machine to view and create scheduled tasks.`}
          offline={gt`It may be asleep. Its scheduled tasks come back when it is on.`}
          loading={<MSkeletonSection rows={4} />}
        />
      </MGroupedScreen>
    );
  }
  if (availableTargets.length === 0) {
    return (
      <MGroupedScreen>
        <MSkeletonSection rows={4} />
      </MGroupedScreen>
    );
  }
  if (visibleEnvironments.length === 0) {
    return (
      <MGroupedScreen>
        <MEmptyState
          page
          symbol="line.3.horizontal.decrease.circle"
          title={gt`No Matching Machines`}
          description={
            reach.note ?? gt`No machines match this filter. Change it in the filter menu.`
          }
        />
      </MGroupedScreen>
    );
  }
  return (
    <MGroupedScreen>
      {visibleEnvironments.map((environment) => (
        <EnvironmentTasks
          key={environment.environmentId}
          environment={environment}
          now={now}
          showHeader={showMachines}
          alone={visibleEnvironments.length === 1}
          projectIds={
            selectedProjectKey === null
              ? null
              : (selectedGroup?.members
                  .filter((member) => member.project.environmentId === environment.environmentId)
                  .map((member) => member.project.id) ?? [])
          }
          onNew={() => newTask(environment)}
          onEdit={(task) => editTask(environment, task)}
        />
      ))}
      {/* Under the lists: a machine that drops out must not move the rows. */}
      {filtered || reach.note === null ? null : (
        <MachineNotes notes={[{ key: "away", text: reach.note }]} />
      )}
    </MGroupedScreen>
  );
}

function EnvironmentTasks(props: {
  readonly environment: SettingsTarget;
  readonly now: number;
  readonly showHeader: boolean;
  readonly alone: boolean;
  readonly projectIds: readonly ProjectId[] | null;
  readonly onNew: () => void;
  readonly onEdit: (task: ScheduledTask) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const locale = useLocale();
  const openChat = useOpenChat();
  const environmentId = props.environment.environmentId;
  const tasks = useEnvironmentQuery(
    serverEnvironment.scheduledTasksLive({ environmentId, input: {} }),
  );
  const visibleTasks = tasks.data?.tasks.filter(
    (task) => props.projectIds === null || props.projectIds.includes(task.projectId),
  );
  const canOperate = useAtomValue(
    serverEnvironment.upsertScheduledTask.permissionAtom(environmentId),
  );
  const setEnabled = useAtomCommand(serverEnvironment.setScheduledTaskEnabled, {
    label: "scheduled task enabled",
    reportFailure: false,
  });
  const runNow = useAtomCommand(serverEnvironment.runScheduledTaskNow, {
    label: "scheduled task run",
    reportFailure: false,
  });
  const remove = useAtomCommand(serverEnvironment.deleteScheduledTask, {
    label: "scheduled task delete",
    reportFailure: false,
  });
  const rotate = useAtomCommand(serverEnvironment.rotateScheduledTaskWebhookToken, {
    label: "scheduled task rotate webhook token",
    reportFailure: false,
  });
  const navigation = useMatterNavigation();
  const sessionId = useEnvironmentSessionId(environmentId);
  const inputPermission = useAtomValue(
    serverEnvironment.upsertScheduledTaskWithInputs.permissionAtom(environmentId),
  );
  const preparedConnection = usePreparedConnection(environmentId);
  const httpBaseUrl =
    preparedConnection._tag === "Some" ? preparedConnection.value.httpBaseUrl : null;

  const [starting, setStarting] = useState<ReadonlySet<string>>(new Set());

  const report = (
    task: ScheduledTask,
    title: string,
    result: AtomCommandResult<unknown, unknown>,
  ) => {
    if (result._tag === "Success") return true;
    errorHaptic();
    // A lost answer is not a failure: the machine may have done it.
    if (isAtomCommandOutcomeUnknown(result)) {
      Dialog.alert(task.title, commandErrorText(props.environment.label, result, m));
    } else {
      Dialog.alert(title, plainErrorText(squashAtomCommandFailure(result), m));
    }
    return false;
  };
  const operate = (run: () => Promise<boolean>) => {
    if (!readEnvironmentScope(environmentId, AuthOrchestrationOperateScope)) return;
    void run();
  };

  const act = (task: ScheduledTask, action: TaskAction) => {
    if (action === "edit") return props.onEdit(task);
    if (action === "thread") {
      if (task.threadId !== null) openChat({ environmentId, threadId: String(task.threadId) });
      return;
    }
    if (action === "copy") {
      const resolved =
        task.schedule.type === "webhook" && task.webhook
          ? webhookAddress(task.webhook, httpBaseUrl, hasCloudPublicConfig(), m)
          : null;
      if (resolved?.copyable) void tryCopyTextWithHaptic(resolved.address);
      return;
    }
    if (action === "run" && task.botId) {
      if (!navigation.isFocused()) return;
      const snapshot = appAtomRegistry.get(
        serverEnvironment.scheduledTasksLive({ environmentId, input: {} }),
      );
      const current =
        snapshot._tag === "Success" ? snapshot.value.tasks.find((row) => row.id === task.id) : null;
      if (
        !current ||
        routineChanged(task, current) ||
        (hasRoutineInputs(task) &&
          (task.matterInputs?.invalid ||
            !sessionId ||
            !httpBaseUrl ||
            !currentInputTarget(
              { environmentId, botId: task.botId, sessionId, origin: httpBaseUrl },
              true,
            )))
      ) {
        Dialog.alert(
          gt`Could Not Run Task`,
          gt`Reopen the routine to check its saved inputs and connection.`,
        );
        return;
      }
    }
    if (action === "run")
      return operate(async () => {
        const failure =
          task.matterTrigger?.type === "gmail" ? gt`Could Not Check Gmail` : gt`Could Not Run Task`;
        tapHaptic();
        setStarting((current) => new Set(current).add(task.id));
        const result = await runScheduledTaskOnce(runNow, environmentId, task.id);
        setStarting((current) => {
          const next = new Set(current);
          next.delete(task.id);
          return next;
        });
        if (!report(task, failure, result) || result._tag !== "Success") return false;
        const ran = result.value.task;
        const state = scheduledRunState(ran, m);
        if (state?.status === "failed") {
          errorHaptic();
          Dialog.alert(failure, plainErrorText(ran.lastRunError ?? state.word, m));
          return false;
        }
        successHaptic();
        AccessibilityInfo.announceForAccessibility(
          [ran.title, state?.word ?? gt`Check succeeded`].join(", "),
        );
        return true;
      });
    if (action === "toggle")
      return operate(async () =>
        report(
          task,
          gt`Could Not Update Task`,
          await setEnabled({ environmentId, input: { id: task.id, enabled: !task.enabled } }),
        ),
      );
    if (action === "rotate")
      return Dialog.confirm({
        title: gt`Rotate URL?`,
        message: gt`The current URL stops working immediately.`,
        confirmText: gt({ context: "verb, replace the webhook URL" })`Rotate`,
        destructive: true,
        onConfirm: () =>
          operate(async () =>
            report(
              task,
              gt`Could Not Rotate URL`,
              await rotate({ environmentId, input: { id: task.id } }),
            ),
          ),
      });
    Dialog.confirm({
      title: gt`Delete Task?`,
      message: task.title,
      confirmText: gt`Delete`,
      destructive: true,
      onConfirm: () =>
        operate(async () =>
          report(
            task,
            gt`Could Not Delete Task`,
            await remove({ environmentId, input: { id: task.id } }),
          ),
        ),
    });
  };

  const summaryLine = (task: ScheduledTask) => {
    const schedule = describeSchedule(task, tasks.data?.timeZone, m, locale);
    if (task.botId) return schedule;
    if (!task.enabled) return gt`${{ schedule }} · Paused`;
    if (task.matterTrigger?.type === "gmail" && task.nextRunAt) {
      const time = new Date(task.nextRunAt).toLocaleString([], {
        month: "short",
        day: "numeric",
        hour: "numeric",
        minute: "2-digit",
      });
      return gt`${{ schedule }} · Next check ${{ time }}`;
    }
    return task.nextRunAt
      ? gt`${{ schedule }} · ${{ nextRun: formatNextScheduledTaskRun(task.nextRunAt, props.now, m) }}`
      : schedule;
  };

  if (props.alone && tasks.error && !tasks.data) {
    return (
      <MEmptyState
        page
        symbol="exclamationmark.triangle"
        title={gt`Couldn’t Load Scheduled Tasks`}
        description={plainErrorText(tasks.error, m)}
      >
        <MButton
          title={gt`Try Again`}
          size="small"
          variant="tinted"
          onPress={() => tasks.refresh()}
        />
      </MEmptyState>
    );
  }
  if (props.alone && !tasks.error && visibleTasks?.length === 0) {
    return (
      <MEmptyState
        page
        symbol="clock.badge"
        title={props.projectIds === null ? gt`No Scheduled Tasks` : gt`No Tasks in This Project`}
        description={gt`Scheduled tasks run a prompt on a timer or when a webhook arrives.`}
      >
        <MButton
          title={gt`New Scheduled Task`}
          icon="plus"
          size="small"
          variant="tinted"
          onPress={props.onNew}
        />
      </MEmptyState>
    );
  }

  return (
    <MSection
      header={props.showHeader ? props.environment.label : undefined}
      footer={
        !canOperate && tasks.data
          ? gt`This device can view scheduled tasks on this machine but can't change them.`
          : undefined
      }
    >
      {tasks.error ? (
        <MNoteRow symbol="exclamationmark.triangle.fill" tone="red">
          {plainErrorText(tasks.error, m)}
        </MNoteRow>
      ) : null}
      {!tasks.error && !tasks.data ? <MRow title={gt`Loading Tasks…`} accessory="spinner" /> : null}
      {!tasks.error && visibleTasks?.length === 0 ? (
        <MNoteRow>
          {props.projectIds === null ? gt`No scheduled tasks yet.` : gt`No tasks in this project.`}
        </MNoteRow>
      ) : null}
      {visibleTasks?.map((task) => (
        <TaskRow
          key={task.id}
          task={task}
          summary={summaryLine(task)}
          starting={starting.has(task.id)}
          canOperate={canOperate}
          canRun={
            !hasRoutineInputs(task) ||
            (!!task.botId &&
              !task.matterInputs?.invalid &&
              !!sessionId &&
              !!httpBaseUrl &&
              tasks.isSuccess &&
              inputPermission &&
              props.environment.serverConfig.environment.capabilities.matterRoutineInputs === true)
          }
          canCopy={
            task.schedule.type === "webhook" &&
            task.webhook !== undefined &&
            webhookAddress(task.webhook, httpBaseUrl, hasCloudPublicConfig(), m).copyable
          }
          onAction={(action) => act(task, action)}
        />
      ))}
    </MSection>
  );
}

function TaskRow(props: {
  readonly task: ScheduledTask;
  readonly summary: string;
  /** Run Now was tapped and the machine has not answered yet. */
  readonly starting: boolean;
  readonly canOperate: boolean;
  readonly canRun: boolean;
  readonly canCopy: boolean;
  readonly onAction: (action: TaskAction) => void;
}) {
  const gt = useGT();
  const tint = useMatterTint();
  const scheme = useColorScheme();
  const { task } = props;
  const m = useMessages();
  const routine = scheduledRoutineStatus(task, m);
  // A bot's routine tells its last run in its own lines, once it has any.
  const lastRun = routine?.warning || routine?.activity ? null : scheduledRunState(task, m);
  const runLine = props.starting
    ? gt({ context: "a scheduled task was told to run now" })`Starting…`
    : lastRun?.status === "failed" && task.lastRunError
      ? null
      : (lastRun?.line ?? null);
  const webhook = task.schedule.type === "webhook";
  const gmail = task.matterTrigger?.type === "gmail";
  const locked = props.canOperate ? undefined : { disabled: true };
  const actions: MenuAction[] = [
    {
      id: "main",
      title: "",
      displayInline: true,
      subactions: [
        { id: "edit", title: gt`Edit`, image: "pencil" },
        ...(task.threadId !== null && scheduledTaskThreadMode(task) !== "new_thread"
          ? [{ id: "thread", title: gt`Open Chat`, image: "bubble.left.and.text.bubble.right" }]
          : []),
        ...(webhook || (gmail && !task.enabled)
          ? []
          : [
              {
                id: "run",
                title: gmail ? gt`Check Now` : gt`Run Now`,
                image: "play",
                attributes: props.canRun && !props.starting ? locked : { disabled: true },
              },
            ]),
        {
          id: "toggle",
          title: task.enabled ? gt`Pause` : gt`Resume`,
          image: task.enabled ? "pause" : "play.circle",
          attributes: locked,
        },
      ],
    },
    ...(webhook
      ? [
          {
            id: "webhook",
            title: "",
            displayInline: true,
            subactions: [
              {
                id: "copy",
                title: gt`Copy Webhook URL`,
                image: "doc.on.doc",
                attributes: props.canCopy ? undefined : { disabled: true },
              },
              {
                id: "rotate",
                title: gt`Rotate URL`,
                image: "arrow.triangle.2.circlepath",
                attributes: locked,
              },
            ],
          },
        ]
      : []),
    {
      id: "danger",
      title: "",
      displayInline: true,
      subactions: [
        {
          id: "delete",
          title: gt`Delete`,
          image: "trash",
          attributes: { destructive: true, ...locked },
        },
      ],
    },
  ];
  const onPressAction = ({ nativeEvent }: { nativeEvent: { event: string } }) => {
    const action = nativeEvent.event;
    if (action === "run" && !props.canRun) return;
    if (action === "run" && (routine?.confirmRun || hasRoutineInputs(task))) {
      return Dialog.confirm({
        title: gmail
          ? gt`Check “${{ title: task.title }}” now?`
          : gt`Run “${{ title: task.title }}” now?`,
        message: hasRoutineInputs(task)
          ? gt`This run will copy the saved versions into the bot’s main chat. Anyone who can read the chat can read the copies. The bot may repeat work it already started.`
          : gmail
            ? gt`Checking Gmail can start a new run. The bot may repeat work it already started.`
            : gt`The bot may have completed part of this task. A new run could repeat that work.`,
        confirmText: gmail ? gt`Check Now` : gt`Run Now`,
        onConfirm: () => props.onAction("run"),
      });
    }
    if (
      action === "edit" ||
      action === "thread" ||
      action === "run" ||
      action === "toggle" ||
      action === "copy" ||
      action === "rotate" ||
      action === "delete"
    )
      props.onAction(action);
  };
  const theme = scheme === "dark" ? "dark" : "light";

  return (
    <AccessibleMenuView
      actions={actions}
      themeVariant={theme}
      shouldOpenOnLongPress
      onPressAction={onPressAction}
    >
      <View style={styles.row}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={task.title}
          accessibilityValue={{
            text: [props.summary, runLine, routine?.warning, routine?.activity, routine?.next]
              .filter(Boolean)
              .join("\n"),
          }}
          accessibilityHint={gt`Opens the task. Touch and hold for more actions.`}
          onPress={() => props.onAction("edit")}
          style={({ pressed }) => [styles.main, pressed ? { backgroundColor: PRESSED } : null]}
        >
          <View style={styles.glyph}>
            <MSymbol
              name={gmail ? "envelope" : SCHEDULE_SYMBOL[task.schedule.type]}
              size={18}
              weight="medium"
              tintColor={task.enabled ? tint : undefined}
              color="tertiaryLabel"
            />
          </View>
          <View style={styles.text}>
            <MText color={task.enabled ? "label" : "secondaryLabel"}>{task.title}</MText>
            <MText variant="footnote" color="secondaryLabel">
              {props.summary}
            </MText>
            {runLine ? (
              <MText
                variant="footnote"
                color={
                  props.starting || lastRun?.status === "running"
                    ? "green"
                    : lastRun?.status === "failed"
                      ? "errorInk"
                      : "secondaryLabel"
                }
              >
                {runLine}
              </MText>
            ) : null}
            {routine?.warning ? (
              <MText variant="footnote" color="red">
                {routine.warning}
              </MText>
            ) : null}
            {routine?.activity ? (
              <MText variant="footnote" color="secondaryLabel">
                {routine.activity}
              </MText>
            ) : null}
            {routine?.next ? (
              <MText variant="footnote" color={task.blockedByPolicy ? "orange" : "secondaryLabel"}>
                {routine.next}
              </MText>
            ) : task.blockedByPolicy ? (
              <MText variant="footnote" color="orange">
                {task.blockedByPolicy}
              </MText>
            ) : null}
            {!routine && task.lastRunError ? (
              <MText variant="footnote" color="red" numberOfLines={3}>
                {gt`Last run failed: ${{ error: task.lastRunError }}`}
              </MText>
            ) : null}
          </View>
        </Pressable>
        <AccessibleMenuView
          actions={actions}
          themeVariant={theme}
          shouldOpenOnLongPress={false}
          isAnchoredToRight
          onPressAction={onPressAction}
        >
          <View
            accessible
            accessibilityRole="button"
            accessibilityLabel={gt`Actions for ${{ title: task.title }}`}
            style={styles.more}
          >
            <MSymbol name="ellipsis.circle" size={22} tintColor={tint} />
          </View>
        </AccessibleMenuView>
      </View>
    </AccessibleMenuView>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "stretch" },
  main: {
    flex: 1,
    minWidth: 0,
    minHeight: MatterSpace.rowMinHeight + 8,
    paddingLeft: 16,
    paddingRight: 4,
    paddingVertical: MatterSpace.rowVertical,
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
  },
  glyph: { width: 24, alignItems: "center", alignSelf: "flex-start", paddingTop: 1 },
  text: { flex: 1, minWidth: 0, gap: 2 },
  more: {
    width: MatterSpace.hit,
    flex: 1,
    marginRight: 6,
    alignItems: "center",
    justifyContent: "center",
  },
});
