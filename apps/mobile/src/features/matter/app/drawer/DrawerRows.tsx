import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/models";
import { isProjectFaviconFallbackUrl } from "@t3tools/shared/projectFavicon";
import { Atom } from "effect/reactivity";
import type { SFSymbol } from "expo-symbols";
import { part, plural, useGT, useLocale, useMessages } from "gt-react-native";
import { memo, useState, type ReactNode } from "react";
import {
  ActivityIndicator,
  DynamicColorIOS,
  PlatformColor,
  Pressable,
  StyleSheet,
  useColorScheme,
  View,
  type ColorValue,
} from "react-native";

import { ProjectFavicon } from "../../../../components/ProjectFavicon";
import { projectFaviconUrlAtom } from "../../../../state/assets";
import type { ChatRowActionSet } from "../chats/chatRowActions";
import { useSidebarSurface } from "../navigation/shellPalette";
import { preloadChat } from "../navigation/useOpenChat";
import { AccessibleMenuView } from "../ui/AccessibleMenuView";
import { MatterStatusText } from "../ui/MatterStatusText";
import { MSymbol } from "../ui/MSymbol";
import { MText } from "../ui/MText";
import { NeedsYouBadge, useNeedsYouText } from "../ui/NeedsYouBadge";
import {
  MatterColors,
  useAccessibilityTextSize,
  useMatterGlyphScale,
  useMatterTint,
} from "../ui/tokens";
import { OrchestrateMark, useOrchestrateLabel } from "../orchestrate/OrchestrateMark";
import type { ChatPreview, ChatRowTime } from "./chatPreview";
import { chatPreviewText, subagentCountText } from "./chatPreviewText";
import type { DrawerChatsEntry } from "./drawerChats";
import { projectTileSymbol, projectTileTint } from "./projectTile";
import { useNestedLiveStep } from "./useNestedLiveStep";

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
const DOT = 8;
/** Subheadline's line: the gutter's height, centred on the row or on the title's first line. */
const TITLE_LINE = 20;
/** A pill's padding before the gutter. Its trailing padding ends the row on the content edge. */
const PILL_PAD = 8;
const PILL_RADIUS = 12;
/** Trailing times, counts and chevrons carry ~1pt of side bearing; this lands their ink on the edge. */
const TRAILING_INK = 1;
/** The Rooms row's glyph, whose lane the rows beside it share. */
const FLUSH_LANE = 19;
const NAV_PILL_RADIUS = 10;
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
const CONVERSATION_SELECTED_LANDSCAPE = "rgba(0, 0, 0, 0.09)";
/** The flat Duo's landscape sidebar in light mode, set for its cooler ground. */
const LANDSCAPE_INK = { preview: "#6C6F75", time: "#A2A5AB" } as const;
export const CONVERSATION_PRESSED = DynamicColorIOS({
  light: "rgba(0, 0, 0, 0.035)",
  dark: "rgba(255, 255, 255, 0.055)",
});
/** Quiet timestamp tone — noticeably softer than secondaryLabel while staying legible on pills. */
const CONVERSATION_TIME_INK = DynamicColorIOS({
  light: "rgba(60, 60, 67, 0.46)",
  dark: "rgba(235, 235, 245, 0.44)",
});

/** Accessible status inks (4.5:1+ on light and dark sidebar grounds). */
function needsInk(dark: boolean): string {
  return dark ? "#FFBE38" : "#9A5200";
}
/** The selection pill's fill: a step stronger in light, so it reads on the sidebar there too. */
export function useSelectionFill() {
  return useColorScheme() === "dark" ? SELECTED_DARK : SELECTED_LIGHT;
}

