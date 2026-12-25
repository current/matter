import type {
  EnvironmentProject,
  EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/models";
import type { SFSymbol } from "expo-symbols";
import { part, plural, useGT, useMessages } from "gt-react-native";
import { memo, useState, type ReactNode } from "react";
import {
  DynamicColorIOS,
  PlatformColor,
  Pressable,
  StyleSheet,
  useColorScheme,
  useWindowDimensions,
  View,
  type ColorValue,
} from "react-native";

import {
  ChatRowLine,
  chatMark,
  ChatTitleMarks,
  hasTitleMarks,
  titleMarkCount,
  useChatRowLabel,
} from "../chats/ChatRowLine";
import { ChatSwipe, closeOpenChatRow } from "../chats/ChatRow";
import { useChatRowTimeLabel, type ChatRowTime } from "../chats/chatRowTime";
import type { ChatRowActionSet, ChatRowState } from "../chats/chatRowActions";
import { useSidebarSurface } from "../navigation/shellPalette";
import { preloadChat } from "../navigation/useOpenChat";
import { AccessibleMenuView } from "../ui/AccessibleMenuView";
import { MGlyph } from "../ui/MGlyph";
import { MStateMark, type MatterState } from "../ui/MStateMark";
import { MSkeletonGroup, MSkeletonRow } from "../ui/MSkeleton";
import { MSymbol } from "../ui/MSymbol";
import { MText } from "../ui/MText";
import { titleFitsBesideTime } from "../ui/textEms";
import { MachineTroubleBadge } from "../machines/MachineTroubleBadge";
import { NeedsYouBadge, useNeedsYouText } from "../ui/NeedsYouBadge";
import {
  MatterColors,
  MatterRadius,
  useAccessibilityTextSize,
  useMatterGlyphScale,
  useMatterTint,
} from "../ui/tokens";
import { subagentCountText } from "./chatPreviewText";
import type { DrawerChatsEntry } from "./drawerChats";
import { ProjectFace, projectFaceRadius } from "./ProjectFace";

export type DrawerChat = Extract<DrawerChatsEntry, { type: "chat" }>;

/**
 * Apple's sidebar anatomy (Files, Mail, Notes): one glyph column and one text column, with one pitch
 * per row kind. Every row leads with the status gutter, where Messages keeps its unread dot, then
 * the glyph column (a lone chat's project tile, a destination's glyph centred on it), then its words.
 * Section headers and the wordmark sit on the content edge.
 */
const NAV_ROW = 44;
const CHAT_ROW = 56;
const CHAT_ROW_ONE_LINE = 44;
const OUTLINE_ROW = 46;
const PROJECT_HEADER = 44;
const PROJECT_MORE_ROW = 44;
export const SIDEBAR_GLYPH = 20;
const PROJECT_TILE = 18;
const CHAT_TILE = 22;
const TILE_GAP = 10;
const GUTTER = 14;
const GUTTER_GAP = 8;
/** Subheadline's line: the gutter's height, centred on the row or on the title's first line. */
const TITLE_LINE = 20;
/** A pill's padding before the gutter. Its trailing padding ends the row on the content edge. */
const PILL_PAD = 8;
/** Trailing times, counts and chevrons carry ~1pt of side bearing; this lands their ink on the edge. */
const TRAILING_INK = 1;
/** The Rooms row's glyph, whose lane the rows beside it share. */
const FLUSH_LANE = 19;
/** Gap between a project tile and its name. */
const FOLDER_GAP = 8;
/** How far a subagent's title steps in under its parent's, in a project's outline. */
const OUTLINE_STEP = 11;
/** Width of the compact status lane inside a project's outline pill. */
const OUTLINE_STATUS = 12;
const OUTLINE_STATUS_GAP = 5;

function folderWidth(scale: number): number {
  return Math.round(PROJECT_TILE * Math.min(1.5, scale));
}

const SELECTED_LIGHT = PlatformColor("systemFill");
const SELECTED_DARK = PlatformColor("tertiarySystemFill");
const PRESSED = PlatformColor("quaternarySystemFill");

/** Subtle cool-neutral floating pill fills for Grok-style conversation rows. */
const CONVERSATION_SELECTED_LIGHT = "rgba(0, 0, 0, 0.06)";
const CONVERSATION_SELECTED_DARK = "rgba(255, 255, 255, 0.09)";
const CONVERSATION_SELECTED_BESIDE = "rgba(0, 0, 0, 0.09)";
export const CONVERSATION_PRESSED = DynamicColorIOS({
  light: "rgba(0, 0, 0, 0.035)",
  dark: "rgba(255, 255, 255, 0.055)",
});
/** The selection pill's fill: a step stronger in light, so it reads on the sidebar there too. */
export function useSelectionFill() {
  return useColorScheme() === "dark" ? SELECTED_DARK : SELECTED_LIGHT;
}

/** Subtle floating selection pill fill for spacious conversation rows. */
export function useConversationSelectionFill(beside: boolean): string {
  if (useColorScheme() === "dark") return CONVERSATION_SELECTED_DARK;
  return beside ? CONVERSATION_SELECTED_BESIDE : CONVERSATION_SELECTED_LIGHT;
}

/**
 * Where a row's pill starts, inside the sidebar's content edge: Apple's sidebars keep their
 * selection off the edges, with the row's words a step further in.
 */
export function chatPillMargin(edge: number): number {
  return Math.max(8, edge - 10);
}

/** The status gutter and the glyph column, growing with Dynamic Type up to a cap. */
function gutterWidth(scale: number): number {
  return Math.round(GUTTER * Math.min(1.5, scale));
}
function tileSize(scale: number): number {
  return Math.round(CHAT_TILE * Math.min(1.65, scale));
}
function outlineStatusWidth(scale: number): number {
  return Math.round(OUTLINE_STATUS * Math.min(1.4, scale));
}

/** Compact pill showing live working subagents (never truncated on narrow folded Duo drawers). */
function LiveSubagentCount(props: { readonly count: number }) {
  const scale = useMatterGlyphScale();
  return (
    <View accessible={false} style={styles.subagentCount}>
      <MGlyph name="subagent" size={13 * Math.min(1.35, scale)} color="secondaryLabel" />
      <MText variant="rowTime" numberOfLines={1}>
        {props.count}
      </MText>
    </View>
  );
}

/**
 * A section the sidebar opens (Usage, Archived…), as Files' sidebar rows: the glyph in the accent
 * colour centred on the chats' tile column, the label in ink on their titles' column, selected on
 * a pill; pressed, a fainter one, never a scale.
 */
export function SidebarNavRow(props: {
  readonly icon: SFSymbol;
  readonly title: string;
  readonly selected: boolean;
  readonly edge: number;
  /** A red count at the row's end (Needs You's waiting chats). */
  readonly badge?: number;
  /** What is wrong behind it, as a badge at the row's end. */
  readonly alert?: string | undefined;
  /** Under the bots, whose Rooms row starts on the content edge. */
  readonly flush?: boolean;
  /** Among the roomy sidebar's rows: the glyph under their faces, the words on their words' edge. */
  readonly conversation?: ConversationPlace | undefined;
  /** A quiet count or a disclosure at the row's end. */
  readonly trailing?: ReactNode;
  readonly trailingLabel?: string | undefined;
  /** Absent where the menu around the row takes the tap. */
  readonly onPress?: () => void;
}) {
  const scale = useMatterGlyphScale();
  const tint = useMatterTint();
  const stacked = useAccessibilityTextSize();
  const selectedFill = useSelectionFill();
  const badgeText = useNeedsYouText(props.badge ?? 0);
  const margin = chatPillMargin(props.edge);
  return (
    <Pressable
      disabled={props.onPress === undefined}
      accessibilityRole="button"
      accessibilityLabel={[props.title, props.trailingLabel, badgeText, props.alert]
        .filter(Boolean)
        .join(", ")}
      accessibilityState={props.selected ? { selected: true } : undefined}
      onPress={props.onPress}
      style={[
        styles.navRow,
        {
          marginHorizontal: margin,
          paddingLeft: props.flush
            ? props.edge - margin
            : PILL_PAD + gutterWidth(scale) + GUTTER_GAP,
          paddingRight: props.edge - margin - TRAILING_INK,
        },
        props.flush ? styles.navRowFlush : null,
        props.conversation ? styles.navRowConversation : null,
        props.conversation ? conversationPlaceRow(props.conversation) : null,
      ]}
    >
      {({ pressed }) => (
        <>
          {pressed || props.selected ? (
            <View
              style={[
                styles.navPill,
                { backgroundColor: pressed || !props.selected ? PRESSED : selectedFill },
              ]}
            />
          ) : null}
          <View
            style={[
              styles.lane,
              {
                width: props.conversation
                  ? conversationFace(props.conversation)
                  : props.flush
                    ? FLUSH_LANE * scale
                    : tileSize(scale),
              },
              stacked && styles.laneTop,
            ]}
          >
            <MSymbol name={props.icon} size={SIDEBAR_GLYPH * scale} tintColor={tint} />
          </View>
          <MText variant="subheadline" numberOfLines={stacked ? 2 : 1} style={styles.label}>
            {props.title}
          </MText>
          {props.trailing}
          {props.badge ? <NeedsYouBadge count={props.badge} /> : null}
          {props.alert ? <MachineTroubleBadge /> : null}
        </>
      )}
    </Pressable>
  );
}

/**
 * A section's header (time bucket or project folder): compact, hierarchical, and carrying real
 * counts and live activity cues so collapsed projects and dense lists stay scannable on folded Duo.
 */
export function SidebarSectionHeader(props: {
  readonly project?: boolean;
  readonly projectData?: EnvironmentProject;
  readonly title: string;
  readonly edge: number;
  readonly open?: boolean;
  readonly count?: number;
  readonly activeCount?: number;
  readonly needsCount?: number;
  readonly unreadCount?: number;
  readonly workingSubagents?: number;
  readonly selected?: boolean;
  readonly tone?: "needs" | "active";
  readonly first?: boolean;
  readonly onToggle?: () => void;
  /** While projects are ordered by hand: a long press moves this one a place. */
  readonly moves?: {
    readonly up: (() => void) | undefined;
    readonly down: (() => void) | undefined;
  };
  readonly trailing?: ReactNode;
}) {
  const gt = useGT();
  const messages = useMessages();
  const dark = useColorScheme() === "dark";
  const scale = useMatterGlyphScale();
  const stacked = useAccessibilityTextSize();
  const selectedFill = useSelectionFill();
  const [pressed, setPressed] = useState(false);
  const toggles = props.onToggle !== undefined;
  const collapsed = toggles && !props.open;
  const faded = { opacity: pressed ? 0.6 : 1 };
  const margin = chatPillMargin(props.edge);
  const showCollapsedSelected = Boolean(props.project && collapsed && props.selected);
  // A folded header shows the loudest state it hides, as the Mac Timeline's does.
  const hidden: MatterState | null = !collapsed
    ? null
    : (props.needsCount ?? 0) > 0
      ? "needs"
      : (props.activeCount ?? 0) > 0
        ? "running"
        : (props.unreadCount ?? 0) > 0
          ? "unread"
          : null;
  const showSubagentPill = Boolean(props.project && collapsed && (props.workingSubagents ?? 0) > 0);
  const showCount =
    props.count !== undefined &&
    props.count > 0 &&
    (props.project || collapsed || props.tone !== undefined);
  const accessibilityLabel = [
    props.title,
    props.count !== undefined && props.count > 0 ? String(props.count) : null,
    (props.needsCount ?? 0) > 0 ? gt({ context: "chat state" })`Needs you` : null,
    (props.activeCount ?? 0) > 0
      ? gt({ context: "number of agents working" })`${plural(
          { count: props.activeCount ?? 0 },
          {
            one: part`${{ count: props.activeCount ?? 0 }} active`,
            other: part`${{ count: props.activeCount ?? 0 }} active`,
          },
        )}`
      : null,
    (props.workingSubagents ?? 0) > 0
      ? subagentCountText(props.workingSubagents ?? 0, messages)
      : null,
  ]
    .filter(Boolean)
    .join(", ");
  const moves = [
    { id: "up", title: gt`Move Up`, image: "arrow.up", run: props.moves?.up },
    { id: "down", title: gt`Move Down`, image: "arrow.down", run: props.moves?.down },
  ].filter((move) => move.run !== undefined);
  const move = (id: string) => moves.find((entry) => entry.id === id)?.run?.();
  // The fold's button lies under the words, so a trailing control (the filter's chip) stays its
  // own VoiceOver element instead of being swallowed by the header's.
  const header = (
    <View
      style={[
        styles.header,
        props.project
          ? [styles.projectHeader, { marginTop: props.first ? 0 : 4 }]
          : { paddingTop: props.first ? 6 : 16, paddingBottom: 6 },
        { paddingLeft: props.edge, paddingRight: props.edge - TRAILING_INK },
      ]}
    >
      {showCollapsedSelected ? (
        <View
          pointerEvents="none"
          style={[
            styles.projectSelectedPill,
            {
              left: margin,
              right: margin,
              backgroundColor: selectedFill,
            },
          ]}
        />
      ) : null}
      {toggles ? (
        <Pressable
          // A heading, so VoiceOver's rotor walks the sections; double tap still folds it.
          accessibilityRole="header"
          accessibilityLabel={accessibilityLabel}
          accessibilityState={{
            expanded: props.open ?? false,
            ...(showCollapsedSelected ? { selected: true } : {}),
          }}
          // React Native names only the open state.
          accessibilityValue={props.open ? undefined : { text: gt`collapsed` }}
          onPress={props.onToggle}
          accessibilityActions={moves.map(({ id, title }) => ({ name: id, label: title }))}
          onAccessibilityAction={(event) => move(event.nativeEvent.actionName)}
          onPressIn={() => setPressed(true)}
          onPressOut={() => setPressed(false)}
          style={StyleSheet.absoluteFill}
        />
      ) : null}
      <View
        pointerEvents={toggles ? "none" : "auto"}
        accessibilityElementsHidden={toggles}
        importantForAccessibility={toggles ? "no-hide-descendants" : "auto"}
        style={[
          styles.label,
          faded,
          props.project ? { flexDirection: "row", alignItems: "center", gap: FOLDER_GAP } : null,
        ]}
      >
        {props.project ? (
          <ProjectFace project={props.projectData} size={folderWidth(scale)} />
        ) : null}
        <MText
          variant="sectionHeader"
          numberOfLines={props.project ? (stacked ? 2 : 1) : undefined}
          style={styles.headerTitle}
          color={props.tone === "needs" ? "needsInk" : "label"}
          accessibilityRole={toggles ? undefined : "header"}
        >
          {props.title}
        </MText>
      </View>
      {props.trailing}
      <View pointerEvents="none" accessibilityElementsHidden style={[styles.headerMeta, faded]}>
        <MStateMark state={hidden} />
        {showSubagentPill ? <LiveSubagentCount count={props.workingSubagents ?? 0} /> : null}
        {showCount ? <MText variant="rowTime">{props.count}</MText> : null}
        {toggles ? (
          <MSymbol
            name={props.open ? "chevron.down" : "chevron.right"}
            size={10 * Math.min(1.4, scale)}
            weight="semibold"
            color="secondaryLabel"
          />
        ) : null}
      </View>
    </View>
  );
  if (moves.length === 0) return header;
  return (
    <AccessibleMenuView
      actions={moves.map(({ id, title, image }) => ({
        id,
        title,
        image,
      }))}
      title={props.title}
      themeVariant={dark ? "dark" : "light"}
      shouldOpenOnLongPress
      onPressAction={({ nativeEvent }) => move(nativeEvent.event)}
    >
      {header}
    </AccessibleMenuView>
  );
}

/** Compact overflow row at the foot of a capped project group ("Show N more" / "Show less"). */
export function ProjectMoreRow(props: {
  readonly edge: number;
  readonly hidden: number;
  readonly onPress: () => void;
}) {
  const gt = useGT();
  const scale = useMatterGlyphScale();
  const tint = useMatterTint();
  const margin = chatPillMargin(props.edge);
  const guide = props.edge - margin + folderWidth(scale) / 2;
  const pillLeft = guide + 5;
  const textInset = pillLeft + 5 + outlineStatusWidth(scale) + OUTLINE_STATUS_GAP;
  const label =
    props.hidden > 0
      ? gt`${plural(
          { count: props.hidden },
          {
            one: part`Show ${{ count: props.hidden }} more`,
            other: part`Show ${{ count: props.hidden }} more`,
          },
        )}`
      : gt`Show less`;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={props.onPress}
      style={({ pressed }) => [
        styles.projectMoreRow,
        {
          marginHorizontal: margin,
          paddingLeft: textInset,
          paddingRight: props.edge - margin - TRAILING_INK,
          opacity: pressed ? 0.55 : 1,
        },
      ]}
    >
      <View pointerEvents="none" style={[styles.branch, styles.branchEnd, { left: guide }]} />
      <MText variant="footnote" weight="500" style={{ color: tint }} numberOfLines={1}>
        {label}
      </MText>
    </Pressable>
  );
}

