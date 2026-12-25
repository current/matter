import { shortMachineNames } from "@t3tools/client-runtime/matter/host-label";
import type { NativeStackHeaderItem } from "@react-navigation/native-stack";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import type { MatterTask, MatterTaskStatus, MatterTaskThreadRef } from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react-native";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { AccessibilityInfo, Pressable, StyleSheet, View } from "react-native";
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
} from "../../tasks/matterTasksList";
import { matterTasksActions, useMachineTasks } from "../api/matterTasks";
import { useMatterNavigation } from "../navigation/matterRoutes";
import { useOpenChat } from "../navigation/useOpenChat";
import { errorHaptic, tapHaptic } from "../ui/haptics";
import { MSkeletonSection } from "../ui/MSkeleton";
import { MButton } from "../ui/MButton";
import { MEmptyState } from "../ui/MEmptyState";
import { MSection } from "../ui/MList";
import { MText } from "../ui/MText";
import { MatterColors, MatterSpace, useMatterTint, useUnderBarReach } from "../ui/tokens";
import type { MatterTasksStackParamList } from "./routes";
import { MachineNotes } from "./MachineNotes";
import { MachinesAway, useMachinesReach } from "./MachinesAway";
import { SectionHeader } from "../ui/SectionHeader";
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
  const barReach = useUnderBarReach();
  const m = useMessages();
  const navigation = useMatterNavigation<MatterTasksStackParamList>();
  const openChat = useOpenChat();
  const reduceMotion = useReducedMotion();
  const tasks = useMachineTasks();
  const reach = useMachinesReach();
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
  const machineNames = shortMachineNames(tasks.sources);
  const environmentLabel = (entry: MatterTaskEntry) =>
    several ? (machineNames.get(entry.environmentId) ?? null) : null;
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
          // The note under the lists already says why; a refusal needs no alert to dismiss.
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

  const loadingRows = <MSkeletonSection rows={5} face={{ size: 24, radius: 12 }} />;
  const empty = (() => {
    if (tasks.connectedCount === 0 && tasks.entries.length === 0) {
      return (
        <MachinesAway
          none={gt`Connect one to see your tasks.`}
          offline={gt`It may be asleep. Your tasks are safe there.`}
          loading={loadingRows}
        />
      );
    }
    if (tasks.unsupported) {
      return (
        <MEmptyState
          page
          symbol="checklist"
          title={gt`Tasks Aren’t Available`}
          description={gt`Your connected machines don’t keep tasks yet. Update Matter on your machine.`}
        />
      );
    }
    if ((!tasks.loaded || tasks.settling) && tasks.entries.length === 0) {
      return loadingRows;
    }
    if (tasks.entries.length === 0 && tasks.errors.length > 0) {
      return (
        <MEmptyState
          page
          symbol="exclamationmark.triangle"
          title={gt`Couldn’t Load Tasks`}
          description={[
            ...tasks.errors.map(({ environment, message }) =>
              tasks.errors.length > 1 || reach.note !== null || several
                ? gt`${{ machine: environment.label }}: ${{ message }}`
                : message,
            ),
            ...(reach.note === null ? [] : [reach.note]),
          ].join("\n")}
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
          title={
            reach.note === null
              ? gt`No Tasks`
              : gt`No Tasks on ${{ machines: reach.connectedNames }}`
          }
          // The bar's + adds one, as in Reminders; a button here would sit under the tab bar.
          description={
            reach.note ?? gt`Capture something to do, then hand it to an agent when you’re ready.`
          }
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
      style={[styles.screen, barReach.frame]}
      contentContainerStyle={[styles.content, barReach.content]}
    >
      {empty ?? (
        <>
          {sections.map((section) => {
            const folded = section.id === "done" && !showDone;
            const rowLayout = reduceMotion ? undefined : TASK_ROW_LAYOUT;
            return (
              <Animated.View key={section.id} layout={rowLayout}>
                <SectionHeader
                  title={taskSectionTitle(section.id, m)}
                  count={section.entries.length}
                  needs={section.id === "awaiting"}
                  trailing={
                    section.id === "done" ? (
                      <FoldButton
                        folded={folded}
                        onToggle={() => setShowDone((current) => !current)}
                      />
                    ) : null
                  }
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
          <Animated.View layout={reduceMotion ? undefined : TASK_ROW_LAYOUT}>
            <MachineNotes notes={notes} />
          </Animated.View>
        </>
      )}
      <View style={{ height: FLOATING_NAV_CLEARANCE }} />
    </NativeScrollView>
  );
}

/** Done's fold, as the Mac shows and hides completed tasks. */
function FoldButton(props: { readonly folded: boolean; readonly onToggle: () => void }) {
  const gt = useGT();
  const tint = useMatterTint();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={props.folded ? gt`Show Finished Tasks` : gt`Hide Finished Tasks`}
      hitSlop={12}
      onPress={props.onToggle}
      style={({ pressed }) => ({ opacity: pressed ? 0.5 : 1 })}
    >
      <MText variant="subheadline" weight="500" style={{ color: tint }}>
        {props.folded
          ? gt({ context: "unfold a list section" })`Show`
          : gt({ context: "fold a list section" })`Hide`}
      </MText>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: MatterColors.groupedBackground },
  content: { paddingTop: 8, paddingBottom: 24 },
});
