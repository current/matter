import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import type { MatterTaskStatus, MatterTaskThreadRef } from "@t3tools/contracts";
import type { MenuAction } from "@react-native-menu/menu";
import { useGT, useMessages } from "gt-react-native";
import { useEffect, useState } from "react";
import { AppState, Pressable, StyleSheet, useWindowDimensions, View } from "react-native";
import { GestureDetector, useNativeGesture } from "react-native-gesture-handler";
import type { SwipeableMethods } from "react-native-gesture-handler/ReanimatedSwipeable";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { SymbolView } from "../../../components/ui/AppSymbol";
import { AppText as Text } from "../../../components/ui/AppText";
import * as Dialog from "../../../components/ui/Dialog";
import { EmptyState } from "../../../components/ui/EmptyState";
import { ListSection } from "../../../components/ui/ListSection";
import { Menu } from "../../../components/ui/Menu";
import { RefreshControl } from "../../../components/ui/RefreshControl";
import { ScreenScrollView } from "../../../components/ui/ScreenScrollView";
import { cn } from "../../../lib/cn";
import { useUniwindTheme } from "../../../lib/useUniwindTheme";
import { NativeStackScreenOptions } from "../../../native/StackHeader";
import { useProjects, useThreadShells } from "../../../state/entities";
import { ThreadSwipeable } from "../../home/thread-swipe-actions";
import { withNativeGlassHeaderItem } from "../../layout/native-glass-header-items";
import { useOpenWorkspaceDetail } from "../../layout/useOpenWorkspaceDetail";
import { MatterTaskSheet, type MatterTaskSheetTarget } from "./MatterTaskSheet.matter";
import {
  awaitingTaskKeys,
  buildMatterTaskSections,
  describeMatterTaskError,
  indexThreadsForTasks,
  linkedTaskThread,
  MATTER_TASK_STATUS_OPTIONS,
  matterTaskDueLabel,
  matterTaskPriorityLabel,
  matterTaskPriorityMark,
  matterTaskRowDetail,
  matterTaskSectionTitle,
  matterTaskStatusLabel,
  type MatterLinkedThread,
  type MatterTaskDetailPart,
  type MatterTaskEntry,
} from "./matterTasksList";
import { matterTasksActions, useMatterTasks } from "./useMatterTasks";

const TONE_CLASS: Partial<Record<MatterTaskDetailPart["tone"] & string, string>> = {
  overdue: "text-danger-foreground",
  needs: "text-warning-foreground",
  plan: "text-warning-foreground",
  failed: "text-danger-foreground",
  running: "text-primary-text",
};

/** The local day, moved on when the app returns to the foreground on a later one. */
function useToday() {
  const [today, setToday] = useState(() => new Date());
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the tab stays mounted for days, so due labels follow the clock when the app comes back
  useEffect(() => {
    const subscription = AppState.addEventListener("change", (state) => {
      if (state !== "active") return;
      setToday((current) => {
        const now = new Date();
        return now.toDateString() === current.toDateString() ? current : now;
      });
    });
    return () => subscription.remove();
  }, []);
  return today;
}

