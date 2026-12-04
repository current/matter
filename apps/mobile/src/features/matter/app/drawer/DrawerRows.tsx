import type {
  EnvironmentProject,
  EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/models";
import { MenuView } from "@react-native-menu/menu";
import type { SFSymbol, SymbolWeight } from "expo-symbols";
import { useGT, useMessages } from "gt-react-native";
import { memo, useState, type ReactNode } from "react";
import {
  ActivityIndicator,
  PlatformColor,
  Pressable,
  StyleSheet,
  useColorScheme,
  View,
} from "react-native";

import { ProjectFavicon } from "../../../../components/ProjectFavicon";
import { ProviderIcon } from "../../../../components/ProviderIcon";
import { matterTimelineStateLabel } from "../../timeline/matterTimelineCopy";
import type { ChatRowActionSet, ChatRowState } from "../chats/chatRowActions";
import { MSymbol } from "../ui/MSymbol";
import { MText } from "../ui/MText";
import { NeedsYouBadge, useNeedsYouText } from "../ui/NeedsYouBadge";
import { MatterColors, useAccessibilityTextSize, useMatterGlyphScale } from "../ui/tokens";
import type { DrawerChatsEntry } from "./drawerChats";

type DrawerChat = Extract<DrawerChatsEntry, { type: "chat" }>;

/** Claude's rows: a glyph in a fixed lane, then the label in body text. */
const ROW_HEIGHT = 50;
const GLYPH = 22;
const LANE = 28;
const DOT = 8;
/** A chat's project icon, as the classic rows show it, a size under theirs. */
const CHAT_ICON = 26;
/** Headers start where the lane's glyphs do (a 22pt glyph centred in the 28pt lane). */
export const DRAWER_HEADER_INSET = (LANE - GLYPH) / 2;

/**
 * One plain row: glyph lane, label, optional trailing mark. Pressing tints a rounded inset, as a
 * UIKit sidebar cell does. The row shown now keeps a quieter fill, as a selected sidebar cell does;
 * bold would read as unread.
 */
function DrawerRowFrame(props: {
  readonly glyph: ReactNode;
  readonly label: string;
  /** A chat's second line: where it runs (provider · project · branch). */
  readonly detail?: string | null;
  /** Line two's trailing mark (a chat's state or unread dot). */
  readonly detailTrailing?: ReactNode;
  readonly selected: boolean;
  /** A row whose menu is open keeps the fill while it shows. */
  readonly filled?: boolean;
  readonly trailing?: ReactNode;
  /** A chat's age; at accessibility sizes it takes its own last line so the title keeps the width. */
  readonly meta?: string;
  readonly margin: number;
  readonly accessibilityLabel: string;
  readonly accessibilityActions?: ReadonlyArray<{ readonly name: string; readonly label: string }>;
  readonly onAccessibilityAction?: (name: string) => void;
  readonly onPress: () => void;
}) {
  const scale = useMatterGlyphScale();
  const stacked = useAccessibilityTextSize();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={props.accessibilityLabel}
      accessibilityState={props.selected ? { selected: true } : undefined}
      accessibilityActions={props.accessibilityActions}
      onAccessibilityAction={(event) => props.onAccessibilityAction?.(event.nativeEvent.actionName)}
      onPress={props.onPress}
      style={[styles.row, { marginHorizontal: props.margin - 10 }]}
    >
      {({ pressed }) => (
        <>
          {pressed || props.selected || props.filled ? (
            <View
              style={[
                styles.highlight,
                {
                  backgroundColor: pressed
                    ? PlatformColor("secondarySystemFill")
                    : MatterColors.fill,
                },
              ]}
            />
          ) : null}
          <View
            style={[
              styles.lane,
              stacked ? styles.laneTop : null,
              {
                width: Math.max(
                  LANE,
                  GLYPH * scale + 6,
                  Math.round(CHAT_ICON * Math.min(1.75, scale)),
                ),
              },
            ]}
          >
            {props.glyph}
          </View>
          <View style={styles.body}>
            <View style={styles.line}>
              <MText numberOfLines={stacked ? 2 : 1} style={styles.label}>
                {props.label}
              </MText>
              {props.trailing ? <View style={styles.trailing}>{props.trailing}</View> : null}
              {props.meta && !stacked ? (
                <MText variant="subheadline" color="secondaryLabel">
                  {props.meta}
                </MText>
              ) : null}
            </View>
            {props.detail || props.detailTrailing ? (
              <View style={styles.line}>
                <MText
                  variant="subheadline"
                  color="secondaryLabel"
                  numberOfLines={1}
                  style={styles.label}
                >
                  {props.detail}
                </MText>
                {props.detailTrailing && !stacked ? (
                  <View style={styles.trailing}>{props.detailTrailing}</View>
                ) : null}
              </View>
            ) : null}
            {props.meta && stacked ? (
              <View style={styles.line}>
                <MText
                  variant="subheadline"
                  color="secondaryLabel"
                  numberOfLines={1}
                  style={styles.label}
                >
                  {props.meta}
                </MText>
                {props.detailTrailing ? (
                  <View style={styles.trailing}>{props.detailTrailing}</View>
                ) : null}
              </View>
            ) : null}
          </View>
        </>
      )}
    </Pressable>
  );
}