/** Subtle floating selection pill fill for spacious conversation rows. */
export function useConversationSelectionFill(landscape: boolean): string {
  if (useColorScheme() === "dark") return CONVERSATION_SELECTED_DARK;
  return landscape ? CONVERSATION_SELECTED_LANDSCAPE : CONVERSATION_SELECTED_LIGHT;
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
  const ink = MatterColors.secondaryLabel;
  return (
    <View accessible={false} style={styles.subagentCount}>
      <MSymbol name="person.2.fill" size={11 * Math.min(1.35, scale)} tintColor={ink} />
      <MText
        variant="caption2"
        weight="600"
        tabular
        numberOfLines={1}
        style={{ color: ink, fontSize: 12, lineHeight: 14 }}
      >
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
  /** Under the bots, whose Rooms row starts on the content edge. */
  readonly flush?: boolean;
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
          paddingLeft: props.flush
            ? props.edge - margin
            : PILL_PAD + gutterWidth(scale) + GUTTER_GAP,
          paddingRight: props.edge - margin - TRAILING_INK,
        },
        props.flush ? styles.navRowFlush : null,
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
              { width: props.flush ? FLUSH_LANE * scale : tileSize(scale) },
              stacked && styles.laneTop,
            ]}
          >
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
  const showNeedsDot = Boolean(props.project && (props.needsCount ?? 0) > 0 && collapsed);
  const showActiveDot = Boolean(
    props.project && !showNeedsDot && collapsed && (props.activeCount ?? 0) > 0,
  );
  const showUnreadDot = Boolean(!props.project && collapsed && (props.unreadCount ?? 0) > 0);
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
  const headerToneColor = props.tone === "needs" ? needsInk(dark) : undefined;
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
        {props.project ? <ChatTile project={props.projectData} size={folderWidth(scale)} /> : null}
        <MText
          variant={props.project ? "footnote" : "caption1"}
          numberOfLines={props.project ? (stacked ? 2 : 1) : undefined}
          style={[
            props.project ? styles.projectTitle : styles.sectionTitle,
            headerToneColor ? { color: headerToneColor } : undefined,
          ]}
          weight="600"
          color={props.project ? "label" : "secondaryLabel"}
          accessibilityRole={toggles ? undefined : "header"}
        >
          {props.title}
        </MText>
      </View>
      {props.trailing}
      <View pointerEvents="none" accessibilityElementsHidden style={[styles.headerMeta, faded]}>
        {showNeedsDot ? (
          <View style={[styles.headerDot, { backgroundColor: MatterColors.orange }]} />
        ) : showActiveDot ? (
          <View style={[styles.headerDot, { backgroundColor: MatterColors.green }]} />
        ) : showUnreadDot ? (
          <View style={[styles.headerDot, { backgroundColor: MatterColors.ink }]} />
        ) : null}
        {showSubagentPill ? <LiveSubagentCount count={props.workingSubagents ?? 0} /> : null}
        {showCount ? (
          <MText variant="caption2" color="tertiaryLabel" tabular style={styles.headerCount}>
            {props.count}
          </MText>
        ) : null}
        {toggles ? (
          <MSymbol
            name={props.open ? "chevron.down" : "chevron.right"}
            size={10 * Math.min(1.4, scale)}
            weight="semibold"
            color="tertiaryLabel"
          />
        ) : null}
      </View>
    </View>
  );
  if (moves.length === 0) return header;
  return (
    <AccessibleMenuView
      actions={moves.map(({ id, title, image }) => ({ id, title, image }))}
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
      <MText variant="caption1" weight="500" style={{ color: tint }} numberOfLines={1}>
        {label}
      </MText>
    </Pressable>
  );
}

const NO_FAVICON = Atom.make<string | null>(null);

const TILE_GLYPH = "#FFFFFF";
const NO_PROJECT_TINT = PlatformColor("systemGray");

interface SoftTileTone {
  readonly lightBg: string;
  readonly lightInk: string;
  readonly lightBorder: string;
  readonly darkBg: string;
  readonly darkInk: string;
  readonly darkBorder: string;
}

