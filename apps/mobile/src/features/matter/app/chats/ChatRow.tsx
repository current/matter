import { ChatStatusMark, ChatTile } from "../drawer/DrawerRows";
import type {
  EnvironmentProject,
  EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/models";
import type { MatterTimelineRowState } from "@t3tools/client-runtime/matter/timeline-feed";
import { MenuView } from "@react-native-menu/menu";
import { useGT, useLocale, useMessages } from "gt-react-native";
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
  useSharedValue,
  useAnimatedStyle,
  type SharedValue,
} from "react-native-reanimated";

import { ProviderIcon } from "../../../../components/ProviderIcon";
import { matterTimelineStateLabel } from "../../timeline/matterTimelineCopy";
import { chatPreview } from "../drawer/chatPreview";
import { chatPreviewText } from "../drawer/chatPreviewText";
import { useLatestReplies } from "../drawer/latestReplies";
import { homeRowDay } from "../homenav/homeList";
import { preloadChat } from "../navigation/useOpenChat";
import { MSymbol } from "../ui/MSymbol";
import { MText } from "../ui/MText";
import { useSideStatusBar } from "../chat/ChatHeaderEdge";
import {
  MatterColors,
  useAccessibilityTextSize,
  useMatterGlyphScale,
  type MatterColorName,
  type PageMargins,
} from "../ui/tokens";
import { OrchestrateMark, useOrchestrateLabel } from "../orchestrate/OrchestrateMark";
import type { ChatRowActionSet, ChatRowState, ChatSwipeAction } from "./chatRowActions";
import type { ChatsListEntry } from "./chatsTimeline";

export type ChatEntry = Extract<ChatsListEntry, { type: "chat" }>;

const STATE_COLOR: Record<MatterTimelineRowState["tone"], MatterColorName> = {
  needs: "orange",
  running: "green",
  background: "secondaryInk",
  failed: "red",
  idle: "secondaryInk",
};

/** Mail's swipe tiles: wide enough for a symbol over a one-word label. */
const TILE_WIDTH = 74;
const DOT = 9;
const ICON_TOP = 14;

function stateTime(state: MatterTimelineRowState): string {
  return "elapsed" in state ? state.elapsed : state.age;
}

// One swiped row at a time, as UITableView keeps it.
let openRow: SwipeableMethods | null = null;

/** Closes whichever row is swiped open, as a scroll does in Mail. */
export function closeOpenChatRow() {
  openRow?.close();
  openRow = null;
}

