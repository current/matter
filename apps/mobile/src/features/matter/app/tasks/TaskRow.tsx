import { MenuView, type MenuAction } from "@react-native-menu/menu";
import type { MatterTaskStatus } from "@t3tools/contracts";
import type { SFSymbol } from "expo-symbols";
import { useGT, useMessages } from "gt-react-native";
import { Fragment, memo, useEffect, useRef, useState } from "react";
import { PlatformColor, Pressable, StyleSheet, useColorScheme, View } from "react-native";
import ReanimatedSwipeable, {
  type SwipeableMethods,
} from "react-native-gesture-handler/ReanimatedSwipeable";
import Animated, {
  useAnimatedStyle,
  useReducedMotion,
  type SharedValue,
} from "react-native-reanimated";

import {
  MATTER_TASK_STATUS_OPTIONS,
  matterTaskDueLabel,
  matterTaskPriorityLabel,
  matterTaskPriorityMark,
  matterTaskRowDetail,
  type MatterLinkedThread,
  type MatterTaskEntry,
} from "../../tasks/matterTasksList";
import { useOrchestrateNeedsInk } from "../orchestrate/OrchestrateMark";
import { tapHaptic } from "../ui/haptics";
import { MChevron, useMatterRowTextEdge } from "../ui/MList";
import { MSymbol } from "../ui/MSymbol";
import { MText } from "../ui/MText";
import {
  MatterColors,
  tileFill,
  MatterSpace,
  useMatterGlyphScale,
  useMatterTint,
  type MatterColorName,
} from "../ui/tokens";
import { StateWords, type StateTone } from "./StateWords";
import { taskStatusTitle } from "./taskTitles";

const PRESSED = PlatformColor("systemGray4");
/** Mail's swipe tiles: wide enough for a symbol over a one-word label. */
const TILE_WIDTH = 74;
const CHECK_SIZE = 22;
const CHECK_PADDING_LEFT = 16;
const CHECK_PADDING_RIGHT = 12;

const AGENT_TONE: Readonly<Record<MatterLinkedThread["state"], StateTone>> = {
  needs: "needs",
  plan: "needs",
  failed: "failed",
  running: "running",
  done: "done",
  idle: "quiet",
};

// One swiped row at a time, as UITableView keeps it.
let openRow: SwipeableMethods | null = null;

/** Closes whichever row is swiped open, as a scroll does in Reminders. */
export function closeOpenTaskRow() {
  openRow?.close();
  openRow = null;
}

// UIKit draws these menus' symbols only when they come tinted, and the tint must be a plain
// colour: a PlatformColor stops the menu from building.
function menuIconTint(scheme: ReturnType<typeof useColorScheme>, tone: "label" | "red") {
  const dark = scheme === "dark";
  if (tone === "red") return dark ? "#FF453A" : "#FF3B30";
  return dark ? "#FFFFFF" : "#000000";
}

export type TaskRowAction =
  | "toggle"
  | "edit"
  | "thread"
  | "delete"
  /** A change was tried while the task's machine is offline. */
  | "offline"
  | { readonly status: MatterTaskStatus };

/**
 * A task as the Mac lists one: a ring to check it off, the title (struck through once done), then
 * its priority, due date, project and agent. Swipe right to finish, left to delete; touch and hold for the rest.
 */
type TaskRowProps = {
  readonly entry: MatterTaskEntry;
  /** Shown checked while a just-finished task lingers in its old place. */
  readonly checked: boolean;
  readonly awaiting: boolean;
  readonly linked: MatterLinkedThread | null;
  readonly projectTitle: string | null;
  readonly environmentLabel: string | null;
  /** Its machine isn't connected, so nothing about the task can change. */
  readonly readOnly: boolean;
  readonly today: Date;
  readonly onAction: (entry: MatterTaskEntry, checked: boolean, action: TaskRowAction) => void;
};

// Thread shells change while any agent streams; a row redraws only when its own chat's state does.
function sameRow(a: TaskRowProps, b: TaskRowProps) {
  return (Object.keys(a) as (keyof TaskRowProps)[]).every((key) =>
    key === "linked"
      ? a.linked?.state === b.linked?.state && a.linked?.label === b.linked?.label
      : a[key] === b[key],
  );
}