/** The Tasks tab: Matter's to-do list from every connected server, Awaiting you first. */
export function MatterTasksScreen() {
  const gt = useGT();
  const m = useMessages();
  const insets = useSafeAreaInsets();
  const tasks = useMatterTasks();
  const threads = useThreadShells();
  const projects = useProjects();
  const openDetail = useOpenWorkspaceDetail();
  const [sheet, setSheet] = useState<MatterTaskSheetTarget | null>(null);
  const [showDone, setShowDone] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const scrollGesture = useNativeGesture();
  const [openSwipeable, setOpenSwipeable] = useState<SwipeableMethods | null>(null);
  const today = useToday();

  const threadsByKey = indexThreadsForTasks(threads);
  const sections = buildMatterTaskSections(tasks.entries, awaitingTaskKeys(tasks.entries, threads));
  const environmentLabel = (entry: MatterTaskEntry) =>
    tasks.sources.length > 1
      ? (tasks.sources.find((environment) => environment.environmentId === entry.environmentId)
          ?.label ?? null)
      : null;
  const projectOf = (entry: MatterTaskEntry): EnvironmentProject | null =>
    entry.task.projectId === null
      ? null
      : (projects.find(
          (project) =>
            project.environmentId === entry.environmentId && project.id === entry.task.projectId,
        ) ?? null);

  const saveFailed = (error: unknown) =>
    Dialog.alert(gt("Could not save the task"), describeMatterTaskError(error, m));
  const setStatus = (entry: MatterTaskEntry, status: MatterTaskStatus) => {
    if (status === entry.task.status) return;
    matterTasksActions.update(entry.environmentId, entry.task.id, { status }).catch(saveFailed);
  };
  const remove = (entry: MatterTaskEntry) =>
    matterTasksActions.remove(entry.environmentId, entry.task.id).catch(saveFailed);
  const openThread = (ref: MatterTaskThreadRef) =>
    openDetail({
      name: "Thread",
      params: { environmentId: ref.environmentId, threadId: ref.threadId },
    });
  const refresh = () => {
    setRefreshing(true);
    void tasks.refresh().finally(() => setRefreshing(false));
  };
  const canAdd = tasks.environments.length > 0;

  const header = (
    <NativeStackScreenOptions
      optionsVersion={[canAdd]}
      options={{
        unstable_headerRightItems: () =>
          canAdd
            ? [
                withNativeGlassHeaderItem({
                  type: "button",
                  axisBehavior: "horizontalOnly",
                  label: gt("New task"),
                  accessibilityLabel: gt("New task"),
                  icon: { type: "sfSymbol", name: "plus" },
                  onPress: () => setSheet({ kind: "new" }),
                }),
              ]
            : [],
      }}
    />
  );

  const body = (() => {
    if (tasks.connectedCount === 0 && tasks.entries.length === 0) {
      return (
        <EmptyState
          variant="plain"
          title={gt("No environment connected")}
          detail={gt("Connect an environment to see its tasks.")}
        />
      );
    }
    if (tasks.unsupported) {
      return (
        <EmptyState
          variant="plain"
          title={gt("Tasks aren't available")}
          detail={gt("Your connected servers don't keep tasks. Update Matter on your computer.")}
        />
      );
    }
    if (!tasks.loaded && tasks.entries.length === 0) return null;
    if (tasks.entries.length === 0 && tasks.errors.length > 0) {
      return (
        <EmptyState
          variant="plain"
          title={gt("Couldn't load tasks")}
          detail={tasks.errors[0]!.message}
          actionLabel={gt("Try again")}
          onAction={() => void tasks.refresh()}
        />
      );
    }
    if (tasks.entries.length === 0) {
      return (
        <EmptyState
          variant="plain"
          title={gt("No tasks")}
          detail={gt("Capture something to do, then hand it to an agent when you're ready.")}
          {...(canAdd
            ? { actionLabel: gt("New task"), onAction: () => setSheet({ kind: "new" }) }
            : {})}
        />
      );
    }
    return null;
  })();

  return (
    <>
      {header}
      {body ?? (
        <GestureDetector gesture={scrollGesture}>
          <ScreenScrollView
            contentInsetAdjustmentBehavior="automatic"
            contentContainerStyle={{ paddingBottom: insets.bottom + 96 }}
            onScrollBeginDrag={() => openSwipeable?.close()}
            refreshControl={
              <RefreshControl
                refreshing={refreshing}
                onRefresh={refresh}
                tintColorClassName="accent-icon"
              />
            }
          >
            <View className="w-full max-w-[720px] gap-6 self-center px-5 pt-3">
              {tasks.errors.map(({ environment, message }) => (
                <Text
                  key={environment.environmentId}
                  textRole="footnote"
                  className="px-2 text-danger-foreground"
                >
                  {tasks.sources.length > 1
                    ? gt("{server}: {message}", { server: environment.label, message })
                    : message}
                </Text>
              ))}
              {sections.map((section) => {
                const folded = section.id === "done" && !showDone;
                const title = matterTaskSectionTitle(section.id, m);
                return (
                  <ListSection
                    key={section.id}
                    title={gt("{section} · {count}", {
                      section: title,
                      count: section.entries.length,
                    })}
                    trailing={
                      section.id === "done" ? (
                        <Pressable
                          accessibilityRole="button"
                          accessibilityLabel={
                            showDone ? gt("Hide finished tasks") : gt("Show finished tasks")
                          }
                          hitSlop={8}
                          className="px-2 active:opacity-60"
                          onPress={() => setShowDone((current) => !current)}
                        >
                          <Text textRole="footnote" className="font-t3-medium text-primary-text">
                            {showDone
                              ? gt("Hide", { $context: "fold a list section" })
                              : gt("Show", { $context: "unfold a list section" })}
                          </Text>
                        </Pressable>
                      ) : undefined
                    }
                  >
                    {folded
                      ? null
                      : section.entries.map((entry, index) => (
                          <MatterTaskRow
                            key={entry.key}
                            entry={entry}
                            first={index === 0}
                            awaiting={section.id === "awaiting"}
                            linked={linkedTaskThread(entry.task, threadsByKey, m)}
                            projectTitle={projectOf(entry)?.title ?? null}
                            environmentLabel={environmentLabel(entry)}
                            today={today}
                            scrollGesture={scrollGesture}
                            onSwipeableWillOpen={(methods) => {
                              if (openSwipeable && openSwipeable !== methods) openSwipeable.close();
                              setOpenSwipeable(methods);
                            }}
                            onOpen={() => setSheet({ kind: "edit", key: entry.key })}
                            onOpenThread={openThread}
                            onSetStatus={(status) => setStatus(entry, status)}
                            onDelete={() => void remove(entry)}
                          />
                        ))}
                  </ListSection>
                );
              })}
            </View>
          </ScreenScrollView>
        </GestureDetector>
      )}
      {sheet === null ? null : (
        <MatterTaskSheet
          target={sheet}
          entries={tasks.entries}
          environments={tasks.environments}
          onOpenThread={openThread}
          onClose={() => setSheet(null)}
        />
      )}
    </>
  );
}