/**
 * A chat in the list. At accessibility sizes the state and time lead line two, so the time
 * never takes a line of its own. A dot ends line two: unread (blue) or waiting on you (orange).
 */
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
  readonly actionsFor?: (thread: EnvironmentThreadShell, state: ChatRowState) => ChatRowActionSet;
  readonly onAction?: (thread: EnvironmentThreadShell, id: string) => void;
  /** Line two in place of the sidebar's, such as a message match. */
  readonly detail?: ReactNode;
  readonly detailLabel?: string;
  /**
   * The Home navigation's row, as Messages draws one: the state's mark in the leading gutter, a
   * 44pt circle, the title in regular weight with the date on its right, and one line of preview.
   */
  readonly home?: boolean;
  /** In place of the project's tile, such as a bot's face. */
  readonly leading?: ReactNode;
}
function ChatRowView(props: ChatRowProps) {
  const gt = useGT();
  const orchestrate = useOrchestrateLabel();
  const m = useMessages();
  const dark = useColorScheme() === "dark";
  const [menuOpen, setMenuOpen] = useState(false);
  const stacked = useAccessibilityTextSize();
  const dot = Math.round(DOT * Math.min(1.2, useMatterGlyphScale()));
  const { item, state, compact } = props.entry;
  const label = matterTimelineStateLabel(
    { tone: state.tone, needsKind: state.tone === "needs" ? state.kind : null },
    m,
  );
  const locale = useLocale();
  const sideBar = useSideStatusBar();
  // Home dates every row; its mark and line two say what a chat waits on or does.
  const time = props.home ? homeRowDate(item.activityAt, locale, gt) : stateTime(state);
  const trailing = label && !props.home ? `${label} ${time}`.trim() : time;
  const slot = props.home ? HOME_SLOT : ICON_SLOT;
  const iconSize = props.home ? HOME_SLOT : compact ? 22 : ICON_SLOT;
  const leading = props.selecting ? (
    <MSymbol
      name={props.selected ? "checkmark.circle.fill" : "circle"}
      size={22}
      color={props.selected ? "blue" : "secondaryInk"}
    />
  ) : props.leading ? (
    props.leading
  ) : props.project || props.home ? (
    <ChatTile project={props.project} size={iconSize} round={props.home} />
  ) : (
    <ProviderIcon provider={item.driver ?? undefined} size={iconSize} />
  );
  const quiet = item.settled || item.snoozed;
  const needs = state.tone === "needs";
  const badge: MatterColorName | null = needs ? "orange" : item.unread ? "blue" : null;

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
  // The sidebar's line two: what the chat waits on or is doing, or the reply this device read.
  const reply = useLatestReplies().get(item.key) ?? null;
  const said =
    chatPreviewText(chatPreview({ state, item, shell: props.shell, reply }), m) ??
    (props.entry.detail || null);
  const detailText = compact ? null : (props.detail ?? said);
  // The unread (blue) or waiting-on-you (orange) dot ends line two, as in the drawer.
  const dotView =
    badge && !props.home ? (
      <View
        accessibilityElementsHidden
        style={{
          width: dot,
          height: dot,
          borderRadius: dot / 2,
          alignSelf: "center",
          backgroundColor: MatterColors[badge],
        }}
      />
    ) : null;
  const stateText = (
    <MText
      variant="subheadline"
      color={props.home ? "secondaryInk" : STATE_COLOR[state.tone]}
      tabular
    >
      {trailing}
    </MText>
  );

  const row = (
    <Pressable
      accessibilityRole={props.selecting ? "checkbox" : "button"}
      accessibilityLabel={[
        item.title,
        item.orchestrator === true ? orchestrate : null,
        item.unread && !needs ? gt`Unread` : null,
        label,
        time,
        props.detailLabel ?? said,
      ]
        .filter(Boolean)
        .join(", ")}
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
        props.home
          ? { gap: 0, paddingRight: sideBar ? HOME_BAR_GAP : HOME_EDGE, minHeight: HOME_PITCH }
          : {
              paddingLeft: props.margins.left,
              paddingRight: props.margins.right,
              minHeight: compact ? 44 : 66,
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
          {props.home ? (
            // Where Messages keeps its unread dot: the row's state, or nothing at rest.
            <View style={[styles.gutter, stacked ? styles.leadingTop : null]}>
              <ChatStatusMark entry={props.entry} size={dot + 1} />
            </View>
          ) : null}
          <View
            style={[
              styles.leading,
              stacked ? styles.leadingTop : null,
              { width: slot, opacity: quiet ? 0.5 : 1 },
            ]}
          >
            {leading}
          </View>
          <View
            style={[
              styles.body,
              props.home
                ? styles.homeBody
                : props.entry.last || props.inset
                  ? null
                  : styles.separator,
            ]}
          >
            <View style={styles.line}>
              <MText
                numberOfLines={stacked ? 3 : 1}
                weight={!props.home && (item.unread || needs) ? "600" : undefined}
                color={quiet ? "secondaryInk" : "label"}
                style={[styles.title, item.orchestrator === true && styles.titleHug]}
              >
                {item.title}
              </MText>
              {item.orchestrator === true ? (
                <>
                  <OrchestrateMark size={13} />
                  <View style={styles.titleFill} />
                </>
              ) : null}
              {stacked ? null : stateText}
              {stacked || !detailText ? dotView : null}
            </View>
            {stacked ? (
              // The state leads line two, so it reads first and never sits alone on a line.
              <MText variant="subheadline" color="secondaryInk" numberOfLines={4}>
                {stateText}
                {detailText ? "\u00A0· " : null}
                {detailText}
              </MText>
            ) : detailText ? (
              <View style={styles.line}>
                <MText
                  variant="subheadline"
                  color="secondaryInk"
                  numberOfLines={props.home ? 1 : 2}
                  style={styles.title}
                >
                  {detailText}
                </MText>
                {dotView}
              </View>
            ) : null}
          </View>
        </>
      )}
    </Pressable>
  );

  if (!actionSet) return row;
  return (
    <ChatSwipe actionSet={actionSet} ground={props.ground} act={act}>
      <MenuView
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
      </MenuView>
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
      leftThreshold={TILE_WIDTH / 2}
      rightThreshold={TILE_WIDTH / 2}
      overshootFriction={primary ? 1 : 8}
      onSwipeableRelease={(translation, cancelled) => {
        "worklet";
        if (
          cancelled ||
          !primary ||
          width.get() <= 0 ||
          -translation.get() < Math.max(threshold, width.get() * 0.58)
        )
          return false;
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
          : (progress) => (
              <SwipeTiles
                progress={progress}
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

/** The home row's date: the time today, then Yesterday, the weekday within a week, else a date. */
function homeRowDate(activityAt: string, locale: string, gt: ReturnType<typeof useGT>): string {
  const at = new Date(activityAt);
  switch (homeRowDay(activityAt, Date.now())) {
    case "today":
      return at.toLocaleTimeString(locale, { hour: "numeric", minute: "2-digit" });
    case "yesterday":
      return gt`Yesterday`;
    case "week":
      return at.toLocaleDateString(locale, { weekday: "long" });
    case "year":
      return at.toLocaleDateString(locale, { day: "numeric", month: "short" });
    case "older":
      return at.toLocaleDateString(locale, { day: "numeric", month: "short", year: "numeric" });
  }
}

/** What the row draws from its entry; the list rebuilds every entry on each thread update. */
function entryLooks(entry: ChatEntry) {
  const { item } = entry;
  return JSON.stringify([
    entry.state,
    entry.compact,
    entry.last,
    entry.detail,
    item.title,
    item.orchestrator,
    item.unread,
    item.settled,
    item.snoozed,
    item.driver,
    item.projectKey,
    item.activityAt,
  ]);
}

export const ChatRow = memo(ChatRowView, (before, after) => {
  for (const name of Object.keys({ ...before, ...after }) as Array<keyof ChatRowProps>) {
    if (name === "entry") continue;
    if (!Object.is(before[name], after[name])) return false;
  }
  return (
    before.entry.key === after.entry.key && entryLooks(before.entry) === entryLooks(after.entry)
  );
});

function SwipeTiles(props: {
  readonly progress: SharedValue<number>;
  readonly actions: ReadonlyArray<ChatSwipeAction>;
  readonly onAction: (id: string) => void;
  readonly dark: boolean;
}) {
  // Closed tiles sit behind the row; hide them so nothing shows through at rest.
  const shown = useAnimatedStyle(() => ({ opacity: props.progress.value > 0.01 ? 1 : 0 }));
  return (
    // Hidden from VoiceOver: the row offers the same actions as custom actions.
    <Animated.View
      style={[styles.tiles, shown]}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      {props.actions.map((action) => {
        const tile = (pressed: boolean) => (
          <View
            style={[
              styles.tile,
              { backgroundColor: MatterColors[action.color], opacity: pressed ? 0.8 : 1 },
            ]}
          >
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
          </View>
        );
        if (action.menu) {
          return (
            <MenuView
              key={action.id}
              actions={[...action.menu]}
              title={action.label}
              themeVariant={props.dark ? "dark" : "light"}
              style={styles.tileSlot}
              onPressAction={({ nativeEvent }) => props.onAction(nativeEvent.event)}
            >
              {tile(false)}
            </MenuView>
          );
        }
        return (
          <Pressable
            key={action.id}
            accessibilityRole="button"
            accessibilityLabel={action.label}
            onPress={() => props.onAction(action.id)}
            style={styles.tileSlot}
          >
            {({ pressed }) => tile(pressed)}
          </Pressable>
        );
      })}
    </Animated.View>
  );
}

const ROW_GAP = 12;
// One-line rows draw a smaller icon in the same slot, so every row's text starts on one edge.
const ICON_SLOT = 30;
// Messages' row: a 44pt face or circle after a gutter for the unread dot, on an 80pt pitch.
const HOME_SLOT = 44;
const HOME_EDGE = 22;
const HOME_GAP = 16;
const HOME_PITCH = 80;
/** Beside the Duo's vertical bar, whose discs already keep their own margin. */
const HOME_BAR_GAP = 12;

/** Where a home row's title starts, for the rows in its list that line up with it. */
export const HOME_TEXT_INSET = HOME_EDGE + HOME_SLOT + HOME_GAP;

/** Where a row's title starts, for rows in the same list that line up with it. */
export function chatRowTextInset(margin: number): number {
  return margin + ICON_SLOT + ROW_GAP;
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "stretch", gap: ROW_GAP },
  insetHighlight: { left: 8, right: 8, borderRadius: 12, borderCurve: "continuous" },
  leading: { alignItems: "center", justifyContent: "center" },
  leadingTop: { justifyContent: "flex-start", paddingTop: ICON_TOP },
  gutter: { width: HOME_EDGE, alignItems: "center", justifyContent: "center" },
  homeBody: { marginLeft: HOME_GAP },
  body: { flex: 1, minWidth: 0, justifyContent: "center", paddingVertical: 10, gap: 2 },
  separator: {
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: MatterColors.separator,
  },
  line: { flexDirection: "row", alignItems: "baseline", gap: 8 },
  title: { flex: 1, minWidth: 0 },
  /** The Orchestrate mark follows the title's words, so the title hugs them. */
  titleHug: { flex: 0, flexShrink: 1 },
  titleFill: { flex: 1 },
  tiles: { flexDirection: "row", alignItems: "stretch" },
  tileSlot: { width: TILE_WIDTH },
  tile: { flex: 1, alignItems: "center", justifyContent: "center", gap: 3, paddingHorizontal: 4 },
  tileLabel: { color: MatterColors.white },
});