/** A project's icon beside a title or in a list: one drawing of it everywhere. */

/** Where the roomy rows stand: a phone's drawer, or the flat Duo's sidebar either way up. */
export type ConversationPlace = "drawer" | "upright" | "landscape";

/** Upright the sidebar is 40% of the window, so the row gives its margins to the words. */
const CONVERSATION_PLACES = {
  drawer: { face: 46, row: null },
  upright: { face: 40, row: { gap: 11, marginHorizontal: 8, paddingLeft: 8, paddingRight: 12 } },
  landscape: {
    face: 45,
    row: { gap: 14.5, marginHorizontal: 10, paddingLeft: 11.5, paddingRight: 13 },
  },
} as const;

export function conversationPlaceRow(place: ConversationPlace) {
  return CONVERSATION_PLACES[place].row;
}

export const conversationRow = {
  flexDirection: "row",
  alignItems: "center",
  gap: 14,
  minHeight: 72,
  paddingVertical: 13,
  paddingHorizontal: 12,
  marginHorizontal: 12,
  marginVertical: 1,
  borderRadius: 19,
  borderCurve: "continuous",
} as const;

/** The roomy sidebar's face, whose column its one-line rows centre their glyphs on. */
export function conversationFace(place: ConversationPlace): number {
  return CONVERSATION_PLACES[place].face;
}

