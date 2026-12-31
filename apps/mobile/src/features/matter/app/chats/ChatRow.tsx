import { ProjectFace, projectFaceRadius } from "../drawer/ProjectFace";
import type {
  EnvironmentProject,
  EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/models";
import type {
  MatterBotActivity,
  MatterBotAvatar as BotAvatar,
} from "@t3tools/contracts/matterNativeBots";
import { useGT } from "gt-react-native";
import { memo, useEffect, useRef, useState, type ReactNode } from "react";
import {
  PlatformColor,
  Pressable,
  StyleSheet,
  useColorScheme,
  View,
  type ColorValue,
} from "react-native";
import ReanimatedSwipeable, {
  type SwipeableMethods,
} from "react-native-gesture-handler/ReanimatedSwipeable";
import Animated, {
  runOnJS,
  useAnimatedReaction,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSpring,
  type SharedValue,
} from "react-native-reanimated";

import { MatterBotAvatar } from "../bots/avatar/MatterBotAvatar";
import { preloadChat } from "../navigation/useOpenChat";
import { AccessibleMenuView } from "../ui/AccessibleMenuView";
import { mediumHaptic } from "../ui/haptics";
import { MSkeletonGroup, MSkeletonRow } from "../ui/MSkeleton";
import { MSymbol } from "../ui/MSymbol";
import { MStateMark } from "../ui/MStateMark";
import { MText } from "../ui/MText";
import { MATTER_QUICK_SPRING } from "../ui/motion";
import { useSideStatusBar } from "../chat/ChatHeaderEdge";
import {
  MATTER_HAIRLINE,
  MatterColors,
  MatterRadius,
  tileFill,
  type PageMargins,
  useAccessibilityTextSize,
} from "../ui/tokens";
import {
  ChatRowLine,
  chatMark,
  ChatTitleMarks,
  hasTitleMarks,
  RowLine,
  useChatRowLabel,
  type RowState,
} from "./ChatRowLine";
import type { ChatRowActionSet, ChatRowState, ChatSwipeAction } from "./chatRowActions";
import { useChatRowTimeLabel } from "./chatRowTime";
import type { ChatsListEntry } from "./chatsTimeline";

export type ChatEntry = Extract<ChatsListEntry, { type: "chat" }>;

/** Mail's swipe tiles: wide enough for a symbol over a one-word label. */
const TILE_WIDTH = 74;
const FULL_SWIPE_HYSTERESIS = 10;
const FULL_FILL_WIDTH = 1200;
const ICON_TOP = 12;

// One swiped row at a time, as UITableView keeps it.
let openRow: SwipeableMethods | null = null;

/** Closes whichever row is swiped open, as a scroll does in Mail. */
export function closeOpenChatRow() {
  openRow?.close();
  openRow = null;
}

/** A bot listed among the chats, as itself. */
export interface ChatRowBot {
  readonly id: string;
  readonly avatar: BotAvatar;
  readonly activity: MatterBotActivity;
  readonly text: string;
  readonly state: RowState | null;
}

interface ChatRowProps {
  readonly entry: ChatEntry;
  readonly project: EnvironmentProject | undefined;
  readonly selected: boolean;
  readonly selecting?: boolean;
  readonly onSelectThread?: (thread: EnvironmentThreadShell) => void;
  readonly margins: PageMargins;
  /** What the row sits on, so a swiped row covers its tiles. */
  readonly ground: ColorValue;
  /** A sidebar marks the open chat with an inset rounded highlight, as iPad sidebars do. */
  readonly inset?: boolean;
  readonly onOpen: (entry: ChatEntry) => void;
  /** Absent where rows only open chats. Read in the row so the memo holds across list updates. */
  readonly shell?: EnvironmentThreadShell | undefined;
  readonly actionsFor?: (
    thread: EnvironmentThreadShell,
    state: ChatRowState,
  ) => ChatRowActionSet | undefined;
  readonly onAction?: (thread: EnvironmentThreadShell, id: string) => void;
  /** Line two in place of the chat's own, such as a message match. */
  readonly detail?: ReactNode;
  readonly detailLabel?: string;
  readonly bot?: ChatRowBot;
  /** A hairline under the words, for a row with another under it. */
  readonly separator?: boolean;
}

/**
 * A chat in any page's list, in the Mac Timeline's words at Messages' size: its project's icon on
 * the content edge with the state on its corner, the title (semibold while unread) with its age,
 * and one line of what it needs, does or last said. Put-away chats take one line.
 */
function ChatRowView(props: ChatRowProps) {
  const gt = useGT();
  const dark = useColorScheme() === "dark";
  const [menuOpen, setMenuOpen] = useState(false);
  const stacked = useAccessibilityTextSize();
  const { item, compact } = props.entry;
  const time = useChatRowTimeLabel()(props.entry.time);
  const { bot } = props;
  const sideBar = useSideStatusBar();
  const label = useChatRowLabel(props.entry, {
    said: props.detailLabel ?? (bot ? bot.text : undefined),
  });
  const leading = props.selecting ? (
    <MSymbol
      name={props.selected ? "checkmark.circle.fill" : "circle"}
      size={22}
      color={props.selected ? "ink" : "secondaryLabel"}
    />
  ) : bot ? (
    <MatterBotAvatar
      avatar={bot.avatar}
      identity={bot.id}
      size={FACE}
      activity={bot.activity}
      motion="static"
    />
  ) : (
    <ProjectFace project={props.project} size={compact ? COMPACT_FACE : FACE} />
  );
  const quiet = item.settled || item.snoozed;

  const act = (id: string) => {
    closeOpenChatRow();
    if (!props.shell) return;
    if (id === "select-thread") return props.onSelectThread?.(props.shell);
    props.onAction?.(props.shell, id);
  };
  const actionSet =
    !props.selecting && props.shell && props.actionsFor
      ? props.actionsFor(props.shell, {
          settled: item.settled,
          snoozed: item.snoozed,
          unread: item.unread,
        })
      : undefined;
  const swipeActions = [...(actionSet?.leading ?? []), ...(actionSet?.trailing ?? [])];
  const highlighted = props.selected || menuOpen;
  const line = { variant: "rowDetail", stacked } as const;

  const row = (
    <Pressable
      accessibilityRole={props.selecting ? "checkbox" : "button"}
      accessibilityLabel={label}
      accessibilityState={
        props.selecting ? { checked: props.selected } : { selected: props.selected }
      }
      accessibilityActions={swipeActions.flatMap((action) =>
        action.menu ? [] : [{ name: action.id, label: action.label }],
      )}
      onAccessibilityAction={(event) => act(event.nativeEvent.actionName)}
      onPressIn={() => {
        if (!props.selecting && !(actionSet && openRow)) preloadChat(item.ref);
      }}
      onPress={() => {
        // A tap elsewhere in the same list first closes the swiped row, as Mail does.
        if (actionSet && openRow) return closeOpenChatRow();
        props.onOpen(props.entry);
      }}
      style={[
        styles.row,
        {
          paddingLeft: props.margins.left,
          paddingRight: sideBar && !props.inset ? BAR_GAP : props.margins.right,
          minHeight: compact ? COMPACT_PITCH : PITCH,
        },
        { backgroundColor: props.ground },
      ]}
    >
      {({ pressed }) => (
        <>
          {pressed || highlighted ? (
            <View
              style={[
                StyleSheet.absoluteFill,
                props.inset ? styles.insetHighlight : null,
                {
                  backgroundColor:
                    props.inset && props.selected && !pressed
                      ? MatterColors.fill
                      : PlatformColor("systemGray5"),
                },
              ]}
            />
          ) : null}
          <View style={[styles.leading, stacked ? styles.leadingTop : null]}>
            <View>
              <View style={{ opacity: quiet ? 0.5 : 1 }}>{leading}</View>
              {props.selecting ? null : (
                <View style={styles.badge}>
                  <MStateMark
                    state={chatMark(props.entry)}
                    ground={pressed || highlighted ? PlatformColor("systemGray5") : props.ground}
                  />
                </View>
              )}
            </View>
          </View>
          <View style={styles.body}>
            <View style={styles.line}>
              <MText
                variant="rowTitle"
                numberOfLines={stacked ? 3 : 1}
                weight={item.unread ? "600" : undefined}
                color={quiet ? "secondaryLabel" : "label"}
                style={[styles.title, hasTitleMarks(item) && styles.titleHug]}
              >
                {item.title}
              </MText>
              <ChatTitleMarks item={item} />
              {stacked ? null : <RowTime>{time}</RowTime>}
            </View>
            {props.detail !== undefined ? (
              props.detail
            ) : bot ? (
              <RowLine {...line} text={bot.text} state={bot.state} />
            ) : compact ? null : (
              <ChatRowLine {...line} entry={props.entry} />
            )}
            {/* The largest text sizes give the title its whole line. */}
            {stacked ? <RowTime>{time}</RowTime> : null}
          </View>
          {props.separator && !pressed && !highlighted ? (
            <View
              pointerEvents="none"
              style={[styles.separator, { left: chatRowTextInset(props.margins.left) }]}
            />
          ) : null}
        </>
      )}
    </Pressable>
  );

  if (!actionSet) return row;
  return (
    <ChatSwipe actionSet={actionSet} ground={props.ground} act={act}>
      <AccessibleMenuView
        actions={
          props.onSelectThread
            ? [
                {
                  id: "select-thread",
                  title: gt({ context: "verb, enters multi-select mode for threads" })`Select`,
                  image: "checkmark.circle",
                },
                ...actionSet.menu,
              ]
            : [...actionSet.menu]
        }
        title={item.title}
        themeVariant={dark ? "dark" : "light"}
        shouldOpenOnLongPress
        onOpenMenu={() => setMenuOpen(true)}
        onCloseMenu={() => setMenuOpen(false)}
        onPressAction={({ nativeEvent }) => act(nativeEvent.event)}
      >
        {row}
      </AccessibleMenuView>
    </ChatSwipe>
  );
}

export function ChatSwipe(props: {
  readonly actionSet: ChatRowActionSet;
  readonly act: (id: string) => void;
  readonly ground: ColorValue;
  readonly children: ReactNode;
}) {
  const { actionSet, act } = props;
  const dark = useColorScheme() === "dark";
  const width = useSharedValue(0);
  const fullArmed = useSharedValue(false);
  const swipeable = useRef<SwipeableMethods>(null);
  // Kept apart from `swipeable`, which React clears before an unmount's cleanup runs.
  const opened = useRef<SwipeableMethods | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a row that unmounts while open (filtered out, archived elsewhere) must not keep swallowing taps
  useEffect(() => {
    const row = opened;
    return () => {
      if (openRow !== null && openRow === row.current) openRow = null;
    };
  }, []);
  const primary = actionSet.fullSwipe ? actionSet.trailing[0]?.id : undefined;
  const threshold = actionSet.trailing.length * TILE_WIDTH + 44;
  const commitSwipe = () => {
    if (!swipeable.current || !primary) return;
    swipeable.current.close();
    act(primary);
  };
  return (
    <ReanimatedSwipeable
      ref={swipeable}
      friction={1}
      dragOffsetFromLeft={12}
      dragOffsetFromRight={-12}
      failOffsetY={[-12, 12]}
      leftThreshold={TILE_WIDTH / 2}
      rightThreshold={TILE_WIDTH / 2}
      overshootFriction={primary ? 1 : 8}
      onSwipeableRelease={(translation, cancelled) => {
        "worklet";
        const armed =
          !cancelled &&
          Boolean(primary) &&
          width.get() > 0 &&
          (fullArmed.get() || -translation.get() >= Math.max(threshold, width.get() * 0.58));
        fullArmed.set(false);
        if (!armed) return false;
        runOnJS(commitSwipe)();
        return true;
      }}
      containerStyle={{ backgroundColor: props.ground }}
      renderLeftActions={
        actionSet.leading.length === 0
          ? undefined
          : (progress) => (
              <SwipeTiles
                progress={progress}
                actions={actionSet.leading}
                onAction={act}
                dark={dark}
              />
            )
      }
      renderRightActions={
        actionSet.trailing.length === 0
          ? undefined
          : (progress, drag) => (
              <SwipeTiles
                progress={progress}
                drag={drag}
                rowWidth={width}
                fullThreshold={primary ? threshold : null}
                fullArmed={fullArmed}
                actions={[...actionSet.trailing].reverse()}
                onAction={act}
                dark={dark}
              />
            )
      }
      onSwipeableWillOpen={() => {
        opened.current = swipeable.current;
        if (openRow && openRow !== opened.current) openRow.close();
        openRow = opened.current;
      }}
      onSwipeableClose={() => {
        fullArmed.set(false);
        if (openRow === opened.current) openRow = null;
      }}
    >
      <View
        onLayout={(event) => width.set(event.nativeEvent.layout.width)}
        style={{ backgroundColor: props.ground }}
      >
        {props.children}
      </View>
    </ReanimatedSwipeable>
  );
}

/** Line one's end: how long a chat has run, or its age. */
function RowTime(props: { readonly children: string }) {
  return (
    <MText variant="rowTime" style={styles.time}>
      {props.children}
    </MText>
  );
}

/** What the row draws from its entry; the list rebuilds every entry on each thread update. */
function entryLooks(entry: ChatEntry) {
  const { item } = entry;
  return JSON.stringify([
    entry.state.tone,
    entry.compact,
    entry.preview,
    entry.time,
    entry.tell,
    entry.workingSubagents,
    item.title,
    item.orchestrator,
    item.interactionMode,
    item.unread,
    item.pinned,
    item.settled,
    item.snoozed,
    item.pullRequest,
    item.projectName,
    item.runningSince,
  ]);
}

export const ChatRow = memo(ChatRowView, (before, after) => {
  for (const name of Object.keys({ ...before, ...after }) as Array<keyof ChatRowProps>) {
    if (name === "entry" || name === "bot") continue;
    if (!Object.is(before[name], after[name])) return false;
  }
  return (
    before.entry.key === after.entry.key &&
    entryLooks(before.entry) === entryLooks(after.entry) &&
    JSON.stringify(before.bot) === JSON.stringify(after.bot)
  );
});

function SwipeTiles(props: {
  readonly progress: SharedValue<number>;
  readonly drag?: SharedValue<number>;
  readonly rowWidth?: SharedValue<number>;
  readonly fullThreshold?: number | null;
  readonly fullArmed?: SharedValue<boolean>;
  readonly actions: ReadonlyArray<ChatSwipeAction>;
  readonly onAction: (id: string) => void;
  readonly dark: boolean;
}) {
  const { progress, drag, rowWidth, fullThreshold, fullArmed, actions } = props;
  const reduced = useReducedMotion();
  const expand = useSharedValue(0);
  const fullEnabled =
    fullThreshold != null &&
    drag !== undefined &&
    rowWidth !== undefined &&
    fullArmed !== undefined;
  const trayWidth = actions.length * TILE_WIDTH;
  const primaryAction = fullEnabled ? actions[actions.length - 1] : undefined;
  const overshootAction = fullEnabled ? actions[0] : undefined;

  useAnimatedReaction(
    () => {
      if (!fullEnabled || !drag || !rowWidth || fullThreshold == null || !fullArmed) return false;
      const w = rowWidth.get();
      if (w <= 0) return false;
      const armAt = Math.max(fullThreshold, w * 0.58);
      const disarmAt = Math.max(0, armAt - FULL_SWIPE_HYSTERESIS);
      const pulled = -drag.get();
      return fullArmed.get() ? pulled >= disarmAt : pulled >= armAt;
    },
    (armed, wasArmed) => {
      if (!fullArmed) return;
      if (armed && !wasArmed) {
        fullArmed.set(true);
        expand.set(reduced ? 1 : withSpring(1, MATTER_QUICK_SPRING));
        runOnJS(mediumHaptic)();
      } else if (!armed && wasArmed) {
        fullArmed.set(false);
        expand.set(reduced ? 0 : withSpring(0, MATTER_QUICK_SPRING));
      }
    },
    [fullEnabled, fullThreshold, reduced],
  );

  // Closed tiles sit behind the row; fade smoothly out near rest so nothing shows through.
  const shown = useAnimatedStyle(() => {
    const p = Math.max(0, progress.get());
    return { opacity: Math.min(1, p / 0.15) };
  });

  const secondaryContentStyle = useAnimatedStyle(() => {
    const p = Math.min(1, Math.max(0, progress.get()));
    const fadeOut = fullEnabled ? 1 - expand.get() : 1;
    return {
      opacity: p * fadeOut,
      transform: [{ scale: reduced ? 1 : 0.85 + 0.15 * p }],
    };
  });

  const primaryContentStyle = useAnimatedStyle(() => {
    const p = Math.min(1, Math.max(0, progress.get()));
    const e = expand.get();
    const pulled = drag ? Math.max(0, -drag.get()) : 0;
    const shift = -Math.max(0, pulled - TILE_WIDTH) * e;
    return {
      opacity: p,
      transform: [{ translateX: shift }, { scale: reduced ? 1 : 0.85 + 0.15 * p }],
    };
  });

  const overshootFillStyle = useAnimatedStyle(() => {
    if (!fullEnabled || !drag) return { opacity: 0 };
    return { opacity: -drag.get() > trayWidth ? 1 : 0 };
  });

  const fullOverlayStyle = useAnimatedStyle(() => {
    const e = expand.get();
    if (!fullEnabled || !drag || e <= 0.001) {
      return { opacity: 0, transform: [{ translateX: FULL_FILL_WIDTH }] };
    }
    const pulled = Math.max(TILE_WIDTH, -drag.get());
    const fillWidth = TILE_WIDTH + (pulled - TILE_WIDTH) * e;
    return {
      opacity: 1,
      transform: [{ translateX: FULL_FILL_WIDTH - fillWidth }],
    };
  });

  return (
    // Hidden from VoiceOver: the row offers the same actions as custom actions.
    <Animated.View
      style={[styles.tiles, shown]}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      {overshootAction ? (
        <Animated.View
          pointerEvents="none"
          style={[
            styles.overshootFill,
            { right: trayWidth, backgroundColor: tileFill(MatterColors[overshootAction.color]) },
            overshootFillStyle,
          ]}
        />
      ) : null}
      {primaryAction ? (
        <Animated.View
          pointerEvents="none"
          style={[
            styles.fullOverlay,
            { backgroundColor: tileFill(MatterColors[primaryAction.color]) },
            fullOverlayStyle,
          ]}
        />
      ) : null}
      {actions.map((action, index) => {
        const isPrimary = fullEnabled && index === actions.length - 1;
        const contentStyle = isPrimary ? primaryContentStyle : secondaryContentStyle;
        const slotStyle = isPrimary ? styles.primaryTileSlot : styles.tileSlot;
        const tile = (pressed: boolean) => (
          <View
            style={[
              styles.tile,
              { backgroundColor: tileFill(MatterColors[action.color]), opacity: pressed ? 0.8 : 1 },
            ]}
          >
            <Animated.View style={[styles.tileContent, contentStyle]}>
              <MSymbol name={action.symbol} size={20} weight="medium" color="white" />
              <MText
                variant="footnote"
                weight="500"
                numberOfLines={1}
                adjustsFontSizeToFit
                minimumFontScale={0.75}
                maxFontSizeMultiplier={1.2}
                style={styles.tileLabel}
              >
                {action.label}
              </MText>
            </Animated.View>
          </View>
        );
        if (action.menu) {
          return (
            <AccessibleMenuView
              key={action.id}
              actions={[...action.menu]}
              title={action.label}
              themeVariant={props.dark ? "dark" : "light"}
              style={slotStyle}
              onPressAction={({ nativeEvent }) => props.onAction(nativeEvent.event)}
            >
              {tile(false)}
            </AccessibleMenuView>
          );
        }
        return (
          <Pressable
            key={action.id}
            accessibilityRole="button"
            accessibilityLabel={action.label}
            onPress={() => props.onAction(action.id)}
            style={slotStyle}
          >
            {({ pressed }) => tile(pressed)}
          </Pressable>
        );
      })}
    </Animated.View>
  );
}

// Messages' face and pitch, with nothing in the margin.
const FACE = 44;
const GAP = 14;
const PITCH = 80;
// A put-away chat's line, its smaller face centred in the same column.
const COMPACT_FACE = 28;
const COMPACT_PITCH = 48;
/** Beside the Duo's vertical bar, whose discs already keep their own margin. */
const BAR_GAP = 12;

/** The rows' icon column, and where their words start, for rows that line up with them. */
export const CHAT_ROW_LEAD = { width: FACE, gap: GAP } as const;
export function chatRowTextInset(margin: number): number {
  return margin + FACE + GAP;
}

const LOADING_FACE = { size: FACE, radius: projectFaceRadius(FACE), fixed: true };

/** A page of chats still on its way, at the rows' own places and heights. */
export function ChatRowsLoading(props: { readonly margins: PageMargins }) {
  return (
    <MSkeletonGroup>
      {Array.from({ length: 6 }, (_, index) => (
        <MSkeletonRow
          key={index}
          index={index}
          face={LOADING_FACE}
          title="rowTitle"
          detail="rowDetail"
          style={{
            minHeight: PITCH,
            gap: GAP,
            paddingVertical: 10,
            paddingLeft: props.margins.left,
            paddingRight: props.margins.right,
          }}
        />
      ))}
    </MSkeletonGroup>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "stretch", gap: GAP },
  insetHighlight: { left: 8, right: 8, borderRadius: MatterRadius.item, borderCurve: "continuous" },
  leading: { width: FACE, alignItems: "center", justifyContent: "center" },
  leadingTop: { justifyContent: "flex-start", paddingTop: ICON_TOP },
  badge: { position: "absolute", right: -1, bottom: -1 },
  body: { flex: 1, minWidth: 0, justifyContent: "center", paddingVertical: 10, gap: 2 },
  /** Inset to the words and run to the edge, as Messages and Mail rule their lists. */
  separator: { position: "absolute", right: 0, bottom: 0, ...MATTER_HAIRLINE },
  line: { flexDirection: "row", alignItems: "center", gap: 8 },
  title: { flex: 1, minWidth: 0 },
  /** The marks follow the title's words, so the title hugs them. */
  titleHug: { flex: 0, flexShrink: 1 },
  time: { flexShrink: 0 },
  tiles: { flexDirection: "row", alignItems: "stretch", overflow: "visible" },
  tileSlot: { width: TILE_WIDTH, zIndex: 1 },
  primaryTileSlot: { width: TILE_WIDTH, zIndex: 3, overflow: "visible" },
  overshootFill: {
    position: "absolute",
    top: 0,
    bottom: 0,
    width: FULL_FILL_WIDTH,
    zIndex: 0,
  },
  fullOverlay: {
    position: "absolute",
    top: 0,
    bottom: 0,
    right: 0,
    width: FULL_FILL_WIDTH,
    zIndex: 2,
  },
  tile: { flex: 1, alignItems: "center", justifyContent: "center", paddingHorizontal: 4 },
  tileContent: { alignItems: "center", justifyContent: "center", gap: 3 },
  tileLabel: { color: MatterColors.white },
});
