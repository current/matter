import { useAtomValue } from "@effect/atom-react";
import type {
  EnvironmentProject,
  EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/models";
import type { ProjectIconColor } from "@t3tools/contracts";
import { isProjectFaviconFallbackUrl } from "@t3tools/shared/projectFavicon";
import { Atom } from "effect/reactivity";
import type { SFSymbol } from "expo-symbols";
import { part, plural, useGT, useLocale } from "gt-react-native";
import { memo, useState, type ReactNode } from "react";
import {
  ActivityIndicator,
  PlatformColor,
  Pressable,
  StyleSheet,
  useColorScheme,
  View,
  type ColorValue,
  type StyleProp,
  type ViewStyle,
} from "react-native";

import { ProjectFavicon } from "../../../../components/ProjectFavicon";
import { resolveProjectIconSymbol } from "../../../../lib/projectIcon";
import { projectFaviconUrlAtom } from "../../../../state/assets";
import type { ChatRowActionSet, ChatRowState } from "../chats/chatRowActions";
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
import type { DrawerChatsEntry } from "./drawerChats";

export type DrawerChat = Extract<DrawerChatsEntry, { type: "chat" }>;

/**
 * Apple's sidebar anatomy (Mail, Notes, Files): a glyph lane on the content edge and labels 12pt
 * after it, with one pitch per row kind. Glyphs start on the edge, where the header's wordmark and
 * the chats' status marks do, so the sidebar's leading side is one vertical.
 */
const LANE = 24;
export const SIDEBAR_LANE_GAP = 12;
const NAV_ROW = 44;
const CHAT_ROW = 56;
export const SIDEBAR_GLYPH = 20;
export const CHAT_TILE = 24;
const TILE_GAP = 10;
/** A subagent's indent under a chat that, filed under its project, leads with no tile. */
const NESTED_INDENT = 16;
/** The status gutter before a chat's words, as Messages keeps one for its unread dot. */
const GUTTER = 12;
const GUTTER_GAP = 6;
const DOT = 9;
/** Subheadline's line, which the gutter centres its mark on. */
const TITLE_LINE = 20;
/** A chat pill's padding before the gutter. Its trailing padding ends the time on the content edge. */
const PILL_PAD = 6;
const PILL_RADIUS = 14;
/** The selection pill reaches this far past the content edges. */
const PILL_OUTSET = 8;

const SELECTED_LIGHT = PlatformColor("systemFill");
const SELECTED_DARK = PlatformColor("tertiarySystemFill");
const PRESSED = PlatformColor("quaternarySystemFill");

/** The selection pill's fill: a step stronger in light, so it reads on the sidebar there too. */
function useSelectionFill() {
  return useColorScheme() === "dark" ? SELECTED_DARK : SELECTED_LIGHT;
}

/** The glyph lane, wider as Dynamic Type grows what it holds. */
export function sidebarLaneWidth(scale: number): number {
  return Math.max(LANE, Math.round(SIDEBAR_GLYPH * scale) + 4);
}

/**
 * One row: the glyph lane on the content edge, then its content. Selected, a pill reaches 8pt past
 * the content edges; pressed, a fainter one, never a scale.
 */
export function SidebarRowFrame(props: {
  readonly glyph: ReactNode;
  readonly edge: number;
  readonly height: number;
  readonly selected: boolean;
  /** A row whose menu is open keeps the pressed fill while it shows. */
  readonly filled?: boolean;
  readonly style?: StyleProp<ViewStyle>;
  readonly children: ReactNode;
  readonly accessibilityLabel: string;
  readonly accessibilityActions?: ReadonlyArray<{ readonly name: string; readonly label: string }>;
  readonly onAccessibilityAction?: (name: string) => void;
  readonly onPress: () => void;
}) {
  const scale = useMatterGlyphScale();
  const stacked = useAccessibilityTextSize();
  const selectedFill = useSelectionFill();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={props.accessibilityLabel}
      accessibilityState={props.selected ? { selected: true } : undefined}
      accessibilityActions={props.accessibilityActions}
      onAccessibilityAction={(event) => props.onAccessibilityAction?.(event.nativeEvent.actionName)}
      onPress={props.onPress}
      style={[
        styles.row,
        { minHeight: props.height, marginHorizontal: props.edge - PILL_OUTSET },
        props.style,
      ]}
    >
      {({ pressed }) => (
        <>
          {pressed || props.selected || props.filled ? (
            <View
              style={[
                styles.pill,
                { backgroundColor: pressed || !props.selected ? PRESSED : selectedFill },
              ]}
            />
          ) : null}
          <View
            style={[
              styles.lane,
              { width: sidebarLaneWidth(scale) },
              stacked ? styles.laneTop : null,
            ]}
          >
            {props.glyph}
          </View>
          {props.children}
        </>
      )}
    </Pressable>
  );
}

