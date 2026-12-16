import { useAtomValue } from "@effect/atom-react";
import type {
  EnvironmentProject,
  EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/models";
import { isProjectFaviconFallbackUrl } from "@t3tools/shared/projectFavicon";
import { Atom } from "effect/reactivity";
import type { SFSymbol } from "expo-symbols";
import { useGT, useLocale, useMessages } from "gt-react-native";
import { memo, useState, type ReactNode } from "react";
import {
  ActivityIndicator,
  PlatformColor,
  Pressable,
  StyleSheet,
  useColorScheme,
  View,
  type ColorValue,
} from "react-native";

import { ProjectFavicon } from "../../../../components/ProjectFavicon";
import { resolveProjectFaviconColorScheme } from "@t3tools/shared/projectFaviconColorScheme";
import { projectFaviconUrlAtom } from "../../../../state/assets";
import type { ChatRowActionSet, ChatRowState } from "../chats/chatRowActions";
import { preloadChat } from "../navigation/useOpenChat";
import { AccessibleMenuView } from "../ui/AccessibleMenuView";
import { MSymbol } from "../ui/MSymbol";
import { MText } from "../ui/MText";
import { NeedsYouBadge, useNeedsYouText } from "../ui/NeedsYouBadge";
import {
  MatterColors,
  useAccessibilityTextSize,
  useMatterGlyphScale,
  useMatterTint,
} from "../ui/tokens";
import type { ChatPreview, ChatRowTime } from "./chatPreview";
import { chatPreviewText } from "./chatPreviewText";
import type { DrawerChatsEntry } from "./drawerChats";
import { useLightSquareFavicon } from "./faviconGround";
import { projectTileSymbol, projectTileTint } from "./projectTile";

export type DrawerChat = Extract<DrawerChatsEntry, { type: "chat" }>;

/**
 * Apple's sidebar anatomy (Files, Mail, Notes): one glyph column and one text column, with one pitch
 * per row kind. Every row leads with the status gutter, where Messages keeps its unread dot, then
 * the glyph column (a lone chat's project tile, a destination's glyph centred on it), then its words.
 * Section headers and the wordmark sit on the content edge.
 */
const NAV_ROW = 44;
const CHAT_ROW = 56;
export const SIDEBAR_GLYPH = 20;
const CHAT_TILE = 24;
const TILE_GAP = 10;
const GUTTER = 12;
const GUTTER_GAP = 6;
const DOT = 9;
/** Subheadline's line: the gutter's height, centred on the row or on the title's first line. */
const TITLE_LINE = 20;
/** A pill's padding before the gutter. Its trailing padding ends the row on the content edge. */
const PILL_PAD = 6;
const PILL_RADIUS = 14;
/** Trailing times, counts and chevrons carry ~1pt of side bearing; this lands their ink on the edge. */
const TRAILING_INK = 1;
const NAV_PILL_RADIUS = 10;
/** Gap between a project folder and its name. */
const FOLDER_GAP = 10;
/** How far a subagent's title steps in under its parent's, in a project's outline. */
const OUTLINE_STEP = 14;

function folderWidth(scale: number): number {
  return Math.round(SIDEBAR_GLYPH * Math.min(1.75, scale));
}

const SELECTED_LIGHT = PlatformColor("systemFill");
const SELECTED_DARK = PlatformColor("tertiarySystemFill");
const PRESSED = PlatformColor("quaternarySystemFill");

/** The selection pill's fill: a step stronger in light, so it reads on the sidebar there too. */
function useSelectionFill() {
  return useColorScheme() === "dark" ? SELECTED_DARK : SELECTED_LIGHT;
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
  return Math.round(GUTTER * Math.min(1.6, scale));
}
function tileSize(scale: number): number {
  return Math.round(CHAT_TILE * Math.min(1.75, scale));
}

/** The column every row's words start on: chat titles and destination labels alike. */
export function sidebarTextInset(edge: number, scale: number): number {
  return (
    chatPillMargin(edge) + PILL_PAD + gutterWidth(scale) + GUTTER_GAP + tileSize(scale) + TILE_GAP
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
  readonly onPress: () => void;
}) {
  const scale = useMatterGlyphScale();
  const tint = useMatterTint();
  const stacked = useAccessibilityTextSize();
  const selectedFill = useSelectionFill();
  const badgeText = useNeedsYouText(props.badge ?? 0);
  const margin = chatPillMargin(props.edge);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={[props.title, badgeText].filter(Boolean).join(", ")}
      accessibilityState={props.selected ? { selected: true } : undefined}
      onPress={props.onPress}
      style={[
        styles.navRow,
        {
          marginHorizontal: margin,
          paddingLeft: PILL_PAD + gutterWidth(scale) + GUTTER_GAP,
          paddingRight: props.edge - margin - TRAILING_INK,
        },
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
          <View style={[styles.lane, { width: tileSize(scale) }, stacked && styles.laneTop]}>
            <MSymbol name={props.icon} size={SIDEBAR_GLYPH * scale} tintColor={tint} />
          </View>
          <MText variant="subheadline" numberOfLines={stacked ? 2 : 1} style={styles.label}>
            {props.title}
          </MText>
          {props.badge ? <NeedsYouBadge count={props.badge} /> : null}
        </>
      )}
    </Pressable>
  );
}

