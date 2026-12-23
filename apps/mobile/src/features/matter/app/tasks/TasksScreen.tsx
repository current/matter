import type { NativeStackHeaderItem } from "@react-navigation/native-stack";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import type { MatterTask, MatterTaskStatus, MatterTaskThreadRef } from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react-native";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { AccessibilityInfo, ActivityIndicator, Pressable, StyleSheet, View } from "react-native";
import Animated, {
  LinearTransition,
  ReduceMotion,
  useReducedMotion,
} from "react-native-reanimated";

import * as Dialog from "../../../../components/ui/Dialog";
import { RefreshControl } from "../../../../components/ui/RefreshControl";
import { useStableCallback } from "../../../../lib/useStableCallback";
import { NativeScrollView } from "../../../../native/NativeScrollViewMarker";
import { useProjects, useThreadShells } from "../../../../state/entities";
import {
  awaitingTaskKeys,
  buildMatterTaskSections,
  describeMatterTaskError,
  indexThreadsForTasks,
  linkedTaskThread,
  type MatterTaskEntry,
  type MatterTaskSectionId,
} from "../../tasks/matterTasksList";
import { matterTasksActions, useMachineTasks } from "../api/matterTasks";
import { useMatterNavigation, useMatterRootNavigation } from "../navigation/matterRoutes";
import { useOpenChat } from "../navigation/useOpenChat";
import { errorHaptic, tapHaptic } from "../ui/haptics";
import { MButton } from "../ui/MButton";
import { MEmptyState } from "../ui/MEmptyState";
import { MSection } from "../ui/MList";
import { MSymbol } from "../ui/MSymbol";
import { MText } from "../ui/MText";
import {
  MatterColors,
  MatterSpace,
  readableColumn,
  useMatterGlyphScale,
  useMatterTint,
  usePageMargins,
  useUnderBarReach,
} from "../ui/tokens";
import type { MatterTasksStackParamList } from "./routes";
import { MachineNotes } from "./MachineNotes";
import { closeOpenTaskRow, TaskRow, type TaskRowAction } from "./TaskRow";
import { useTasksToday } from "./useTasksToday";
import { taskSectionTitle } from "./taskTitles";

/** How long a just-finished task stays checked in its place before it moves to Done. */
const LINGER_MS = 900;
/** Room under the last row for the floating section nav. */
const FLOATING_NAV_CLEARANCE = 72;
/** Scoped critically damped spring for task row and section reordering. */
const TASK_ROW_LAYOUT = LinearTransition.springify()
  .duration(300)
  .dampingRatio(1)
  .reduceMotion(ReduceMotion.System);

/**
 * Matter's to-do list from every connected machine, merged: Awaiting you first (tasks whose
 * agent waits on you), then To do, In progress and In review, with Done folded at the end.
 */
