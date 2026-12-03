import { MenuView, type MenuAction } from "@react-native-menu/menu";
import { useGT, useMessages } from "gt-react-native";
import type { SFSymbol } from "expo-symbols";
import { memo, useState } from "react";
import { PlatformColor, Pressable, StyleSheet, useColorScheme, View } from "react-native";

import { relativeTime } from "../../../../lib/time";
import {
  pullRequestListReviewStatus,
  type EnvironmentPullRequestListEntry,
} from "../../../pull-requests/pullRequestList";
import { copyPullRequestLink, sharePullRequestLink } from "../../../pull-requests/pullRequestLink";
import { MSymbol } from "../ui/MSymbol";
import { MText } from "../ui/MText";
import {
  MatterSpace,
  useAccessibilityTextSize,
  useMatterGlyphScale,
  type MatterColorName,
} from "../ui/tokens";
import { useMatterRowTextEdge } from "../ui/MList";
import {
  CHECKS_LOOK,
  checksStateLabel,
  openInBrowser,
  PULL_REQUEST_STATE_LOOK,
  pullRequestStateLabel,
  pullRequestVisualState,
} from "./pullRequestPresentation";

const PRESSED = PlatformColor("systemGray4");

const REVIEW_COLOR = {
  "accent-danger-foreground": "red",
  "accent-adaptive-emerald-600-400": "green",
  "accent-warning-foreground": "orange",
  "accent-icon-muted": "secondaryLabel",
} as const satisfies Record<string, MatterColorName>;

type RowAction = "open" | "browser" | "copy" | "share";

/**
 * A pull request in the list: its state glyph, the title, and `repo #n · author · age` under it
 * (the author left out when it is the repository's owner).
 * Checks and review sit on the trailing edge as glyphs, and move under the text with their words
 * at accessibility sizes. A touch and hold opens the row's menu.
 */