/** Upright, larger text leaves a title six letters beside its time, so the time goes under it. */
export function useConversationStacked(place: ConversationPlace): boolean {
  const accessibility = useAccessibilityTextSize();
  const { fontScale } = useWindowDimensions();
  return accessibility || (place === "upright" && fontScale > 1.2);
}

/** Where the roomy rows' words start. */
export function conversationText(place: ConversationPlace): number {
  const { face, row } = CONVERSATION_PLACES[place];
  const { gap, marginHorizontal } = row ?? conversationRow;
  return marginHorizontal + (row?.paddingLeft ?? conversationRow.paddingHorizontal) + face + gap;
}

/** What a sideways sidebar this wide leaves a row's title and its time. */
export function landscapeTitleRoom(sidebar: number): number {
  const { marginHorizontal, paddingRight } = CONVERSATION_PLACES.landscape.row;
  return sidebar - conversationText("landscape") - paddingRight - marginHorizontal;
}

/** The roomy sidebar's row, for a chat and a bot alike: Messages' face, a title and one line. */
export function ConversationContent(props: {
  readonly title: string;
  readonly unread: boolean;
  /** What follows the title's words. */
  readonly marks?: ReactNode;
  /** Null where line two says it. */
  readonly time: ChatRowTime | null;
  readonly avatar: ReactNode;
  readonly mark: MatterState | null;
  readonly ground: ColorValue;
  /** The time under the words, and room for a longer title. */
  readonly stacked: boolean;
  /** Line two. */
  readonly children: ReactNode;
}) {
  const { stacked } = props;
  const said = useChatRowTimeLabel()(props.time);
  const time = said ? (
    <MText variant="rowTime" numberOfLines={1} style={styles.time}>
      {said}
    </MText>
  ) : null;
  return (
    <>
      <View>
        {props.avatar}
        <View style={styles.conversationMark}>
          <MStateMark state={props.mark} ground={props.ground} />
        </View>
      </View>
      <View style={[styles.body, styles.conversationBody]}>
        <View style={styles.titleLine}>
          <MText
            variant="rowTitle"
            weight={props.unread ? "600" : undefined}
            numberOfLines={stacked ? 3 : 1}
            style={props.marks ? styles.titleHug : styles.label}
          >
            {props.title}
          </MText>
          {props.marks}
          {stacked ? null : time}
        </View>
        {props.children}
        {stacked ? time : null}
      </View>
    </>
  );
}