export function TasksScreen() {
  const gt = useGT();
  const reach = useUnderBarReach();
  const m = useMessages();
  const navigation = useMatterNavigation<MatterTasksStackParamList>();
  const root = useMatterRootNavigation();
  const openChat = useOpenChat();
  const reduceMotion = useReducedMotion();
  const tasks = useMachineTasks();
  const threads = useThreadShells();
  const projects = useProjects();
  const today = useTasksToday();
  const [showDone, setShowDone] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  // Finished tasks keep their old place for a moment, checked, as Reminders does.
  // The whole task is kept, since finishing one also changes its order.
  const [lingering, setLingering] = useState<ReadonlyMap<string, MatterTask>>(new Map());
  const lingerTimers = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a pending linger must not set state after the screen unmounts
  useEffect(() => {
    const timers = lingerTimers.current;
    return () => timers.forEach((timer) => clearTimeout(timer));
  }, []);

  const entries = tasks.entries.map((entry) => {
    const previous = lingering.get(entry.key);
    return previous !== undefined && entry.task.status === "done"
      ? { ...entry, task: { ...entry.task, status: previous.status, order: previous.order } }
      : entry;
  });
  const threadsByKey = useMemo(() => indexThreadsForTasks(threads), [threads]);
  // A machine that drops keeps its last list on screen, so say whose list may be out of date.
  const offline = tasks.sources.filter((source) => source.connection.phase !== "connected");
  const offlineIds = new Set(offline.map((source) => source.environmentId));
  // An offline machine's chats can't be answered from here, so none of its tasks await you.
  const sections = buildMatterTaskSections(
    entries,
    awaitingTaskKeys(
      entries.filter((entry) => !offlineIds.has(entry.environmentId)),
      threads,
    ),
  );
  const several = tasks.sources.length > 1;
  const environmentLabel = (entry: MatterTaskEntry) =>
    several
      ? (tasks.sources.find((environment) => environment.environmentId === entry.environmentId)
          ?.label ?? null)
      : null;
  const projectsByKey = new Map<string, EnvironmentProject>(
    projects.map((project) => [`${project.environmentId}:${project.id}`, project]),
  );
  const projectOf = (entry: MatterTaskEntry): EnvironmentProject | null =>
    entry.task.projectId === null
      ? null
      : (projectsByKey.get(`${entry.environmentId}:${entry.task.projectId}`) ?? null);

  const canAdd = tasks.environments.length > 0;
  const newTask = useStableCallback(() => navigation.navigate("TaskSheet", { kind: "new" }));
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- New Task is a native bar item, set through the navigator's options
  useLayoutEffect(() => {
    navigation.setOptions({
      unstable_headerRightItems: (): NativeStackHeaderItem[] =>
        canAdd
          ? [
              {
                type: "button",
                label: gt`New Task`,
                icon: { type: "sfSymbol", name: "plus" },
                onPress: () => newTask(),
              },
            ]
          : [],
    });
  }, [navigation, gt, canAdd, newTask]);

  const saveFailed = (error: unknown) => {
    errorHaptic();
    Dialog.alert(gt`Couldn’t Save the Task`, describeMatterTaskError(error, m));
  };
  const setStatus = (entry: MatterTaskEntry, status: MatterTaskStatus) => {
    const current = tasks.entries.find((candidate) => candidate.key === entry.key)?.task;
    if (!current || status === current.status) return;
    if (status === "done") {
      AccessibilityInfo.announceForAccessibility(gt`Completed. Moved to Done.`);
      setLingering((map) => new Map(map).set(entry.key, current));
      clearTimeout(lingerTimers.current.get(entry.key));
      lingerTimers.current.set(
        entry.key,
        setTimeout(() => {
          lingerTimers.current.delete(entry.key);
          setLingering((map) => {
            const next = new Map(map);
            next.delete(entry.key);
            return next;
          });
        }, LINGER_MS),
      );
    }
    matterTasksActions.update(entry.environmentId, entry.task.id, { status }).catch((error) => {
      // A check-off that didn't save stops reading as done straight away.
      clearTimeout(lingerTimers.current.get(entry.key));
      lingerTimers.current.delete(entry.key);
      setLingering((map) => {
        if (!map.has(entry.key)) return map;
        const next = new Map(map);
        next.delete(entry.key);
        return next;
      });
      saveFailed(error);
    });
  };
  const openThread = (ref: MatterTaskThreadRef) =>
    openChat({ environmentId: ref.environmentId, threadId: ref.threadId });
  const onAction = useStableCallback(
    (entry: MatterTaskEntry, checked: boolean, action: TaskRowAction) => {
      if (typeof action === "object") return setStatus(entry, action.status);
      switch (action) {
        case "toggle":
          if (checked) {
            const previous = lingering.get(entry.key);
            if (previous !== undefined) {
              clearTimeout(lingerTimers.current.get(entry.key));
              lingerTimers.current.delete(entry.key);
              setLingering((map) => {
                const next = new Map(map);
                next.delete(entry.key);
                return next;
              });
              return setStatus(entry, previous.status);
            }
            return setStatus(entry, "todo");
          }
          return setStatus(entry, "done");
        case "edit":
          return navigation.navigate("TaskSheet", {
            kind: "edit",
            environmentId: entry.environmentId,
            taskId: entry.task.id,
          });
        case "thread":
          if (entry.task.linkedThreadRef) openThread(entry.task.linkedThreadRef);
          return;
        case "offline": {
          errorHaptic();
          const machine = tasks.sources.find(
            (source) => source.environmentId === entry.environmentId,
          )?.label;
          // The note above the list already says why; a refusal needs no alert to dismiss.
          AccessibilityInfo.announceForAccessibility(
            machine
              ? gt`${{ machine }} isn’t connected. Connect to it again to change this task.`
              : gt`This machine isn’t connected. Connect to it again to change this task.`,
          );
          return;
        }
        case "delete":
          tapHaptic();
          matterTasksActions.remove(entry.environmentId, entry.task.id).catch(saveFailed);
      }
    },
  );
  const refresh = () => {
    setRefreshing(true);
    void tasks.refresh().finally(() => setRefreshing(false));
  };

  const notes = [
    ...offline.map((source) => ({
      key: `offline:${source.environmentId}`,
      text: gt`${{ machine: source.label }} isn’t connected. Its tasks show as it last reported them and can’t be changed until it reconnects.`,
    })),
    ...tasks.errors
      .filter(({ environment }) => !offlineIds.has(environment.environmentId))
      .map(({ environment, message }) => ({
        key: environment.environmentId,
        text: several ? gt`${{ machine: environment.label }}: ${{ message }}` : message,
      })),
  ];

  const empty = (() => {
    if (tasks.connectedCount === 0 && tasks.entries.length === 0 && !tasks.settling) {
      return (
        <MEmptyState
          page
          symbol="desktopcomputer"
          title={gt`No Machines Connected`}
          description={gt`Tasks live on your machines. Connect to one to see them.`}
        >
          <MButton
            title={gt`Connect a Machine`}
            size="small"
            variant="tinted"
            onPress={() =>
              root.navigate("Main", {
                screen: "SettingsTab",
                params: { screen: "Machines", initial: false },
              })
            }
          />
        </MEmptyState>
      );
    }
    if (tasks.unsupported) {
      return (
        <MEmptyState
          page
          symbol="checklist"
          title={gt`Tasks Aren’t Available`}
          description={gt`Your connected machines don’t keep tasks yet. Update Matter on your computer.`}
        />
      );
    }
    if ((!tasks.loaded || tasks.settling) && tasks.entries.length === 0) {
      return (
        <View accessible accessibilityLabel={gt`Loading Tasks…`} style={styles.loading}>
          <ActivityIndicator color={MatterColors.secondaryLabel} />
        </View>
      );
    }
    if (tasks.entries.length === 0 && tasks.errors.length > 0) {
      return (
        <MEmptyState
          page
          symbol="exclamationmark.triangle"
          title={gt`Couldn’t Load Tasks`}
          description={tasks.errors[0]!.message}
        >
          <MButton variant="tinted" size="small" title={gt`Try Again`} onPress={refresh} />
        </MEmptyState>
      );
    }
    if (tasks.entries.length === 0) {
      return (
        <MEmptyState
          page
          symbol="checklist"
          title={gt`No Tasks`}
          // The bar's + adds one, as in Reminders; a button here would sit under the tab bar.
          description={gt`Capture something to do, then hand it to an agent when you’re ready.`}
        />
      );
    }
    return null;
  })();

  return (
    <NativeScrollView
      contentInsetAdjustmentBehavior="automatic"
      onScrollBeginDrag={closeOpenTaskRow}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} />}
      style={[styles.screen, reach.frame]}
      contentContainerStyle={[styles.content, reach.content]}
    >
      {empty ?? (
        <>
          <MachineNotes notes={notes} />
          {sections.map((section) => {
            const folded = section.id === "done" && !showDone;
            const rowLayout = reduceMotion ? undefined : TASK_ROW_LAYOUT;
            return (
              <Animated.View key={section.id} layout={rowLayout}>
                <SectionHeader
                  id={section.id}
                  title={taskSectionTitle(section.id, m)}
                  count={section.entries.length}
                  folded={section.id === "done" ? folded : null}
                  onToggleFold={() => {
                    setShowDone((current) => !current);
                  }}
                />
                {folded ? (
                  <View style={{ height: MatterSpace.sectionGap }} />
                ) : (
                  <MSection>
                    {section.entries.map((entry) => {
                      const checked = entry.task.status === "done" || lingering.has(entry.key);
                      return (
                        <Animated.View key={entry.key} layout={rowLayout}>
                          <TaskRow
                            entry={entry}
                            checked={checked}
                            awaiting={section.id === "awaiting"}
                            linked={linkedTaskThread(entry.task, threadsByKey, m)}
                            projectTitle={projectOf(entry)?.title ?? null}
                            environmentLabel={environmentLabel(entry)}
                            readOnly={offlineIds.has(entry.environmentId)}
                            today={today}
                            onAction={onAction}
                          />
                        </Animated.View>
                      );
                    })}
                  </MSection>
                )}
              </Animated.View>
            );
          })}
        </>
      )}
      <View style={{ height: FLOATING_NAV_CLEARANCE }} />
    </NativeScrollView>
  );
}