/** Calm soft-tinted circular badge tones for 46pt conversation rows (avoiding loud neon fills). */
const ROUND_TILE_TONES: Readonly<Record<string, SoftTileTone>> = {
  systemBlue: {
    lightBg: "rgba(0, 122, 255, 0.11)",
    lightInk: "#0066D6",
    lightBorder: "rgba(0, 122, 255, 0.10)",
    darkBg: "rgba(10, 132, 255, 0.20)",
    darkInk: "#64B5FF",
    darkBorder: "rgba(100, 181, 255, 0.16)",
  },
  systemTeal: {
    lightBg: "rgba(48, 176, 199, 0.13)",
    lightInk: "#0E7C90",
    lightBorder: "rgba(48, 176, 199, 0.12)",
    darkBg: "rgba(64, 200, 224, 0.20)",
    darkInk: "#6ED8EC",
    darkBorder: "rgba(110, 216, 236, 0.16)",
  },
  systemIndigo: {
    lightBg: "rgba(88, 86, 214, 0.12)",
    lightInk: "#4B48C4",
    lightBorder: "rgba(88, 86, 214, 0.10)",
    darkBg: "rgba(94, 92, 230, 0.22)",
    darkInk: "#9390FF",
    darkBorder: "rgba(147, 144, 255, 0.16)",
  },
  systemPurple: {
    lightBg: "rgba(175, 82, 222, 0.12)",
    lightInk: "#8F38BC",
    lightBorder: "rgba(175, 82, 222, 0.10)",
    darkBg: "rgba(191, 90, 242, 0.21)",
    darkInk: "#D183FF",
    darkBorder: "rgba(209, 131, 255, 0.16)",
  },
  systemGreen: {
    lightBg: "rgba(52, 199, 89, 0.13)",
    lightInk: "#1F8A3B",
    lightBorder: "rgba(52, 199, 89, 0.12)",
    darkBg: "rgba(48, 209, 88, 0.20)",
    darkInk: "#62E082",
    darkBorder: "rgba(98, 224, 130, 0.16)",
  },
  systemMint: {
    lightBg: "rgba(0, 199, 190, 0.13)",
    lightInk: "#0A857E",
    lightBorder: "rgba(0, 199, 190, 0.12)",
    darkBg: "rgba(99, 230, 226, 0.18)",
    darkInk: "#7CEBE7",
    darkBorder: "rgba(124, 235, 231, 0.15)",
  },
  systemCyan: {
    lightBg: "rgba(50, 173, 230, 0.13)",
    lightInk: "#0E78A8",
    lightBorder: "rgba(50, 173, 230, 0.12)",
    darkBg: "rgba(100, 210, 255, 0.19)",
    darkInk: "#78D6FF",
    darkBorder: "rgba(120, 214, 255, 0.16)",
  },
  systemOrange: {
    lightBg: "rgba(255, 149, 0, 0.13)",
    lightInk: "#B86200",
    lightBorder: "rgba(255, 149, 0, 0.12)",
    darkBg: "rgba(255, 159, 10, 0.20)",
    darkInk: "#FFB84D",
    darkBorder: "rgba(255, 184, 77, 0.16)",
  },
  systemYellow: {
    lightBg: "rgba(235, 180, 0, 0.14)",
    lightInk: "#996F00",
    lightBorder: "rgba(235, 180, 0, 0.14)",
    darkBg: "rgba(255, 214, 10, 0.19)",
    darkInk: "#FFE066",
    darkBorder: "rgba(255, 224, 102, 0.16)",
  },
  systemRed: {
    lightBg: "rgba(255, 59, 48, 0.11)",
    lightInk: "#C92A20",
    lightBorder: "rgba(255, 59, 48, 0.10)",
    darkBg: "rgba(255, 69, 58, 0.20)",
    darkInk: "#FF7A70",
    darkBorder: "rgba(255, 122, 112, 0.16)",
  },
  systemPink: {
    lightBg: "rgba(255, 45, 85, 0.11)",
    lightInk: "#C81E46",
    lightBorder: "rgba(255, 45, 85, 0.10)",
    darkBg: "rgba(255, 55, 95, 0.20)",
    darkInk: "#FF7A96",
    darkBorder: "rgba(255, 122, 150, 0.16)",
  },
  systemBrown: {
    lightBg: "rgba(162, 132, 94, 0.14)",
    lightInk: "#7A5B36",
    lightBorder: "rgba(162, 132, 94, 0.14)",
    darkBg: "rgba(172, 142, 104, 0.22)",
    darkInk: "#D4B48C",
    darkBorder: "rgba(212, 180, 140, 0.16)",
  },
  systemGray: {
    lightBg: "rgba(142, 142, 147, 0.13)",
    lightInk: "#636366",
    lightBorder: "rgba(142, 142, 147, 0.12)",
    darkBg: "rgba(142, 142, 147, 0.22)",
    darkInk: "#AEAEB2",
    darkBorder: "rgba(174, 174, 178, 0.16)",
  },
};