interface DrawerChatRowProps {
  readonly messenger?: boolean;
  readonly place: ConversationPlace;
  /** The sideways sidebar's width for a title and its time. */
  readonly titleRoom?: number | undefined;
  readonly outline?: boolean;
  readonly entry: DrawerChat;
  readonly selected: boolean;
  readonly edge: number;
  readonly project: EnvironmentProject | undefined;
  readonly selecting: boolean;
  /** Absent where the row only opens. Read in the row, so the memo holds across list updates. */
  readonly shell: EnvironmentThreadShell | undefined;
  readonly actionsFor: (
    thread: EnvironmentThreadShell,
    state: ChatRowState,
  ) => ChatRowActionSet | undefined;
  readonly onAction: (thread: EnvironmentThreadShell, id: string) => void;
  /** Off where a sideways drag moves the sidebar, whose rows keep their actions in the menu. */
  readonly swipes: boolean;
  readonly onOpen: (entry: DrawerChat) => void;
}

function DrawerChatRowView(props: DrawerChatRowProps) {
  const dark = useColorScheme() === "dark";
  const scale = useMatterGlyphScale();
  const stacked = useAccessibilityTextSize();
  const selectedFill = useSelectionFill();
  const beside = props.place !== "drawer";
  const rowStacked = useConversationStacked(props.place);
  const conversationSelectedFill = useConversationSelectionFill(beside);
  const ground = useSidebarSurface(beside).ground;
  const [menuOpen, setMenuOpen] = useState(false);
  const gt = useGT();
  const { preview, state, tell } = props.entry;
  const time = useChatRowTimeLabel()(props.entry.time);
  const { item, grouped, nested, lastInGroup } = props.entry;
  const { fontScale } = useWindowDimensions();
  // Under about 300pt a title beside its time keeps nine letters, so the time ends line two; in
  // the wider sideways sidebar only a title that would be cut moves it. A bot's short name leaves
  // the time its place, and its line keeps its words.
  const timeUnder =
    !rowStacked &&
    (props.place === "upright" ||
      (props.titleRoom !== undefined &&
        !titleFitsBesideTime({
          title: item.title,
          unread: item.unread,
          marks: titleMarkCount(item),
          time,
          ticks: props.entry.time?.kind === "elapsed",
          room: props.titleRoom,
          textScale: fontScale,
        })));
  const accessibilityLabel = useChatRowLabel(props.entry, {
    place: nested
      ? gt({ context: "a chat row nested under the chat that started it" })`Subagent`
      : null,
  });
  const { shell } = props;
  const actionSet = shell && !props.selecting ? props.actionsFor(shell, item) : undefined;
  const act = (id: string) => {
    closeOpenChatRow();
    if (shell) props.onAction(shell, id);
  };
  // VoiceOver reaches what a long press offers through the rotor.
  const accessibilityActions = actionSet
    ? [...actionSet.leading, ...actionSet.trailing].flatMap((action) =>
        action.menu ? [] : [{ name: action.id, label: action.label }],
      )
    : undefined;
  const margin = chatPillMargin(props.edge);
  // Under its project's header a chat at rest has only its title to say, and centres on it.
  const oneLine =
    !stacked &&
    state.tone === "idle" &&
    tell === null &&
    (props.outline
      ? preview.kind === "reply" || preview.kind === "none"
      : (grouped || nested) && preview.kind === "none" && item.pullRequest === null);
  const gutter = gutterWidth(scale);
  const tile = tileSize(scale);
  const tiled = !props.outline && !nested && !grouped;
  // The header's tile starts on the content edge; the tree guide drops dead-center under it.
  const guide = props.edge - margin + folderWidth(scale) / 2;
  const pillLeft = guide + 5;
  const outlineSpacer = pillLeft - PILL_PAD + 5 + (nested ? OUTLINE_STEP : 0);
  const mark = chatMark(props.entry);
  const timeText = time ? (
    <MText variant="rowTime" numberOfLines={1} style={styles.time}>
      {time}
    </MText>
  ) : null;
  const row = (
    <Pressable
      accessibilityRole={props.selecting ? "checkbox" : "button"}
      accessibilityLabel={accessibilityLabel}
      accessibilityState={
        props.selecting
          ? { checked: props.selected }
          : props.selected
            ? { selected: true }
            : undefined
      }
      accessibilityActions={accessibilityActions}
      onAccessibilityAction={(event) => act(event.nativeEvent.actionName)}
      onPressIn={() => {
        if (!props.selecting) preloadChat(item.ref);
      }}
      onPress={() => props.onOpen(props.entry)}
      style={
        props.messenger
          ? [conversationRow, conversationPlaceRow(props.place)]
          : [
              styles.chatRow,
              oneLine ? styles.chatRowOneLine : props.outline ? styles.outlineRow : null,
              oneLine && styles.oneLine,
              { marginHorizontal: margin, paddingRight: props.edge - margin - TRAILING_INK },
            ]
      }
    >
      {({ pressed }) => (
        <>
          {pressed || props.selected || menuOpen ? (
            <View
              style={[
                styles.chatPill,
                props.messenger && { borderRadius: conversationRow.borderRadius },
                props.outline && {
                  left: pillLeft,
                  top: 1.5,
                  bottom: 1.5,
                  borderRadius: MatterRadius.control,
                },
                {
                  backgroundColor: props.messenger
                    ? pressed && !props.selected
                      ? CONVERSATION_PRESSED
                      : conversationSelectedFill
                    : pressed || !props.selected
                      ? PRESSED
                      : selectedFill,
                },
              ]}
            />
          ) : null}
          {props.selecting ? (
            <View style={{ width: 32, alignItems: "center" }}>
              <MSymbol
                name={props.selected ? "checkmark.circle.fill" : "circle"}
                size={20}
                color={props.selected ? "ink" : "secondaryInk"}
              />
            </View>
          ) : props.messenger ? null : props.outline ? (
            <>
              <View
                pointerEvents="none"
                style={[styles.branch, lastInGroup && styles.branchLast, { left: guide }]}
              />
              <View style={{ width: outlineSpacer }} />
              <View
                style={[
                  styles.outlineStatus,
                  {
                    width: outlineStatusWidth(scale),
                    height: TITLE_LINE * scale,
                  },
                ]}
              >
                <MStateMark state={mark} />
              </View>
            </>
          ) : (
            <>
              {tiled ? null : (
                <View style={{ width: tile + TILE_GAP + (nested ? gutter + GUTTER_GAP : 0) }} />
              )}
              {/* Beside a tile the mark centres on the row, as Messages' unread dot does by its
                  avatar; else, and at accessibility sizes, on the title's first line. */}
              <View
                style={[
                  styles.gutter,
                  { width: gutter, height: TITLE_LINE * scale },
                  tiled && !stacked && styles.centred,
                ]}
              >
                <MStateMark state={mark} />
              </View>
            </>
          )}
          {props.messenger ? (
            <ConversationContent
              title={item.title}
              unread={item.unread}
              marks={hasTitleMarks(item) ? <ChatTitleMarks item={item} /> : null}
              time={timeUnder ? null : props.entry.time}
              avatar={<ProjectFace project={props.project} size={conversationFace(props.place)} />}
              mark={mark}
              ground={ground}
              stacked={rowStacked}
            >
              <ChatRowLine
                entry={props.entry}
                variant="rowDetail"
                stacked={rowStacked}
                end={timeUnder ? time : null}
                projectNamed={grouped || nested}
              />
            </ConversationContent>
          ) : (
            <>
              {tiled && !props.selecting ? (
                <View style={stacked ? styles.rowTileTop : styles.rowTile}>
                  <ProjectFace project={props.project} size={tile} />
                </View>
              ) : null}
              <View style={styles.body}>
                <View style={styles.titleLine}>
                  <MText
                    variant="subheadline"
                    weight={item.unread ? "600" : undefined}
                    numberOfLines={stacked ? 3 : 1}
                    style={[
                      hasTitleMarks(item) ? styles.titleHug : styles.label,
                      nested && { color: MatterColors.secondaryLabel },
                    ]}
                  >
                    {item.title}
                  </MText>
                  <ChatTitleMarks item={item} />
                  {stacked ? null : timeText}
                </View>
                {oneLine ? null : (
                  <ChatRowLine
                    entry={props.entry}
                    variant="footnote"
                    stacked={stacked}
                    projectNamed={grouped || nested}
                  />
                )}
                {/* At accessibility sizes the time takes its own line so titles keep their width. */}
                {stacked ? timeText : null}
              </View>
            </>
          )}
        </>
      )}
    </Pressable>
  );
  if (!actionSet) return row;
  const withMenu = (
    <AccessibleMenuView
      accessible
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={props.selected ? { selected: true } : undefined}
      onAccessibilityTap={() => props.onOpen(props.entry)}
      accessibilityActions={accessibilityActions}
      onAccessibilityAction={(event) => act(event.nativeEvent.actionName)}
      actions={[
        {
          id: "select-thread",
          title: gt({ context: "verb, enters multi-select mode for threads" })`Select`,
          image: "checkmark.circle",
        },
        ...actionSet.menu,
      ]}
      title={item.title}
      themeVariant={dark ? "dark" : "light"}
      shouldOpenOnLongPress
      onOpenMenu={() => setMenuOpen(true)}
      onCloseMenu={() => setMenuOpen(false)}
      onPressAction={({ nativeEvent }) => act(nativeEvent.event)}
    >
      {row}
    </AccessibleMenuView>
  );
  if (!props.swipes) return withMenu;
  return (
    <ChatSwipe ground={ground} actionSet={actionSet} act={act}>
      {withMenu}
    </ChatSwipe>
  );
}