/** A bare "Done" beside a task that isn't would read as the task's own state. */
export function taskAgentLabel(linked: MatterLinkedThread, gt: ReturnType<typeof useGT>) {
  return linked.state === "done"
    ? gt({ context: "a task's agent thread ended its run" })`Agent finished`
    : linked.label;
}

export const TaskRow = memo(function TaskRow(props: TaskRowProps) {
  const gt = useGT();
  const m = useMessages();
  const tint = useMatterTint();
  const needsInk = useOrchestrateNeedsInk();
  const scale = useMatterGlyphScale();
  const scheme = useColorScheme();
  const swipeable = useRef<SwipeableMethods>(null);
  // Kept apart from `swipeable`, which React clears before an unmount's cleanup runs.
  const opened = useRef<SwipeableMethods | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a row that unmounts while open (completed, deleted, filtered) must not keep a stale open handle
  useEffect(() => {
    const row = opened;
    return () => {
      if (openRow !== null && openRow === row.current) openRow = null;
    };
  }, []);
  // The row stays highlighted while its menu is open, so the menu reads as this row's.
  const [menuOpen, setMenuOpen] = useState(false);
  const { task } = props.entry;
  const { linked } = props;
  const done = props.checked;
  const readOnly = props.readOnly;
  const muted = done || readOnly;
  const mark = matterTaskPriorityMark(task.priority);
  const detail = matterTaskRowDetail({
    due: matterTaskDueLabel(task, props.today, m),
    projectTitle: props.projectTitle,
    // A bare "Done" beside a task that isn't would read as the task's own state.
    linked: linked ? { ...linked, label: taskAgentLabel(linked, gt) } : null,
    environmentLabel: props.environmentLabel,
  });
  const checkSize = CHECK_SIZE * scale;
  const onTextLayout = useMatterRowTextEdge(CHECK_PADDING_LEFT + checkSize + CHECK_PADDING_RIGHT);
  const linkedRef = linked ? task.linkedThreadRef : null;
  // An awaiting task's agent waits on the user, so the row goes straight to its chat.
  const opensThread = props.awaiting && linkedRef !== null && !readOnly;
  const act = (action: TaskRowAction) => {
    swipeable.current?.close();
    props.onAction(props.entry, props.checked, action);
  };
  const toggle = () => {
    if (readOnly) return act("offline");
    if (!done) tapHaptic();
    act("toggle");
  };

  const menuIcon = (image: SFSymbol, tone: "label" | "red" = "label") => ({
    image,
    imageColor: menuIconTint(scheme, tone),
  });
  const actions: MenuAction[] = [
    {
      id: "open",
      title: "",
      displayInline: true,
      subactions: [
        ...(linkedRef
          ? [
              {
                id: "thread",
                title: gt`Open Chat`,
                ...menuIcon("bubble.left.and.text.bubble.right"),
              },
            ]
          : []),
        { id: "edit", title: gt`Show Details`, ...menuIcon("info.circle") },
      ],
    },
    ...(readOnly
      ? []
      : [
          {
            id: "state",
            title: "",
            displayInline: true,
            subactions: [
              {
                id: "toggle",
                title: done ? gt`Mark as Not Done` : gt`Mark as Done`,
                ...menuIcon(done ? "circle" : "checkmark.circle"),
              },
              {
                id: "move",
                title: gt({ context: "menu, move a task to another status" })`Move To`,
                ...menuIcon("arrow.right.circle"),
                subactions: MATTER_TASK_STATUS_OPTIONS.map((status) => ({
                  id: `status:${status}`,
                  title: taskStatusTitle(status, m),
                  state: status === task.status ? ("on" as const) : ("off" as const),
                })),
              },
            ],
          },
          {
            id: "danger",
            title: "",
            displayInline: true,
            subactions: [
              {
                id: "delete",
                title: gt({ context: "verb, delete a task" })`Delete`,
                ...menuIcon("trash", "red"),
                attributes: { destructive: true },
              },
            ],
          },
        ]),
  ];
  const onMenu = (id: string) => {
    if (id === "thread" || id === "edit") act(id);
    else if (readOnly) return;
    else if (id === "toggle" || id === "delete") act(id);
    else if (id.startsWith("status:")) act({ status: id.slice(7) as MatterTaskStatus });
  };

  const accessibilityLabel = [
    done ? gt({ context: "a finished task, read before its title" })`Completed` : null,
    task.title,
    mark ? gt`Priority: ${{ priority: matterTaskPriorityLabel(task.priority, m) }}` : null,
    ...detail.map((part) => part.text),
    readOnly ? gt`Machine not connected` : null,
  ]
    .filter(Boolean)
    .join(", ");

  const row = (
    <View style={[styles.row, menuOpen ? { backgroundColor: PRESSED } : null]}>
      {/* VoiceOver reaches this through the row's own Mark as Done action. */}
      <Pressable
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        onPress={toggle}
        style={({ pressed }) => [
          styles.check,
          { minWidth: CHECK_PADDING_LEFT + checkSize + CHECK_PADDING_RIGHT },
          pressed ? styles.checkPressed : null,
        ]}
      >
        <MSymbol
          name={done ? "checkmark.circle.fill" : readOnly ? "circle.dashed" : "circle"}
          size={checkSize}
          weight="light"
          tintColor={done ? tint : MatterColors.tertiaryLabel}
        />
      </Pressable>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={accessibilityLabel}
        accessibilityHint={
          opensThread
            ? gt`Opens the task’s chat. Touch and hold for more actions.`
            : gt`Shows the task’s details. Touch and hold for more actions.`
        }
        accessibilityActions={[
          ...(readOnly
            ? []
            : [{ name: "toggle", label: done ? gt`Mark as Not Done` : gt`Mark as Done` }]),
          ...(opensThread ? [{ name: "edit", label: gt`Show Details` }] : []),
          ...(linkedRef && !opensThread ? [{ name: "thread", label: gt`Open Chat` }] : []),
          ...(readOnly
            ? []
            : [{ name: "delete", label: gt({ context: "verb, delete a task" })`Delete` }]),
        ]}
        onAccessibilityAction={({ nativeEvent }) => {
          const name = nativeEvent.actionName;
          if (name === "edit" || name === "thread") act(name);
          else if (readOnly) return;
          else if (name === "toggle") toggle();
          else if (name === "delete") act(name);
        }}
        onPress={() => act(opensThread ? "thread" : "edit")}
        style={({ pressed }) => [styles.main, pressed ? { backgroundColor: PRESSED } : null]}
      >
        <View style={styles.text} onLayout={onTextLayout}>
          <MText color={muted ? "secondaryInk" : "label"} style={done ? styles.finished : null}>
            {task.title}
          </MText>
          {mark || detail.length > 0 ? (
            <MText variant="subheadline" color="secondaryInk">
              {mark ? (
                <MText
                  variant="subheadline"
                  weight="600"
                  color={!muted && task.priority === "high" ? "errorInk" : "secondaryInk"}
                  style={!muted && task.priority === "medium" ? { color: needsInk } : null}
                >
                  {mark}
                </MText>
              ) : null}
              {detail.map((part, index) => (
                <Fragment key={part.kind}>
                  {index === 0 && !mark ? null : "\u00a0· "}
                  {part.kind === "agent" && part.tone !== null && part.tone !== "overdue" ? (
                    <StateWords tone={muted ? "quiet" : AGENT_TONE[part.tone]}>
                      {part.text}
                    </StateWords>
                  ) : part.tone === "overdue" && !muted ? (
                    <MText variant="subheadline" color="errorInk">
                      {part.text}
                    </MText>
                  ) : (
                    part.text
                  )}
                </Fragment>
              ))}
            </MText>
          ) : null}
        </View>
        {opensThread ? <MChevron /> : null}
      </Pressable>
    </View>
  );

  const finish: SwipeTile = done
    ? {
        id: "toggle",
        label: gt({ context: "swipe action, reopen a finished task" })`Undo`,
        symbol: "arrow.uturn.backward",
        color: "gray",
      }
    : {
        id: "toggle",
        label: gt({ context: "swipe action, finish a task" })`Done`,
        symbol: "checkmark",
        color: "green",
      };
  const remove: SwipeTile = {
    id: "delete",
    label: gt({ context: "verb, delete a task" })`Delete`,
    symbol: "trash",
    color: "red",
  };

  return (
    <ReanimatedSwipeable
      ref={swipeable}
      enabled={!readOnly}
      friction={1}
      dragOffsetFromLeft={12}
      dragOffsetFromRight={-12}
      failOffsetY={[-12, 12]}
      leftThreshold={TILE_WIDTH / 2}
      rightThreshold={TILE_WIDTH / 2}
      overshootFriction={8}
      containerStyle={{ backgroundColor: MatterColors.groupedCell }}
      renderLeftActions={(progress) => (
        <SwipeTiles progress={progress} tiles={[finish]} onAction={(id) => onMenu(id)} />
      )}
      renderRightActions={(progress) => (
        <SwipeTiles progress={progress} tiles={[remove]} onAction={(id) => onMenu(id)} />
      )}
      onSwipeableWillOpen={() => {
        opened.current = swipeable.current;
        if (openRow && openRow !== opened.current) openRow.close();
        openRow = opened.current;
      }}
      onSwipeableClose={() => {
        if (openRow === opened.current) openRow = null;
      }}
    >
      <MenuView
        actions={actions}
        title={task.title}
        themeVariant={scheme === "dark" ? "dark" : "light"}
        shouldOpenOnLongPress
        onOpenMenu={() => setMenuOpen(true)}
        onCloseMenu={() => setMenuOpen(false)}
        onPressAction={({ nativeEvent }) => onMenu(nativeEvent.event)}
      >
        {row}
      </MenuView>
    </ReanimatedSwipeable>
  );
}, sameRow);