/**
 * A section's header, quiet as Mail's mailbox sections: on the content edge with the wordmark, the
 * rows indented under it, folding from the chevron that ends where their times end.
 */
export function SidebarSectionHeader(props: {
  readonly project?: boolean;
  readonly title: string;
  readonly edge: number;
  readonly open?: boolean;
  readonly onToggle?: () => void;
  readonly trailing?: ReactNode;
}) {
  const gt = useGT();
  const scale = useMatterGlyphScale();
  const [pressed, setPressed] = useState(false);
  const folderTint = useMatterTint();
  const toggles = props.onToggle !== undefined;
  const faded = { opacity: pressed ? 0.6 : 1 };
  // The fold's button lies under the words, so a trailing control (the filter's chip) stays its
  // own VoiceOver element instead of being swallowed by the header's.
  return (
    <View
      style={[
        styles.header,
        props.project ? styles.projectHeader : null,
        { paddingLeft: props.edge, paddingRight: props.edge - TRAILING_INK },
      ]}
    >
      {toggles ? (
        <Pressable
          // A heading, so VoiceOver's rotor walks the sections; double tap still folds it.
          accessibilityRole="header"
          accessibilityLabel={props.title}
          accessibilityState={{ expanded: props.open ?? false }}
          // React Native names only the open state.
          accessibilityValue={props.open ? undefined : { text: gt`collapsed` }}
          onPress={props.onToggle}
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
          <View style={{ width: folderWidth(scale), alignItems: "center" }}>
            <MSymbol name="folder" size={SIDEBAR_GLYPH * scale} tintColor={folderTint} />
          </View>
        ) : null}
        <MText
          variant={props.project ? "subheadline" : "footnote"}
          numberOfLines={props.project ? 1 : undefined}
          style={props.project ? { flexShrink: 1 } : undefined}
          weight={props.project ? "500" : "600"}
          color={props.project ? "label" : "secondaryLabel"}
          accessibilityRole={toggles ? undefined : "header"}
        >
          {props.title}
        </MText>
      </View>
      {props.trailing}
      {toggles ? (
        <View pointerEvents="none" accessibilityElementsHidden style={faded}>
          <MSymbol
            name={props.open ? "chevron.down" : "chevron.right"}
            size={11 * scale}
            weight="semibold"
            color="tertiaryLabel"
          />
        </View>
      ) : null}
    </View>
  );
}

const NO_FAVICON = Atom.make<string | null>(null);

const TILE_GLYPH = "#FFFFFF";
const NO_PROJECT_TINT = PlatformColor("systemGray");

function projectTint(project: EnvironmentProject): ColorValue {
  return PlatformColor(projectTileTint(project));
}

/**
 * A chat's tile: its project's favicon, else the project's SF Symbol in white on its colour (a grey
 * `bubble.left.fill` without a project). In dark mode a favicon on a light square takes the symbol
 * tile, since it would outshine the titles. Picked emoji or letters stay; generated monograms don't.
 */