/** A section's name and count; Done's also folds it, as Reminders' Show Completed does. */
function SectionHeader(props: {
  readonly id: MatterTaskSectionId;
  readonly title: string;
  readonly count: number;
  readonly folded: boolean | null;
  readonly onToggleFold: () => void;
}) {
  const gt = useGT();
  const tint = useMatterTint();
  const margins = usePageMargins();
  const scale = useMatterGlyphScale();
  return (
    <View style={[styles.header, readableColumn(margins, 16)]}>
      {props.id === "awaiting" ? (
        <MSymbol name="exclamationmark.circle.fill" size={15 * scale} color="orange" />
      ) : null}
      <MText
        variant="subheadline"
        weight="600"
        color="secondaryLabel"
        accessibilityRole="header"
        style={styles.headerTitle}
      >
        {props.title}
        <MText variant="subheadline" color="secondaryLabel" tabular>
          {`  ${props.count}`}
        </MText>
      </MText>
      {props.folded === null ? null : (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={props.folded ? gt`Show Finished Tasks` : gt`Hide Finished Tasks`}
          hitSlop={12}
          onPress={props.onToggleFold}
          style={({ pressed }) => ({ opacity: pressed ? 0.5 : 1 })}
        >
          <MText variant="subheadline" weight="500" style={{ color: tint }}>
            {props.folded
              ? gt({ context: "unfold a list section" })`Show`
              : gt({ context: "fold a list section" })`Hide`}
          </MText>
        </Pressable>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: MatterColors.groupedBackground },
  content: { paddingTop: 8, paddingBottom: 24 },
  loading: { paddingVertical: 96, alignItems: "center" },
  header: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 16,
    paddingBottom: 7,
  },
  headerTitle: { flex: 1, minWidth: 0 },
});