function projectTint(project: EnvironmentProject): ColorValue {
  return PlatformColor(projectTileTint(project));
}

export function ChatTile(props: {
  readonly project: EnvironmentProject | undefined;
  readonly size: number;
  /** A circle, as Messages draws a contact, in place of the rounded square. */
  readonly round?: boolean;
}) {
  const { project, size } = props;
  const dark = useColorScheme() === "dark";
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
  const hasFavicon = url !== null && !isProjectFaviconFallbackUrl(url);
  const tile = [
    styles.tile,
    props.round
      ? { width: size, height: size, borderRadius: size / 2, borderCurve: "circular" as const }
      : { width: size, height: size, borderRadius: size / 4 },
  ];
  const picked = icon?.kind === "emoji" || icon?.kind === "monogram";
  if (props.round) {
    if (project && picked) {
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
    if (project && hasFavicon) {
      // Frame real favicons inside a crisp soft circular badge so small favicons stay sharp
      // and light favicons never wash out into the sidebar ground.
      return (
        <View
          style={[
            tile,
            styles.faviconRim,
            { backgroundColor: dark ? "rgba(255, 255, 255, 0.08)" : "rgba(255, 255, 255, 0.88)" },
          ]}
        >
          <ProjectFavicon
            environmentId={project.environmentId}
            faviconPath={project.faviconPath}
            projectIcon={project.projectIcon}
            projectTitle={project.title}
            workspaceRoot={project.workspaceRoot}
            size={Math.round(size * 0.6)}
          />
        </View>
      );
    }
    const tintName = project ? projectTileTint(project) : "systemGray";
    const tone = ROUND_TILE_TONES[tintName] ?? ROUND_TILE_TONES.systemGray!;
    const name: SFSymbol = project ? (projectTileSymbol(project) as SFSymbol) : "bubble.left.fill";
    return (
      <View
        style={[
          tile,
          {
            backgroundColor: dark ? tone.darkBg : tone.lightBg,
            borderWidth: StyleSheet.hairlineWidth,
            borderColor: dark ? tone.darkBorder : tone.lightBorder,
          },
        ]}
      >
        <MSymbol
          name={name}
          size={Math.round(size * 0.44)}
          weight="medium"
          tintColor={dark ? tone.darkInk : tone.lightInk}
        />
      </View>
    );
  }
  if (project && (picked || hasFavicon)) {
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
 * on its own background work, ink while unread. Line two, when there is one, says what it needs or does.
 */
export function ChatStatusMark(props: {
  readonly entry: Pick<DrawerChat, "state"> & { readonly item: { readonly unread: boolean } };
  /** The dot's diameter; the spinner and ring take a step more. */
  readonly size: number;
  /** The row's ground, for a mark over an avatar: a spinner's thin strokes need it behind them. */
  readonly ground?: ColorValue;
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
      // UIKit's spinner has one small size (20pt); scaled to stay crisp and unmistakable.
      const box = Math.max(14, size + 5);
      return props.ground ? (
        <RunningBadge ground={props.ground} />
      ) : (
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
      if (props.ground) return <RunningBadge ground={props.ground} waiting />;
      const ring = Math.max(10, size + 2);
      return (
        <View
          style={{
            width: ring,
            height: ring,
            borderRadius: ring / 2,
            borderWidth: 1.75,
            borderColor: MatterColors.green,
          }}
        />
      );
    }
    case "idle":
      return item.unread ? dot(MatterColors.ink) : null;
  }
}

/** The running spinner on a disc of the row's ground, legible over an avatar of any colour. */
export function RunningBadge(props: { readonly ground: ColorValue; readonly waiting?: boolean }) {
  return (
    <View style={[styles.runningBadge, { backgroundColor: props.ground }]}>
      {props.waiting ? (
        <View style={styles.waitingRing} />
      ) : (
        <ActivityIndicator
          size="small"
          color={MatterColors.green}
          style={{ transform: [{ scale: 0.8 }] }}
        />
      )}
    </View>
  );
}

/** Line two's words for a chat; null leaves the row one line, its mark carrying the state. */
export function useChatPreviewText(preview: ChatPreview): string | null {
  return chatPreviewText(preview, useMessages());
}

/** Strips the trailing `· N subagents` suffix when the row already renders the live badge pill. */
function previewForRowLine(preview: ChatPreview, hasBadge: boolean): ChatPreview {
  if (!hasBadge) return preview;
  switch (preview.kind) {
    case "waiting":
      return preview.commands || preview.other ? { ...preview, subagents: 0 } : preview;
    case "starting":
      return { kind: "starting" };
    case "queued":
      return { kind: "queued" };
    case "finishing":
      return { kind: "finishing" };
    case "responding":
      return { kind: "responding", provider: preview.provider };
    default:
      return preview;
  }
}

function previewAlreadyNamesSubagents(preview: ChatPreview): boolean {
  switch (preview.kind) {
    case "waiting":
      return preview.subagents > 0;
    case "starting":
    case "queued":
    case "finishing":
    case "responding":
      return (preview.subagents ?? 0) > 0;
    default:
      return false;
  }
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
function useChatAccessibilityLabel(entry: DrawerChat, step?: string | null): string {
  const gt = useGT();
  const messages = useMessages();
  const said = useChatPreviewText(entry.preview);
  const preview = step ?? said;
  const time = useChatRowTimeText(entry.time);
  const state = useChatStateWords(entry);
  const orchestrate = useOrchestrateLabel();
  const subagents =
    entry.workingSubagents > 0 && !previewAlreadyNamesSubagents(entry.preview)
      ? subagentCountText(entry.workingSubagents, messages)
      : null;
  return [
    entry.item.title,
    entry.item.orchestrator === true ? orchestrate : null,
    preview && firstSentence(preview),
    subagents,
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

function previewInk(entry: DrawerChat, dark: boolean, tint: string): ColorValue | undefined {
  if (entry.preview.kind === "failed" || entry.state.tone === "failed") {
    return MatterColors.errorInk;
  }
  if (entry.state.tone === "needs") return needsInk(dark);
  if (entry.preview.kind === "plan") return tint;
  return undefined;
}

/** The flat Duo's landscape rows stand further apart, their words on the bot tile's margins. */
export const landscapeConversationRow = {
  gap: 14.5,
  marginHorizontal: 10,
  marginVertical: 6.83,
  paddingLeft: 11.5,
  paddingRight: 13,
} as const;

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

export function ConversationContent(props: {
  title: string;
  preview: string;
  /** Draws the preview in place of plain words, where they change live. */
  live?: LiveStep | null;
  time: ChatRowTime | null;
  unread?: boolean;
  avatar: ReactNode;
  status?: ReactNode;
  badge?: ReactNode;
  detailColor?: ColorValue | undefined;
  landscape: boolean;
}) {
  const stacked = useAccessibilityTextSize();
  const light = useColorScheme() !== "dark";
  const ink = props.landscape && light ? LANDSCAPE_INK : null;
  const detailColor = props.detailColor ?? ink?.preview;
  const time = useChatRowTimeText(props.time);
  const meta = (
    <>
      {props.badge}
      {time ? (
        <MText
          variant="footnote"
          tabular
          numberOfLines={1}
          style={[styles.conversationTime, ink && { color: ink.time }]}
        >
          {time}
        </MText>
      ) : null}
    </>
  );
  return (
    <>
      <View>
        {props.avatar}
        {props.status ? <View style={styles.conversationStatus}>{props.status}</View> : null}
      </View>
      <View style={styles.body}>
        <View style={styles.conversationTitleLine}>
          <MText
            variant="body"
            weight={props.unread ? "600" : "400"}
            numberOfLines={stacked ? 3 : 1}
            style={[styles.label, styles.conversationTitle]}
          >
            {props.title}
          </MText>
          {!stacked ? meta : null}
        </View>
        {props.live && !stacked ? (
          <View style={styles.liveLine}>
            <MatterStatusText
              text={props.preview}
              variant="subheadline"
              color={detailColor ?? MatterColors.secondaryLabel}
              glint={MatterColors.label}
              style={styles.conversationPreview}
              animate={props.live.shows}
              live={props.live.runs}
            />
          </View>
        ) : (
          <MText
            variant="subheadline"
            color="secondaryLabel"
            numberOfLines={stacked ? 3 : 1}
            style={[styles.conversationPreview, detailColor ? { color: detailColor } : undefined]}
          >
            {props.preview}
          </MText>
        )}
        {stacked ? <View style={styles.stackedMeta}>{meta}</View> : null}
      </View>
    </>
  );
}

interface LiveStep {
  /** What the subagent does now; null keeps the row's own words. */
  readonly phrase: string | null;
  /** Whether the sidebar shows, so a change is worth drawing. */
  readonly shows: boolean;
  /** Whether it still works: any other state shows without waiting. */
  readonly runs: boolean;
}

interface DrawerChatRowProps {
  readonly messenger?: boolean;
  /** The flat Duo's sidebar held sideways, whose messenger rows stand further apart. */
  readonly landscape?: boolean;
  readonly outline?: boolean;
  readonly entry: DrawerChat;
  readonly selected: boolean;
  readonly edge: number;
  readonly project: EnvironmentProject | undefined;
  readonly selecting: boolean;
  readonly actionSet: ChatRowActionSet | undefined;
  readonly act: (id: string) => void;
  readonly onOpen: (entry: DrawerChat) => void;
}

/** A subagent's row, whose second line says what it is doing. */
function NestedChatRow(props: DrawerChatRowProps) {
  return <DrawerChatRowView {...props} live={useNestedLiveStep(props.entry)} />;
}

function DrawerChatRowView(props: DrawerChatRowProps & { readonly live: LiveStep | null }) {
  const { live } = props;
  const dark = useColorScheme() === "dark";
  const scale = useMatterGlyphScale();
  const stacked = useAccessibilityTextSize();
  const tint = useMatterTint();
  const selectedFill = useSelectionFill();
  const landscape = props.landscape === true;
  const conversationSelectedFill = useConversationSelectionFill(landscape);
  const ground = useSidebarSurface(landscape).ground;
  const [menuOpen, setMenuOpen] = useState(false);
  const accessibilityLabel = useChatAccessibilityLabel(props.entry, live?.phrase);
  const hasSubagentPill =
    props.entry.workingSubagents > 0 &&
    !(
      props.entry.preview.kind === "waiting" &&
      props.entry.preview.subagents === props.entry.workingSubagents &&
      !props.entry.preview.commands &&
      !props.entry.preview.other
    );
  const said = useChatPreviewText(previewForRowLine(props.entry.preview, hasSubagentPill));
  const detail = live?.phrase ?? said;
  const preview = props.outline && props.entry.preview.kind === "reply" ? null : detail;
  const timedDetail = preview !== null && !stacked;
  const time = useChatRowTimeText(props.entry.time);
  const { item, grouped, nested, lastInGroup } = props.entry;
  const gt = useGT();
  const { actionSet, act } = props;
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
  // The header's tile starts on the content edge; the tree guide drops dead-center under it.
  const guide = props.edge - margin + folderWidth(scale) / 2;
  const pillLeft = guide + 5;
  const outlineSpacer = pillLeft - PILL_PAD + 5 + (nested ? OUTLINE_STEP : 0);
  const activeSelected = props.selected && !props.selecting;
  const detailColor = previewInk(props.entry, dark, tint);
  const timeText = time ? (
    <MText variant="caption1" color="secondaryLabel" tabular numberOfLines={1} style={styles.time}>
      {time}
    </MText>
  ) : null;
  const subagentPill = hasSubagentPill ? (
    <LiveSubagentCount count={props.entry.workingSubagents} />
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
          ? [conversationRow, landscape && landscapeConversationRow]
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
                props.messenger && { borderRadius: 19 },
                props.outline && { left: pillLeft, top: 1.5, bottom: 1.5, borderRadius: 10 },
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
                <ChatStatusMark entry={props.entry} size={Math.round(8 * Math.min(1.5, scale))} />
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
                <ChatStatusMark entry={props.entry} size={Math.round(DOT * Math.min(1.5, scale))} />
              </View>
            </>
          )}
          {props.messenger ? (
            <ConversationContent
              title={item.title}
              preview={preview ?? props.project?.title ?? gt`No Project`}
              live={live}
              time={props.entry.time}
              unread={item.unread}
              avatar={<ChatTile project={props.project} size={landscape ? 45 : 46} round />}
              status={<ChatStatusMark entry={props.entry} size={10} ground={ground} />}
              badge={
                <>
                  {item.orchestrator ? <OrchestrateMark /> : null}
                  {subagentPill}
                </>
              }
              detailColor={detailColor}
              landscape={landscape}
            />
          ) : (
            <>
              {tiled && !props.selecting ? (
                <View style={stacked ? styles.rowTileTop : styles.rowTile}>
                  <ChatTile project={props.project} size={tile} />
                </View>
              ) : null}
              <View style={styles.body}>
                <View style={styles.titleLine}>
                  {/* Semibold for the active open chat or unread chats so both scan immediately. */}
                  <MText
                    variant={props.outline ? "footnote" : "subheadline"}
                    weight={activeSelected || item.unread ? "600" : "400"}
                    numberOfLines={stacked ? 3 : 1}
                    style={[
                      styles.label,
                      props.outline ? styles.outlineTitle : styles.recentTitle,
                      nested && !activeSelected && { color: MatterColors.secondaryLabel },
                      item.orchestrator === true && styles.titleHug,
                    ]}
                  >
                    {item.title}
                  </MText>
                  {item.orchestrator === true ? (
                    <>
                      <OrchestrateMark />
                      <View style={styles.titleFill} />
                    </>
                  ) : null}
                  {!stacked && subagentPill ? subagentPill : null}
                  {stacked || timedDetail ? null : timeText}
                </View>
                {preview === null ? null : (
                  <View style={timedDetail ? styles.detailLine : undefined}>
                    {live && !stacked ? (
                      <MatterStatusText
                        text={preview}
                        variant="caption1"
                        color={detailColor ?? MatterColors.secondaryLabel}
                        glint={MatterColors.label}
                        animate={live.shows}
                        live={live.runs}
                      />
                    ) : (
                      <MText
                        style={[
                          timedDetail ? styles.label : undefined,
                          detailColor ? { color: detailColor } : undefined,
                        ]}
                        variant="caption1"
                        color="secondaryLabel"
                        numberOfLines={stacked ? 3 : 1}
                      >
                        {preview}
                      </MText>
                    )}
                    {timedDetail ? timeText : null}
                  </View>
                )}
                {/* At accessibility sizes the badge and time take their own line so titles keep width. */}
                {stacked && (subagentPill || timeText) ? (
                  <View style={styles.stackedMeta}>
                    {subagentPill}
                    {timeText}
                  </View>
                ) : null}
              </View>
            </>
          )}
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
    entry.workingSubagents,
    entry.lastInGroup,
    item.title,
    item.orchestrator,
    item.unread,
    item.settled,
    item.snoozed,
    item.projectKey,
  ]);
}

function DrawerChatRowSwitch(props: DrawerChatRowProps) {
  return props.entry.nested ? (
    <NestedChatRow {...props} />
  ) : (
    <DrawerChatRowView {...props} live={null} />
  );
}

export const DrawerChatRow = memo(DrawerChatRowSwitch, (before, after) => {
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
  navRowFlush: { gap: 10 },
  navPill: {
    ...StyleSheet.absoluteFill,
    borderRadius: NAV_PILL_RADIUS,
    borderCurve: "continuous",
  },
  lane: { alignItems: "center", justifyContent: "center" },
  laneTop: { alignSelf: "flex-start", paddingTop: 4 },
  label: { flex: 1, minWidth: 0 },
  /** The Orchestrate mark follows the title's words, so the title hugs them. */
  titleHug: { flex: 0, flexShrink: 1 },
  titleFill: { flex: 1 },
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
  outlineTitle: { fontSize: 14, lineHeight: 19, letterSpacing: -0.15 },
  recentTitle: { fontSize: 14.5, lineHeight: 20, letterSpacing: -0.15 },
  branch: {
    position: "absolute",
    top: 0,
    bottom: 0,
    width: 1,
    backgroundColor: MatterColors.separator,
    opacity: 0.45,
  },
  branchLast: { bottom: 9 },
  branchEnd: { bottom: 14 },
  outlineStatus: {
    alignItems: "center",
    justifyContent: "center",
    marginRight: OUTLINE_STATUS_GAP,
  },
  projectHeader: { paddingTop: 0, paddingBottom: 0, minHeight: PROJECT_HEADER },
  projectTitle: { flexShrink: 1, fontSize: 14, lineHeight: 19, letterSpacing: -0.1 },
  sectionTitle: { fontSize: 12, lineHeight: 16, letterSpacing: 0.2 },
  projectSelectedPill: {
    position: "absolute",
    top: 2,
    bottom: 2,
    borderRadius: 10,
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
    borderRadius: PILL_RADIUS,
    borderCurve: "continuous",
    overflow: "hidden",
  },
  gutter: { alignItems: "center", justifyContent: "center", marginRight: GUTTER_GAP },
  centred: { alignSelf: "center" },
  rowTile: { alignSelf: "center", marginRight: TILE_GAP },
  rowTileTop: { marginRight: TILE_GAP },
  titleLine: { flexDirection: "row", alignItems: "center", gap: 6 },
  conversationTitleLine: { flexDirection: "row", alignItems: "center", gap: 8 },
  conversationTitle: { fontSize: 17, lineHeight: 21 },
  conversationPreview: { fontSize: 15, lineHeight: 20, marginTop: 3.5 },
  conversationTime: {
    flexShrink: 0,
    fontSize: 13,
    lineHeight: 18,
    paddingTop: 1,
    color: CONVERSATION_TIME_INK,
  },
  conversationStatus: { position: "absolute", bottom: -1, right: -1 },
  detailLine: { flexDirection: "row", alignItems: "baseline", gap: 6, marginTop: 1 },
  liveLine: { flexDirection: "row" },
  stackedMeta: { flexDirection: "row", alignItems: "center", gap: 6, marginTop: 2 },
  header: { flexDirection: "row", alignItems: "center", gap: 8 },
  headerMeta: { flexDirection: "row", alignItems: "center", gap: 6, flexShrink: 0 },
  headerDot: { width: 7, height: 7, borderRadius: 3.5 },
  headerCount: { fontSize: 11.5, lineHeight: 14 },
  subagentCount: { flexDirection: "row", alignItems: "center", gap: 4, flexShrink: 0 },
  tile: {
    overflow: "hidden",
    borderCurve: "continuous",
    alignItems: "center",
    justifyContent: "center",
  },
  faviconRim: { borderWidth: StyleSheet.hairlineWidth, borderColor: MatterColors.separator },
  spinner: { alignItems: "center", justifyContent: "center" },
  runningBadge: {
    width: 22,
    height: 22,
    borderRadius: 11,
    margin: -3,
    alignItems: "center",
    justifyContent: "center",
  },
  waitingRing: {
    width: 12,
    height: 12,
    borderRadius: 6,
    borderWidth: 1.75,
    borderColor: MatterColors.green,
  },
});