export function ChatTile(props: {
  readonly project: EnvironmentProject | undefined;
  readonly size: number;
}) {
  const { project, size } = props;
  const icon = project?.projectIcon ?? null;
  const url = useAtomValue(
    project === undefined || project.workspaceRoot == null || icon !== null
      ? NO_FAVICON
      : projectFaviconUrlAtom({
          environmentId: project.environmentId,
          cwd: project.workspaceRoot,
          faviconPath: project.faviconPath,
        }),
  );
  const dark = useColorScheme() === "dark";
  const favicon = url !== null && !isProjectFaviconFallbackUrl(url) ? url : null;
  const lightSquare = useLightSquareFavicon(
    dark && favicon !== null
      ? favicon.startsWith("data:")
        ? resolveProjectFaviconColorScheme(favicon, "dark")
        : favicon
      : null,
  );
  const tile = [styles.tile, { width: size, height: size, borderRadius: size / 4 }];
  const picked = icon?.kind === "emoji" || icon?.kind === "monogram";
  if (project && (picked || (favicon !== null && !(dark && lightSquare)))) {
    // A favicon draws its own ground; the rim keeps a white one from melting into the light sidebar.
    return (
      <View style={[tile, styles.faviconRim]}>
        <ProjectFavicon
          environmentId={project.environmentId}
          faviconPath={project.faviconPath}
          projectIcon={project.projectIcon}
          projectTitle={project.title}
          workspaceRoot={project.workspaceRoot}
          size={size}
        />
      </View>
    );
  }
  const glyph = Math.round(size * 0.58);
  if (!project) {
    return (
      <View style={[tile, { backgroundColor: NO_PROJECT_TINT }]}>
        <MSymbol name="bubble.left.fill" size={glyph} weight="semibold" tintColor={TILE_GLYPH} />
      </View>
    );
  }
  const name = projectTileSymbol(project) as SFSymbol;
  // Filled in the project's colour with a white glyph, as Settings' and Reminders' list icons.
  return (
    <View style={[tile, { backgroundColor: projectTint(project) }]}>
      <MSymbol name={name} size={glyph} weight="semibold" tintColor={TILE_GLYPH} />
    </View>
  );
}

/**
 * The leading gutter's mark, where Messages puts its unread dot: orange while the chat waits on
 * you, red when its run failed unseen, a green spinner while it runs, a green ring while it waits
 * on its own background work, blue while unread. Line two, when there is one, says what it needs or does.
 */
function ChatStatusMark(props: {
  readonly entry: DrawerChat;
  /** The dot's diameter; the spinner and ring take a step more. */
  readonly size: number;
}) {
  const { state, item } = props.entry;
  const { size } = props;
  const dot = (color: ColorValue) => (
    <View style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: color }} />
  );
  switch (state.tone) {
    case "needs":
      return dot(MatterColors.orange);
    case "failed":
      return dot(MatterColors.red);
    case "running": {
      // UIKit's spinner has one small size (20pt); scaled to the mark's.
      const box = size + 4;
      return (
        <View style={[styles.spinner, { width: box, height: box }]}>
          <ActivityIndicator
            size="small"
            color={MatterColors.green}
            style={{ transform: [{ scale: box / 20 }] }}
          />
        </View>
      );
    }
    case "background": {
      const ring = size + 1;
      return (
        <View
          style={{
            width: ring,
            height: ring,
            borderRadius: ring / 2,
            borderWidth: 1.5,
            borderColor: MatterColors.green,
          }}
        />
      );
    }
    case "idle":
      return item.unread ? dot(MatterColors.blue) : null;
  }
}

/** Line two's words for a chat; null leaves the row one line, its mark carrying the state. */
export function useChatPreviewText(preview: ChatPreview): string | null {
  return chatPreviewText(preview, useMessages());
}

/** The trailing time: today's clock time, Yesterday, the weekday, then the short date. */
export function useChatRowTimeText(time: ChatRowTime | null): string | null {
  const gt = useGT();
  const locale = useLocale();
  // The sidebar is narrow: a short weekday leaves the title its room, as Mail's iPad sidebar does.
  return chatRowTimeLabel(
    time,
    locale,
    gt({ context: "when a chat last moved" })`Yesterday`,
    "short",
  );
}

/** `useChatRowTimeText` for a list of times, with "Yesterday" passed in already localized. */
export function chatRowTimeLabel(
  time: ChatRowTime | null,
  locale: string,
  yesterday: string,
  weekday: "long" | "short" = "long",
): string | null {
  if (time === null) return null;
  switch (time.kind) {
    case "time":
      return formatDate(locale, time.ms, { hour: "numeric", minute: "2-digit" });
    case "yesterday":
      return yesterday;
    case "weekday":
      return formatDate(locale, time.ms, { weekday });
    case "date":
      return formatDate(locale, time.ms, { day: "numeric", month: "numeric", year: "2-digit" });
  }
}

function formatDate(locale: string, ms: number, options: Intl.DateTimeFormatOptions): string {
  try {
    return new Intl.DateTimeFormat(locale, options).format(new Date(ms));
  } catch {
    return new Intl.DateTimeFormat(undefined, options).format(new Date(ms));
  }
}