/** A section the drawer opens: Tasks, Pull Requests, Usage, Settings, Canvas. */
export function DrawerDestinationRow(props: {
  readonly icon: SFSymbol;
  readonly title: string;
  readonly selected: boolean;
  /** A glyph drawn in thinner strokes than the rest (the pull request's) steps up a weight. */
  readonly weight?: SymbolWeight;
  readonly margin: number;
  /** A red count at the row's end (Needs You's waiting chats). */
  readonly badge?: number;
  readonly onPress: () => void;
}) {
  const scale = useMatterGlyphScale();
  const badgeText = useNeedsYouText(props.badge ?? 0);
  return (
    <DrawerRowFrame
      glyph={
        <MSymbol
          name={props.icon}
          size={GLYPH * scale}
          weight={props.selected ? "medium" : (props.weight ?? "light")}
          color="label"
        />
      }
      label={props.title}
      selected={props.selected}
      margin={props.margin}
      trailing={props.badge ? <NeedsYouBadge count={props.badge} /> : undefined}
      accessibilityLabel={[props.title, badgeText].filter(Boolean).join(", ")}
      onPress={props.onPress}
    />
  );
}

/** Pinned's and Recents' small grey header; Pinned folds from its chevron. */
export function DrawerSectionHeader(props: {
  readonly title: string;
  readonly margin: number;
  readonly open?: boolean;
  readonly onToggle?: () => void;
  readonly trailing?: ReactNode;
}) {
  const scale = useMatterGlyphScale();
  const content = (
    <>
      <MText variant="subheadline" color="secondaryLabel" style={styles.label}>
        {props.title}
      </MText>
      {props.trailing}
      {props.onToggle ? (
        <MSymbol
          name={props.open ? "chevron.up" : "chevron.down"}
          size={13 * scale}
          weight="medium"
          color="secondaryLabel"
        />
      ) : null}
    </>
  );
  const style = [
    styles.header,
    { paddingLeft: props.margin + DRAWER_HEADER_INSET, paddingRight: props.margin + 4 },
  ];
  if (!props.onToggle) {
    return (
      <View accessibilityRole="header" style={style}>
        {content}
      </View>
    );
  }
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={props.title}
      accessibilityState={{ expanded: props.open ?? false }}
      onPress={props.onToggle}
      style={({ pressed }) => [style, { opacity: pressed ? 0.6 : 1 }]}
    >
      {content}
    </Pressable>
  );
}

/**
 * What a chat row ends in: what it waits on or is doing, else Claude's blue unread dot. Idle,
 * read chats end in nothing.
 */
function ChatMark(props: { readonly entry: DrawerChat }) {
  const scale = useMatterGlyphScale();
  const { state, item } = props.entry;
  const size = 15 * scale;
  switch (state.tone) {
    case "needs":
      return <MSymbol name="exclamationmark.circle.fill" size={size} color="orange" />;
    case "failed":
      return <MSymbol name="exclamationmark.triangle.fill" size={size} color="red" />;
    case "running":
      return <ActivityIndicator size="small" color={MatterColors.secondaryLabel} />;
    case "background":
      return <MSymbol name="hourglass" size={size} weight="medium" color="secondaryLabel" />;
    case "idle": {
      if (!item.unread) return null;
      const dot = Math.round(DOT * Math.min(2, scale));
      return (
        <View
          style={{
            width: dot,
            height: dot,
            borderRadius: dot / 2,
            backgroundColor: MatterColors.blue,
          }}
        />
      );
    }
  }
}