/** What the row draws; the list rebuilds every entry on each thread update. */
function looks(entry: DrawerChat) {
  const { item } = entry;
  return JSON.stringify([
    entry.state.tone,
    entry.pinned,
    entry.grouped,
    entry.nested,
    entry.preview,
    entry.time,
    entry.tell,
    entry.workingSubagents,
    entry.lastInGroup,
    item.title,
    item.orchestrator,
    item.interactionMode,
    item.unread,
    item.pinned,
    item.settled,
    item.snoozed,
    item.pullRequest,
    item.projectKey,
    item.projectName,
    item.runningSince,
  ]);
}

export const DrawerChatRow = memo(DrawerChatRowView, (before, after) => {
  for (const name of Object.keys({ ...before, ...after }) as Array<keyof typeof before>) {
    if (name === "entry") continue;
    if (!Object.is(before[name], after[name])) return false;
  }
  return before.entry.key === after.entry.key && looks(before.entry) === looks(after.entry);
});

const CONVERSATION_FACE = { size: 46, radius: projectFaceRadius(46) };

/** The sidebar's chats still on their way, at the rows' own places and heights. */
export function DrawerRowsLoading(props: { readonly edge: number; readonly messenger: boolean }) {
  const scale = useMatterGlyphScale();
  const tile = tileSize(scale);
  const margin = chatPillMargin(props.edge);
  return (
    <MSkeletonGroup>
      {Array.from({ length: 7 }, (_, index) => (
        <MSkeletonRow
          key={index}
          index={index}
          face={
            props.messenger
              ? { ...CONVERSATION_FACE, fixed: true }
              : { size: tile, radius: projectFaceRadius(tile), fixed: true }
          }
          title={props.messenger ? "rowTitle" : "subheadline"}
          detail={props.messenger ? "rowDetail" : "footnote"}
          style={
            props.messenger
              ? conversationRow
              : {
                  minHeight: CHAT_ROW,
                  gap: TILE_GAP,
                  paddingVertical: 9,
                  marginHorizontal: margin,
                  paddingLeft: PILL_PAD + gutterWidth(scale) + GUTTER_GAP,
                  paddingRight: props.edge - margin,
                }
          }
        />
      ))}
    </MSkeletonGroup>
  );
}