/** The state VoiceOver names after the time; the preview already says the detail. */
function useChatStateWords(entry: DrawerChat): string | null {
  const gt = useGT();
  switch (entry.state.tone) {
    case "needs":
      return gt({ context: "chat state" })`Needs you`;
    case "failed":
      return gt({ context: "chat state" })`Failed`;
    case "running":
      return gt({ context: "chat state, its agent is answering now" })`In progress`;
    case "background":
      return gt({ context: "chat state, it resumes once its background work ends" })`Waiting`;
    case "idle":
      return entry.item.unread ? gt({ context: "chat state" })`Unread` : null;
  }
}

/** What VoiceOver reads for a chat, in the sidebar and its icon rail: title, preview, time, state. */
function useChatAccessibilityLabel(entry: DrawerChat): string {
  const gt = useGT();
  const preview = useChatPreviewText(entry.preview);
  const time = useChatRowTimeText(entry.time);
  const state = useChatStateWords(entry);
  return [
    entry.item.title,
    preview && firstSentence(preview),
    time,
    state,
    entry.pinned ? gt`Pinned` : null,
    entry.nested
      ? gt({ context: "a chat row nested under the chat that started it" })`Subagent`
      : null,
  ]
    .filter(Boolean)
    .join(", ");
}

/** VoiceOver reads a reply's opening, as Mail reads a message's first line, not all of it. */
function firstSentence(text: string): string {
  const end = text.search(/[.!?](\s|$)/);
  // Without its full stop, which VoiceOver would read as a pause before the time.
  return (end === -1 ? text : text.slice(0, end)).replace(/[.!?…]+$/, "");
}