/**
 * A section the sidebar opens (Usage, Archived…), as Files' sidebar rows: the glyph in the accent
 * colour, the label in ink, selected on the pill.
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
  const badgeText = useNeedsYouText(props.badge ?? 0);
  return (
    <SidebarRowFrame
      glyph={<MSymbol name={props.icon} size={SIDEBAR_GLYPH * scale} tintColor={tint} />}
      edge={props.edge}
      height={NAV_ROW}
      selected={props.selected}
      accessibilityLabel={[props.title, badgeText].filter(Boolean).join(", ")}
      onPress={props.onPress}
    >
      <MText variant="subheadline" numberOfLines={stacked ? 2 : 1} style={styles.label}>
        {props.title}
      </MText>
      {props.badge ? <NeedsYouBadge count={props.badge} /> : null}
    </SidebarRowFrame>
  );
}

/**
 * Pinned's, Recents' and each project's header, quiet as Mail's mailbox sections: on the sidebar's
 * edge, with its title and glyphs, the chats indented under it, folding from the chevron that ends
 * where their times end.
 */
export function SidebarSectionHeader(props: {
  readonly title: string;
  readonly edge: number;
  readonly open?: boolean;
  readonly onToggle?: () => void;
  readonly trailing?: ReactNode;
}) {
  const scale = useMatterGlyphScale();
  const content = (
    <>
      <MText variant="footnote" weight="600" color="secondaryLabel" style={styles.label}>
        {props.title}
      </MText>
      {props.trailing}
      {props.onToggle ? (
        <MSymbol
          name={props.open ? "chevron.down" : "chevron.right"}
          size={11 * scale}
          weight="semibold"
          color="tertiaryLabel"
        />
      ) : null}
    </>
  );
  const style = [
    styles.header,
    {
      paddingLeft: props.edge,
      paddingRight: props.edge,
    },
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

const NO_FAVICON = Atom.make<string | null>(null);

/** iOS's own colour for each project colour, so tiles follow dark mode and Increase Contrast. */
const PROJECT_TINT: Record<ProjectIconColor, string> = {
  gray: "systemGray",
  red: "systemRed",
  orange: "systemOrange",
  amber: "systemOrange",
  yellow: "systemYellow",
  lime: "systemGreen",
  green: "systemGreen",
  emerald: "systemMint",
  teal: "systemTeal",
  cyan: "systemCyan",
  sky: "systemCyan",
  blue: "systemBlue",
  indigo: "systemIndigo",
  violet: "systemPurple",
  purple: "systemPurple",
  fuchsia: "systemPink",
  pink: "systemPink",
  rose: "systemPink",
};
/** A project nobody gave a colour takes one of these by its title: never a status's or grey. */
const AUTO_TINTS = [
  "systemTeal",
  "systemBrown",
  "systemGreen",
  "systemIndigo",
  "systemPurple",
  "systemBlue",
];
const TILE_WASH = 0.16;

function projectTint(project: EnvironmentProject): ColorValue {
  const icon = project.projectIcon;
  if (icon?.kind === "lucide") return PlatformColor(PROJECT_TINT[icon.color]);
  let index = 0;
  for (const glyph of project.title.normalize("NFKC").trim().toLocaleLowerCase("en-US")) {
    index = (index * 31 + (glyph.codePointAt(0) ?? 0)) % AUTO_TINTS.length;
  }
  return PlatformColor(AUTO_TINTS[index] ?? "systemTeal");
}

/**
 * A chat's one glyph form: a rounded-square tile holding its project's favicon, else its project's
 * SF Symbol in the project's colour on a wash of it, so each project reads as its own; only a chat
 * without a project keeps the neutral `bubble.left`. An emoji or letters the user picked for the
 * project stay; generated monograms never show.
 */
function ChatTile(props: {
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
  const tile = [styles.tile, { width: size, height: size, borderRadius: size / 4 }];
  const picked = icon?.kind === "emoji" || icon?.kind === "monogram";
  if (project && (picked || (url !== null && !isProjectFaviconFallbackUrl(url)))) {
    return (
      <View style={tile}>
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
      <View style={[tile, { backgroundColor: MatterColors.fill }]}>
        <MSymbol name="bubble.left" size={glyph} weight="medium" color="secondaryLabel" />
      </View>
    );
  }
  const symbol = resolveProjectIconSymbol(icon);
  const name: SFSymbol = symbol
    ? typeof symbol.name === "string"
      ? (symbol.name as SFSymbol)
      : symbol.name.ios
    : "folder.fill";
  const tint = projectTint(project);
  return (
    <View style={tile}>
      <View style={[StyleSheet.absoluteFill, { backgroundColor: tint, opacity: TILE_WASH }]} />
      <MSymbol name={name} size={glyph} weight="medium" tintColor={tint} />
    </View>
  );
}

/**
 * The leading gutter's mark, where Messages puts its unread dot: orange while the chat waits on
 * you, red when its run failed unseen, a spinner while it runs, a ring while it waits on its own
 * background work, blue while unread. Line two, when there is one, says what it needs or does.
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
            color={MatterColors.secondaryLabel}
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
            borderColor: MatterColors.secondaryLabel,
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
  const gt = useGT();
  switch (preview.kind) {
    case "reply":
      return preview.text;
    case "approval":
      return gt`Needs your approval`;
    case "question":
      return gt`Has a question for you`;
    case "guest":
      return gt`A guest is waiting for you`;
    case "subagent":
      return gt`A subagent needs you`;
    case "limited":
      return gt`Paused at its usage limit`;
    case "plan":
      return gt`Plan ready for review`;
    case "failed":
      return preview.error === null
        ? gt`Couldn’t finish`
        : gt`Couldn’t finish: ${{ error: preview.error }}`;
    case "waiting": {
      const { subagents, commands, other } = preview;
      if (subagents > 0 && commands === 0 && other === 0) {
        const count = subagents;
        return gt`${plural(
          { count },
          {
            one: part`Waiting on a subagent`,
            other: part`Waiting on ${{ count }} subagents`,
          },
        )}`;
      }
      if (commands > 0 && subagents === 0 && other === 0) {
        const count = commands;
        return gt`${plural(
          { count },
          {
            one: part`Waiting on a command`,
            other: part`Waiting on ${{ count }} commands`,
          },
        )}`;
      }
      return gt`Waiting on background work`;
    }
    case "starting":
      return gt`Starting…`;
    case "queued":
      return gt({ context: "a chat's next run waits its turn to start" })`Queued`;
    case "finishing":
      return gt`Wrapping up…`;
    case "responding":
      return preview.provider === null
        ? gt`Responding…`
        : gt`${{ provider: preview.provider }} is responding…`;
    case "none":
      return null;
  }
}

/** The trailing time: today's clock time, Yesterday, the weekday, then the short date. */
export function useChatRowTimeText(time: ChatRowTime | null): string | null {
  const gt = useGT();
  const locale = useLocale();
  if (time === null) return null;
  switch (time.kind) {
    case "time":
      return formatDate(locale, time.ms, { hour: "numeric", minute: "2-digit" });
    case "yesterday":
      return gt({ context: "when a chat last moved" })`Yesterday`;
    case "weekday":
      return formatDate(locale, time.ms, { weekday: "long" });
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

/**
 * Where a chat row's pill starts, inside the sidebar's content edge: Apple's sidebars keep their
 * selection off the edges, with the row's words a step further in.
 */
export function chatPillMargin(edge: number): number {
  return Math.max(8, edge - 10);
}

/** The column every chat title starts on, past the status gutter. */
export function chatContentInset(edge: number): number {
  return chatPillMargin(edge) + PILL_PAD + GUTTER + GUTTER_GAP;
}

function DrawerChatRowView(props: {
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
  const preview = useChatPreviewText(props.entry.preview);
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
  const gutter = Math.round(GUTTER * Math.min(1.6, scale));
  const timeText = time ? (
    <MText variant="footnote" color="secondaryLabel" tabular numberOfLines={1}>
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
      onPress={() => props.onOpen(props.entry)}
      style={[
        styles.chatRow,
        oneLine && styles.oneLine,
        { marginHorizontal: margin, paddingRight: props.edge - margin },
      ]}
    >
      {({ pressed }) => (
        <>
          {pressed || props.selected || menuOpen ? (
            <View
              style={[
                styles.chatPill,
                { backgroundColor: pressed || !props.selected ? PRESSED : selectedFill },
              ]}
            />
          ) : null}
          {/* The gutter centres its mark on the title's first line. */}
          <View style={[styles.gutter, { width: gutter, height: TITLE_LINE * scale }]}>
            <ChatStatusMark entry={props.entry} size={Math.round(DOT * Math.min(1.6, scale))} />
          </View>
          {nested ? (
            // A subagent's words start under its chat's title, as Files indents a folder's items.
            <View
              style={{
                width: grouped
                  ? NESTED_INDENT
                  : Math.round(CHAT_TILE * Math.min(1.75, scale)) + TILE_GAP,
              }}
            />
          ) : grouped ? null : (
            <View style={stacked ? styles.rowTileTop : styles.rowTile}>
              <ChatTile
                project={props.project}
                size={Math.round(CHAT_TILE * Math.min(1.75, scale))}
              />
            </View>
          )}
          <View style={styles.body}>
            <View style={styles.titleLine}>
              {/* Semibold only while unread, as Mail and Messages set an unread sender. */}
              <MText
                variant="subheadline"
                weight={item.unread ? "600" : "400"}
                numberOfLines={stacked ? 3 : 1}
                style={styles.label}
              >
                {item.title}
              </MText>
              {stacked ? null : timeText}
            </View>
            {preview === null ? null : (
              <MText variant="footnote" color="secondaryLabel" numberOfLines={stacked ? 3 : 1}>
                {preview}
              </MText>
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
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: SIDEBAR_LANE_GAP,
    paddingHorizontal: PILL_OUTSET,
    paddingVertical: 4,
  },
  pill: { ...StyleSheet.absoluteFill, borderRadius: 10, borderCurve: "continuous" },
  lane: { alignItems: "flex-start", justifyContent: "center" },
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
  chatPill: { ...StyleSheet.absoluteFill, borderRadius: PILL_RADIUS, borderCurve: "continuous" },
  gutter: { alignItems: "center", justifyContent: "center", marginRight: GUTTER_GAP },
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
  spinner: { alignItems: "center", justifyContent: "center" },
});