const styles = StyleSheet.create({
  navRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: TILE_GAP,
    minHeight: NAV_ROW,
    paddingVertical: 4,
  },
  navRowFlush: { gap: 10 },
  navRowConversation: {
    gap: conversationRow.gap,
    marginHorizontal: conversationRow.marginHorizontal,
    paddingLeft: conversationRow.paddingHorizontal,
    paddingRight: conversationRow.paddingHorizontal,
  },
  navPill: {
    ...StyleSheet.absoluteFill,
    borderRadius: MatterRadius.control,
    borderCurve: "continuous",
  },
  lane: { alignItems: "center", justifyContent: "center" },
  laneTop: { alignSelf: "flex-start", paddingTop: 4 },
  label: { flex: 1, minWidth: 0 },
  /** The marks follow the title's words, so the title hugs them. */
  titleHug: { flex: 0, flexShrink: 1 },
  body: { flex: 1, minWidth: 0 },
  chatRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    minHeight: CHAT_ROW,
    paddingLeft: PILL_PAD,
    paddingVertical: 9,
  },
  chatRowOneLine: { minHeight: CHAT_ROW_ONE_LINE, paddingVertical: 5 },
  outlineRow: { minHeight: OUTLINE_ROW, paddingVertical: 5 },
  oneLine: { alignItems: "center" },
  time: { flexShrink: 0 },
  branch: {
    position: "absolute",
    top: 0,
    bottom: 0,
    width: StyleSheet.hairlineWidth,
    backgroundColor: MatterColors.separator,
  },
  branchLast: { bottom: 9 },
  branchEnd: { bottom: 14 },
  outlineStatus: {
    alignItems: "center",
    justifyContent: "center",
    marginRight: OUTLINE_STATUS_GAP,
  },
  projectHeader: { paddingTop: 0, paddingBottom: 0, minHeight: PROJECT_HEADER },
  headerTitle: { flexShrink: 1 },
  projectSelectedPill: {
    position: "absolute",
    top: 2,
    bottom: 2,
    borderRadius: MatterRadius.control,
    borderCurve: "continuous",
    overflow: "hidden",
  },
  projectMoreRow: {
    flexDirection: "row",
    alignItems: "center",
    minHeight: PROJECT_MORE_ROW,
    paddingVertical: 4,
  },
  chatPill: {
    ...StyleSheet.absoluteFill,
    borderRadius: MatterRadius.item,
    borderCurve: "continuous",
    overflow: "hidden",
  },
  gutter: { alignItems: "center", justifyContent: "center", marginRight: GUTTER_GAP },
  centred: { alignSelf: "center" },
  rowTile: { alignSelf: "center", marginRight: TILE_GAP },
  rowTileTop: { marginRight: TILE_GAP },
  titleLine: { flexDirection: "row", alignItems: "center", gap: 6 },
  conversationBody: { gap: 3 },
  conversationMark: { position: "absolute", right: -1, bottom: -1 },
  header: { flexDirection: "row", alignItems: "center", gap: 8 },
  headerMeta: { flexDirection: "row", alignItems: "center", gap: 6, flexShrink: 0 },
  subagentCount: { flexDirection: "row", alignItems: "center", gap: 4, flexShrink: 0 },
});