function DrawerChatRowView(props: {
  readonly entry: DrawerChat;
  readonly selected: boolean;
  readonly margin: number;
  readonly project: EnvironmentProject | undefined;
  readonly shell: EnvironmentThreadShell | undefined;
  readonly actionsFor: (thread: EnvironmentThreadShell, state: ChatRowState) => ChatRowActionSet;
  readonly onAction: (thread: EnvironmentThreadShell, id: string) => void;
  readonly onOpen: (entry: DrawerChat) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const dark = useColorScheme() === "dark";
  const scale = useMatterGlyphScale();
  const [menuOpen, setMenuOpen] = useState(false);
  const { item, state } = props.entry;
  const label = matterTimelineStateLabel(
    { tone: state.tone, needsKind: state.tone === "needs" ? state.kind : null },
    m,
  );
  const actionSet = props.shell
    ? props.actionsFor(props.shell, {
        settled: item.settled,
        snoozed: item.snoozed,
        unread: item.unread,
      })
    : undefined;
  const act = (id: string) => {
    if (props.shell) props.onAction(props.shell, id);
  };
  // VoiceOver reaches what a long press offers through the rotor.
  const accessibilityActions = actionSet
    ? [...actionSet.leading, ...actionSet.trailing].flatMap((action) =>
        action.menu ? [] : [{ name: action.id, label: action.label }],
      )
    : undefined;
  const row = (
    <DrawerRowFrame
      glyph={
        <View style={{ opacity: item.snoozed ? 0.5 : 1 }}>
          {props.project ? (
            <ProjectFavicon
              environmentId={props.project.environmentId}
              faviconPath={props.project.faviconPath}
              projectIcon={props.project.projectIcon}
              projectTitle={props.project.title}
              workspaceRoot={props.project.workspaceRoot}
              size={Math.round(CHAT_ICON * Math.min(1.75, scale))}
            />
          ) : (
            <ProviderIcon
              provider={item.driver ?? undefined}
              size={Math.round(CHAT_ICON * Math.min(1.75, scale))}
            />
          )}
        </View>
      }
      label={item.title}
      detail={props.entry.detail}
      detailTrailing={<ChatMark entry={props.entry} />}
      selected={props.selected}
      filled={menuOpen}
      meta={"elapsed" in state ? state.elapsed : state.age}
      margin={props.margin}
      accessibilityLabel={[
        item.title,
        props.entry.pinned ? gt`Pinned` : null,
        item.unread && state.tone !== "needs" ? gt`Unread` : null,
        label,
        props.entry.detail,
      ]
        .filter(Boolean)
        .join(", ")}
      accessibilityActions={accessibilityActions}
      onAccessibilityAction={act}
      onPress={() => props.onOpen(props.entry)}
    />
  );
  if (!actionSet) return row;
  return (
    <MenuView
      actions={[...actionSet.menu]}
      title={item.title}
      themeVariant={dark ? "dark" : "light"}
      shouldOpenOnLongPress
      onOpenMenu={() => setMenuOpen(true)}
      onCloseMenu={() => setMenuOpen(false)}
      onPressAction={({ nativeEvent }) => act(nativeEvent.event)}
    >
      {row}
    </MenuView>
  );
}

/** What the row draws; the list rebuilds every entry on each thread update. */
function looks(entry: DrawerChat) {
  const { item } = entry;
  return JSON.stringify([
    entry.state,
    entry.pinned,
    entry.detail,
    item.title,
    item.unread,
    item.settled,
    item.snoozed,
    item.driver,
    item.projectKey,
  ]);
}

export const DrawerChatRow = memo(DrawerChatRowView, (before, after) => {
  for (const name of Object.keys({ ...before, ...after }) as Array<keyof typeof before>) {
    if (name === "entry") continue;
    if (!Object.is(before[name], after[name])) return false;
  }
  return before.entry.key === after.entry.key && looks(before.entry) === looks(after.entry);
});

const styles = StyleSheet.create({
  row: {
    minHeight: ROW_HEIGHT,
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  highlight: {
    ...StyleSheet.absoluteFill,
    borderRadius: 12,
    borderCurve: "continuous",
  },
  lane: { alignItems: "center", justifyContent: "center" },
  laneTop: { alignSelf: "flex-start", paddingTop: 4 },
  label: { flex: 1, minWidth: 0 },
  body: { flex: 1, minWidth: 0, gap: 1 },
  line: { flexDirection: "row", alignItems: "center", gap: 8 },
  trailing: { minWidth: 20, alignItems: "flex-end", justifyContent: "center" },
  header: {
    minHeight: 44,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingTop: 14,
    paddingBottom: 10,
  },
});