interface SwipeTile {
  readonly id: "toggle" | "delete";
  readonly label: string;
  readonly symbol: SFSymbol;
  readonly color: MatterColorName;
}

function SwipeTiles(props: {
  readonly progress: SharedValue<number>;
  readonly tiles: ReadonlyArray<SwipeTile>;
  readonly onAction: (id: SwipeTile["id"]) => void;
}) {
  const { progress } = props;
  const reduced = useReducedMotion();
  // Closed tiles sit behind the row; fade smoothly out near rest so nothing shows through.
  const shown = useAnimatedStyle(() => {
    const p = Math.max(0, progress.get());
    return { opacity: Math.min(1, p / 0.15) };
  });
  const contentStyle = useAnimatedStyle(() => {
    const p = Math.min(1, Math.max(0, progress.get()));
    return {
      opacity: p,
      transform: [{ scale: reduced ? 1 : 0.85 + 0.15 * p }],
    };
  });
  return (
    // Hidden from VoiceOver: the row offers the same actions as custom actions.
    <Animated.View
      style={[styles.tiles, shown]}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      {props.tiles.map((tile) => (
        <Pressable
          key={tile.id}
          accessibilityRole="button"
          accessibilityLabel={tile.label}
          onPress={() => props.onAction(tile.id)}
          style={({ pressed }) => [
            styles.tile,
            { backgroundColor: tileFill(MatterColors[tile.color]), opacity: pressed ? 0.8 : 1 },
          ]}
        >
          <Animated.View style={[styles.tileContent, contentStyle]}>
            <MSymbol name={tile.symbol} size={20} weight="medium" color="white" />
            <MText
              variant="footnote"
              weight="500"
              numberOfLines={1}
              maxFontSizeMultiplier={1.2}
              style={styles.tileLabel}
            >
              {tile.label}
            </MText>
          </Animated.View>
        </Pressable>
      ))}
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: "row",
    alignItems: "stretch",
    backgroundColor: MatterColors.groupedCell,
  },
  check: {
    paddingLeft: CHECK_PADDING_LEFT,
    paddingRight: CHECK_PADDING_RIGHT,
    paddingTop: 13,
    alignItems: "center",
  },
  checkPressed: { opacity: 0.5 },
  main: {
    flex: 1,
    minWidth: 0,
    minHeight: MatterSpace.rowMinHeight + 8,
    paddingRight: 16,
    paddingVertical: MatterSpace.rowVertical + 2,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  text: { flex: 1, minWidth: 0, gap: 2 },
  finished: {
    textDecorationLine: "line-through",
    textDecorationColor: MatterColors.tertiaryLabel,
  },
  tiles: { flexDirection: "row", alignItems: "stretch" },
  tile: {
    width: TILE_WIDTH,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 4,
  },
  tileContent: { alignItems: "center", justifyContent: "center", gap: 3 },
  tileLabel: { color: MatterColors.white },
});