export const PullRequestRow = memo(function PullRequestRow(props: {
  readonly entry: EnvironmentPullRequestListEntry;
  readonly now: number;
  /** Set when several machines list pull requests. */
  readonly machine: string | null;
  readonly onOpen: (entry: EnvironmentPullRequestListEntry) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const scheme = useColorScheme();
  const scale = useMatterGlyphScale();
  const stacked = useAccessibilityTextSize();
  const onTextLayout = useMatterRowTextEdge();
  const { entry } = props;
  const state = pullRequestVisualState(entry);
  const look = PULL_REQUEST_STATE_LOOK[state];
  const stateLabel = pullRequestStateLabel(state, m);
  // The row stays highlighted while its menu is open, so the menu reads as this row's.
  const [menuOpen, setMenuOpen] = useState(false);
  const review = pullRequestListReviewStatus(entry, m);
  const reviewShown = review && entry.state === "open" && review.tint !== "accent-icon-muted";
  const checks = entry.checksState && entry.state === "open" ? entry.checksState : null;
  const age = relativeTime(entry.updatedAt, props.now, m);
  const owner = entry.repository.split("/")[0]?.toLowerCase();
  const author = entry.author?.login.toLowerCase() === owner ? null : (entry.author?.login ?? null);
  const detail = [
    `${entry.repository} #${entry.number}`,
    state === "draft" ? stateLabel : null,
    author,
    age,
    props.machine,
  ]
    .filter(Boolean)
    .join("\u00a0· ");

  const status = [
    checks
      ? {
          key: "checks",
          ...CHECKS_LOOK[checks],
          size: 15,
          label: checksStateLabel(checks, m),
        }
      : null,
    reviewShown
      ? {
          key: "review",
          symbol: review.icon,
          color: REVIEW_COLOR[review.tint],
          size: 15,
          label: review.accessibleLabel,
        }
      : null,
  ].filter((item) => item !== null);

  // UIKit draws these menus' symbols only when tinted, and only with a plain colour.
  const menuIcon = (image: string) => ({
    image,
    imageColor: scheme === "dark" ? "#FFFFFF" : "#000000",
  });
  const actions: MenuAction[] = [
    {
      id: "main",
      title: "",
      displayInline: true,
      subactions: [
        { id: "open", title: gt("Open"), ...menuIcon("arrow.up.right.square") },
        { id: "browser", title: gt("Open in Browser"), ...menuIcon("safari") },
      ],
    },
    {
      id: "link",
      title: "",
      displayInline: true,
      subactions: [
        { id: "copy", title: gt("Copy Link"), ...menuIcon("doc.on.doc") },
        { id: "share", title: gt("Share…"), ...menuIcon("square.and.arrow.up") },
      ],
    },
  ];
  const act = (action: RowAction) => {
    if (action === "open") props.onOpen(entry);
    else if (action === "browser") openInBrowser(entry.url);
    else if (action === "copy") copyPullRequestLink(entry);
    else sharePullRequestLink(entry);
  };

  return (
    <MenuView
      title={`${entry.repository} #${entry.number}`}
      actions={actions}
      themeVariant={scheme === "dark" ? "dark" : "light"}
      shouldOpenOnLongPress
      onOpenMenu={() => setMenuOpen(true)}
      onCloseMenu={() => setMenuOpen(false)}
      onPressAction={({ nativeEvent }) => {
        const action = nativeEvent.event;
        if (action === "open" || action === "browser" || action === "copy" || action === "share")
          act(action);
      }}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={[
          entry.title,
          stateLabel,
          `${entry.repository} #${entry.number}`,
          author,
          age,
          props.machine,
          ...status.map((item) => item.label),
        ]
          .filter(Boolean)
          .join(", ")}
        accessibilityHint={gt("Opens the pull request. Touch and hold for more actions.")}
        accessibilityActions={[
          { name: "activate" },
          { name: "browser", label: gt("Open in Browser") },
          { name: "copy", label: gt("Copy Link") },
          { name: "share", label: gt("Share…") },
        ]}
        onAccessibilityAction={({ nativeEvent }) => {
          const action = nativeEvent.actionName;
          if (action === "activate") act("open");
          else if (action === "browser" || action === "copy" || action === "share") act(action);
        }}
        onPress={() => props.onOpen(entry)}
        style={({ pressed }) => [
          styles.row,
          pressed || menuOpen ? { backgroundColor: PRESSED } : null,
        ]}
      >
        <View style={[styles.glyph, { width: 22 * scale, paddingTop: 1 * scale }]}>
          <MSymbol name={look.symbol} size={18 * scale} weight="medium" color={look.color} />
        </View>
        <View style={styles.text} onLayout={onTextLayout}>
          <MText numberOfLines={stacked ? undefined : 3}>{entry.title}</MText>
          <MText variant="subheadline" color="secondaryLabel">
            {detail}
          </MText>
          {stacked && status.length > 0 ? (
            <View style={styles.stackedStatus}>
              {status.map((item) => (
                <StatusWord key={item.key} item={item} size={item.size * scale} />
              ))}
            </View>
          ) : null}
        </View>
        {!stacked && status.length > 0 ? (
          <View style={styles.trailing}>
            {status.map((item) => (
              <View key={item.key} style={[styles.trailingGlyph, { height: 22 * scale }]}>
                <MSymbol
                  name={item.symbol}
                  size={item.size * scale}
                  weight="semibold"
                  color={item.color}
                />
              </View>
            ))}
          </View>
        ) : null}
      </Pressable>
    </MenuView>
  );
});

const styles = StyleSheet.create({
  row: {
    minHeight: MatterSpace.rowMinHeight + 8,
    paddingHorizontal: 16,
    paddingVertical: MatterSpace.rowVertical,
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 12,
  },
  glyph: { alignItems: "center" },
  text: { flex: 1, minWidth: 0, gap: 2 },
  stackedStatus: { flexDirection: "row", flexWrap: "wrap", columnGap: 16, rowGap: 4 },
  statusWord: { flexDirection: "row", alignItems: "flex-start", gap: 6, flexShrink: 1 },
  statusText: { flexShrink: 1 },
  trailing: { flexDirection: "row", alignItems: "flex-start", gap: 8 },
  trailingGlyph: { minWidth: 15, alignItems: "center", justifyContent: "center" },
});

/** A status glyph and its words; the glyph centres on the first line when the words wrap. */
function StatusWord(props: {
  readonly item: {
    readonly symbol: SFSymbol;
    readonly color: MatterColorName;
    readonly label: string;
  };
  readonly size: number;
}) {
  const [firstLine, setFirstLine] = useState(props.size);
  return (
    <View style={styles.statusWord}>
      <View style={{ marginTop: Math.max(0, (firstLine - props.size) / 2) }}>
        <MSymbol
          name={props.item.symbol}
          size={props.size}
          weight="semibold"
          color={props.item.color}
        />
      </View>
      <MText
        variant="subheadline"
        color="secondaryLabel"
        style={styles.statusText}
        onTextLayout={(event) => {
          const height = event.nativeEvent.lines[0]?.height;
          if (height !== undefined && height !== firstLine) setFirstLine(height);
        }}
      >
        {props.item.label}
      </MText>
    </View>
  );
}