function DrawerChatRowView(props: {
  readonly outline?: boolean;
  readonly entry: DrawerChat;
  readonly selected: boolean;
  readonly edge: number;
  readonly project: EnvironmentProject | undefined;
  readonly shell: EnvironmentThreadShell | undefined;
  readonly actionsFor: (thread: EnvironmentThreadShell, state: ChatRowState) => ChatRowActionSet;
  readonly onAction: (thread: EnvironmentThreadShell, id: string) => void;
  readonly onOpen: (entry: DrawerChat) => void;
}) {
  const dark = useColorScheme() === "dark";
  const scale = useMatterGlyphScale();
  const stacked = useAccessibilityTextSize();
  const selectedFill = useSelectionFill();
  const [menuOpen, setMenuOpen] = useState(false);
  const accessibilityLabel = useChatAccessibilityLabel(props.entry);
  const detail = useChatPreviewText(props.entry.preview);
  const preview = props.outline && props.entry.preview.kind === "reply" ? null : detail;
  const timedDetail = props.outline && preview !== null && !stacked;
  const time = useChatRowTimeText(props.entry.time);
  const { item, grouped, nested } = props.entry;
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
  const margin = chatPillMargin(props.edge);
  // Without a second line the title centres in the row, which keeps its height.
  const oneLine = preview === null && !stacked;
  const gutter = gutterWidth(scale);
  const tile = tileSize(scale);
  const tiled = !props.outline && !nested && !grouped;
  // The header's folder starts on the content edge; the row's content starts inside its pill.
  const guide = props.edge - margin + folderWidth(scale) / 2;
  const outlineLead = guide - PILL_PAD + 33 + (nested ? OUTLINE_STEP : 0);
  const timeText = time ? (
    <MText
      variant={props.outline ? "caption1" : "footnote"}
      color="secondaryLabel"
      tabular
      numberOfLines={1}
      style={styles.time}
    >
      {time}
    </MText>
  ) : null;
  const row = (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={props.selected ? { selected: true } : undefined}
      accessibilityActions={accessibilityActions}
      onAccessibilityAction={(event) => act(event.nativeEvent.actionName)}
      onPressIn={() => preloadChat(item.ref)}
      onPress={() => props.onOpen(props.entry)}
      style={[
        styles.chatRow,
        oneLine && styles.oneLine,
        props.outline && styles.outlineRow,
        { marginHorizontal: margin, paddingRight: props.edge - margin - TRAILING_INK },
      ]}
    >
      {({ pressed }) => (
        <>
          {pressed || props.selected || menuOpen ? (
            <View
              style={[
                styles.chatPill,
                props.outline && { left: guide + 8, top: 3, bottom: 3, borderRadius: 10 },
                {
                  backgroundColor:
                    pressed || !props.selected
                      ? PRESSED
                      : props.outline
                        ? MatterColors.fill
                        : selectedFill,
                },
              ]}
            />
          ) : null}
          {props.outline ? (
            <>
              <View pointerEvents="none" style={[styles.branch, { left: guide }]} />
              <View
                style={[styles.outlineLead, { width: outlineLead, height: TITLE_LINE * scale }]}
              >
                <ChatStatusMark entry={props.entry} size={Math.round(8 * Math.min(1.6, scale))} />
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
                <ChatStatusMark entry={props.entry} size={Math.round(DOT * Math.min(1.6, scale))} />
              </View>
            </>
          )}
          {tiled ? (
            <View style={stacked ? styles.rowTileTop : styles.rowTile}>
              <ChatTile project={props.project} size={tile} />
            </View>
          ) : null}
          <View style={styles.body}>
            <View style={styles.titleLine}>
              {/* Semibold only while unread, as Mail and Messages set an unread sender. */}
              <MText
                variant={props.outline ? "footnote" : "subheadline"}
                weight={item.unread ? "600" : "400"}
                numberOfLines={stacked ? 3 : 1}
                style={[styles.label, props.outline && styles.outlineTitle]}
              >
                {item.title}
              </MText>
              {stacked || timedDetail ? null : timeText}
            </View>
            {preview === null ? null : (
              <View style={timedDetail ? styles.titleLine : undefined}>
                <MText
                  style={timedDetail ? styles.label : undefined}
                  variant={props.outline ? "caption1" : "footnote"}
                  color="secondaryLabel"
                  numberOfLines={stacked ? 3 : 1}
                >
                  {preview}
                </MText>
                {timedDetail ? timeText : null}
              </View>
            )}
            {/* At accessibility sizes the time takes its own line, so the title keeps the width. */}
            {stacked ? timeText : null}
          </View>
        </>
      )}
    </Pressable>
  );
  if (!actionSet) return row;
  return (
    <AccessibleMenuView
      accessible
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={props.selected ? { selected: true } : undefined}
      accessibilityActions={accessibilityActions}
      onAccessibilityAction={(event) => act(event.nativeEvent.actionName)}
      actions={[...actionSet.menu]}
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
}

/** What the row draws; the list rebuilds every entry on each thread update. */
function looks(entry: DrawerChat) {
  const { item } = entry;
  return JSON.stringify([
    entry.state,
    entry.pinned,
    entry.grouped,
    entry.nested,
    entry.preview,
    entry.time,
    item.title,
    item.unread,
    item.settled,
    item.snoozed,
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
  navRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: TILE_GAP,
    minHeight: NAV_ROW,
    paddingVertical: 4,
  },
  navPill: {
    ...StyleSheet.absoluteFill,
    borderRadius: NAV_PILL_RADIUS,
    borderCurve: "continuous",
  },
  lane: { alignItems: "center", justifyContent: "center" },
  laneTop: { alignSelf: "flex-start", paddingTop: 4 },
  label: { flex: 1, minWidth: 0 },
  body: { flex: 1, minWidth: 0 },
  chatRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    minHeight: CHAT_ROW,
    paddingLeft: PILL_PAD,
    paddingVertical: 9,
  },
  oneLine: { alignItems: "center" },
  time: { flexShrink: 0 },
  outlineTitle: { fontSize: 14.5, lineHeight: 20, letterSpacing: -0.15 },
  outlineRow: { minHeight: NAV_ROW, paddingVertical: 6 },
  branch: {
    position: "absolute",
    top: 0,
    bottom: 0,
    width: 1,
    backgroundColor: MatterColors.fill,
  },
  outlineLead: { justifyContent: "center", alignItems: "flex-end", paddingRight: 6 },
  projectHeader: { paddingTop: 0, paddingBottom: 0, minHeight: NAV_ROW },
  chatPill: { ...StyleSheet.absoluteFill, borderRadius: PILL_RADIUS, borderCurve: "continuous" },
  gutter: { alignItems: "center", justifyContent: "center", marginRight: GUTTER_GAP },
  centred: { alignSelf: "center" },
  rowTile: { alignSelf: "center", marginRight: TILE_GAP },
  rowTileTop: { marginRight: TILE_GAP },
  titleLine: { flexDirection: "row", alignItems: "baseline", gap: 8 },
  header: { flexDirection: "row", alignItems: "center", gap: 8, paddingTop: 20, paddingBottom: 6 },
  tile: {
    overflow: "hidden",
    borderCurve: "continuous",
    alignItems: "center",
    justifyContent: "center",
  },
  faviconRim: { borderWidth: StyleSheet.hairlineWidth, borderColor: MatterColors.separator },
  spinner: { alignItems: "center", justifyContent: "center" },
});