function MatterTaskRow(props: {
  readonly entry: MatterTaskEntry;
  readonly first: boolean;
  readonly awaiting: boolean;
  readonly linked: MatterLinkedThread | null;
  readonly projectTitle: string | null;
  readonly environmentLabel: string | null;
  readonly today: Date;
  readonly scrollGesture: ReturnType<typeof useNativeGesture>;
  readonly onSwipeableWillOpen: (methods: SwipeableMethods) => void;
  readonly onOpen: () => void;
  readonly onOpenThread: (ref: MatterTaskThreadRef) => void;
  readonly onSetStatus: (status: MatterTaskStatus) => void;
  readonly onDelete: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const { width, fontScale } = useWindowDimensions();
  const cardColor = useUniwindTheme()["--color-grouped-card"];
  const { task } = props.entry;
  const done = task.status === "done";
  const due = matterTaskDueLabel(task, props.today, m);
  const mark = matterTaskPriorityMark(task.priority);
  const detail = matterTaskRowDetail({
    due,
    projectTitle: props.projectTitle,
    linked: props.linked,
    environmentLabel: props.environmentLabel,
  });
  const checkSize = Math.round(22 * Math.min(Math.max(fontScale, 1), 1.8));
  const toggleDone = () => props.onSetStatus(done ? "todo" : "done");
  const linkedRef = props.linked ? task.linkedThreadRef : null;
  // An awaiting task's thread is waiting on the user, so the row goes straight there.
  const opensThread = props.awaiting && linkedRef !== null;
  const press = () => (opensThread && linkedRef ? props.onOpenThread(linkedRef) : props.onOpen());

  const actions: MenuAction[] = [
    ...(linkedRef ? [{ id: "thread", title: gt("Open thread"), image: "text.bubble" }] : []),
    { id: "open", title: gt("Edit task"), image: "pencil" },
    {
      id: "toggle",
      title: done ? gt("Mark as not done") : gt("Mark as done"),
      image: done ? "circle" : "checkmark.circle",
    },
    {
      id: "move",
      title: gt("Move to", { $context: "menu, move a task to another status" }),
      image: "arrow.right.circle",
      subactions: MATTER_TASK_STATUS_OPTIONS.map((status) => ({
        id: `status:${status}`,
        title: matterTaskStatusLabel(status, m),
        state: status === task.status ? ("on" as const) : ("off" as const),
      })),
    },
    {
      id: "delete",
      title: gt("Delete", { $context: "verb, delete a task" }),
      image: "trash",
      attributes: { destructive: true },
    },
  ];
  const onMenu = (id: string) => {
    if (id === "thread" && linkedRef) props.onOpenThread(linkedRef);
    else if (id === "open") props.onOpen();
    else if (id === "toggle") toggleDone();
    else if (id === "delete") props.onDelete();
    else if (id.startsWith("status:")) props.onSetStatus(id.slice(7) as MatterTaskStatus);
  };

  const row = (
    <View className="flex-row items-start bg-grouped-card">
      <Pressable
        accessibilityRole="checkbox"
        accessibilityLabel={task.title}
        accessibilityState={{ checked: done }}
        accessibilityHint={done ? gt("Marks the task as not done") : gt("Marks the task as done")}
        className="items-center justify-center py-3 pl-4 pr-3 active:opacity-60"
        hitSlop={4}
        onPress={toggleDone}
      >
        <SymbolView
          name={done ? "checkmark.circle.fill" : "circle"}
          size={checkSize}
          tintColorClassName={done ? "accent-primary-text" : "accent-chevron"}
          type="monochrome"
          weight="regular"
        />
      </Pressable>
      <Menu
        shouldOpenOnLongPress
        style={{ flex: 1, minWidth: 0 }}
        title={task.title}
        actions={actions}
        onPressAction={({ nativeEvent }) => onMenu(nativeEvent.event)}
      >
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={[
            task.title,
            ...detail.map((part) => part.text),
            mark
              ? gt("Priority: {priority}", { priority: matterTaskPriorityLabel(task.priority, m) })
              : null,
          ]
            .filter(Boolean)
            .join(", ")}
          accessibilityHint={opensThread ? gt("Opens the task's thread") : gt("Opens the task")}
          accessibilityActions={[
            { name: "activate" },
            {
              name: "toggle",
              label: done ? gt("Mark as not done") : gt("Mark as done"),
            },
            ...(opensThread ? [{ name: "edit", label: gt("Edit task") }] : []),
            ...(linkedRef && !opensThread ? [{ name: "thread", label: gt("Open thread") }] : []),
            { name: "delete", label: gt("Delete", { $context: "verb, delete a task" }) },
          ]}
          onAccessibilityAction={({ nativeEvent }) => {
            if (nativeEvent.actionName === "activate") press();
            else if (nativeEvent.actionName === "toggle") toggleDone();
            else if (nativeEvent.actionName === "edit") props.onOpen();
            else if (nativeEvent.actionName === "thread" && linkedRef)
              props.onOpenThread(linkedRef);
            else if (nativeEvent.actionName === "delete") props.onDelete();
          }}
          className={cn(
            "min-h-14 min-w-0 flex-1 flex-row items-center gap-2 py-3 pr-4 active:opacity-70",
            !props.first && "border-t border-separator",
          )}
          style={props.first ? undefined : { borderTopWidth: StyleSheet.hairlineWidth }}
          onPress={press}
        >
          <View className="min-w-0 flex-1 gap-0.5">
            <Text
              textRole="body"
              className={done ? "text-foreground-muted line-through" : "text-foreground"}
              numberOfLines={Math.min(4, Math.max(2, Math.round(2 * fontScale)))}
            >
              {/* A no-break space keeps the mark on the title's first line at any text size. */}
              {mark ? (
                <Text
                  className={cn(
                    "font-t3-bold",
                    done ? "text-foreground-muted" : "text-primary-text",
                  )}
                >{`${mark}\u00A0`}</Text>
              ) : null}
              {task.title}
            </Text>
            {detail.length > 0 ? (
              <Text textRole="footnote" className="text-foreground-muted" numberOfLines={2}>
                {detail.map((part, index) => (
                  <Text
                    key={part.kind}
                    className={done || part.tone === null ? undefined : TONE_CLASS[part.tone]}
                  >
                    {index === 0 ? part.text : ` · ${part.text}`}
                  </Text>
                ))}
              </Text>
            ) : null}
          </View>
          {opensThread ? (
            <SymbolView
              name="chevron.right"
              size={14}
              tintColorClassName="accent-chevron"
              type="monochrome"
              weight="semibold"
            />
          ) : null}
        </Pressable>
      </Menu>
    </View>
  );

  return (
    <ThreadSwipeable
      resetKey={`${props.entry.key}:${task.status}`}
      threadKey={props.entry.key}
      backgroundColor={cardColor}
      fullSwipeWidth={Math.min(width, 720) - 35}
      onDelete={props.onDelete}
      onSwipeableWillOpen={props.onSwipeableWillOpen}
      primaryAction={{
        accessibilityLabel: done
          ? gt("Mark {title} as not done", { title: task.title })
          : gt("Mark {title} as done", { title: task.title }),
        icon: done ? "arrow.uturn.backward" : "checkmark",
        label: done
          ? gt("Undo", { $context: "swipe action, reopen a finished task" })
          : gt("Done", { $context: "swipe action, finish a task" }),
        onPress: toggleDone,
      }}
      simultaneousWith={props.scrollGesture}
      threadTitle={task.title}
    >
      {() => row}
    </ThreadSwipeable>
  );
}
