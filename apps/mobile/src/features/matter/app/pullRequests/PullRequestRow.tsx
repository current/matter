import { pullRequestRowStatus } from "@t3tools/client-runtime/matter/pull-request-row";
import { MenuView, type MenuAction } from "@react-native-menu/menu";
import { useGT, useMessages } from "gt-react-native";
import { memo, useState } from "react";
import { PlatformColor, Pressable, StyleSheet, useColorScheme, View } from "react-native";

import { relativeTime } from "../../relativeTime";
import {
  pullRequestListDiffStatsLabel,
  type EnvironmentPullRequestListEntry,
} from "../../../pull-requests/pullRequestList";
import { copyPullRequestLink, sharePullRequestLink } from "../../../pull-requests/pullRequestLink";
import { matterSymbol } from "../ui/matterGlyphs";
import { MGlyph } from "../ui/MGlyph";
import { MSymbol } from "../ui/MSymbol";
import { PULL_REQUEST_LOOK } from "../ui/pullRequestLook";
import { MText } from "../ui/MText";
import { menuTint, MatterSpace, useAccessibilityTextSize, useMatterGlyphScale } from "../ui/tokens";
import { MChevron, useMatterRowText } from "../ui/MList";
import {
  openInBrowser,
  pullRequestStateLabel,
  pullRequestVisualState,
  ROW_STATUS_LOOK,
  rowStatusLabel,
} from "./pullRequestPresentation";
import { PullRequestCounts } from "./PullRequestCounts";
import { PullRequestTags } from "./PullRequestTags";

const PRESSED = PlatformColor("systemGray4");

type RowAction = "open" | "browser" | "copy" | "share";

/**
 * A pull request in the list, laid out as Mail lays out a message: its state glyph, the title with
 * its age and the disclosure chevron trailing, the number, author and repository, then the
 * one thing it waits on with its first label, beside its line counts. A touch and hold opens the row's menu.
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
  const rowText = useMatterRowText();
  const { entry } = props;
  const state = pullRequestVisualState(entry);
  const look = PULL_REQUEST_LOOK[state];
  const stateLabel = pullRequestStateLabel(state, m);
  // The row stays highlighted while its menu is open, so the menu reads as this row's.
  const [menuOpen, setMenuOpen] = useState(false);
  const age = relativeTime(entry.updatedAt, props.now, m);
  const waits = pullRequestRowStatus(entry);
  const waitsLook = waits ? ROW_STATUS_LOOK[waits] : null;
  // Merged, closed or with nothing to wait on it says its state, so every row has this line and
  // the counts, which arrive after the rows, land in room that is already there.
  const waitsLabel = waits ? rowStatusLabel(waits, entry.baseBranch, m) : stateLabel;
  const detail = [`#${entry.number}`, entry.author?.login, entry.repository, props.machine]
    .filter(Boolean)
    .join("\u00a0· ");
  const counted = entry.additions + entry.deletions > 0;

  // UIKit draws these menus' symbols only when tinted, and only with a plain colour.
  const menuIcon = (image: string) => ({
    image,
    imageColor: menuTint(scheme === "dark"),
  });
  const actions: MenuAction[] = [
    {
      id: "main",
      title: "",
      displayInline: true,
      subactions: [
        { id: "open", title: gt`Open`, ...menuIcon(matterSymbol("pullRequests")) },
        { id: "browser", title: gt`Open in Browser`, ...menuIcon(matterSymbol("web")) },
      ],
    },
    {
      id: "link",
      title: "",
      displayInline: true,
      subactions: [
        { id: "copy", title: gt`Copy Link`, ...menuIcon(matterSymbol("copy")) },
        { id: "share", title: gt`Share…`, ...menuIcon(matterSymbol("share")) },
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
          waits === null || waits === "draft" ? null : waitsLabel,
          detail,
          ...entry.labels.map((label) => label.name),
          counted ? pullRequestListDiffStatsLabel(entry, m) : null,
          age,
        ]
          .filter(Boolean)
          .join(", ")}
        accessibilityHint={gt`Opens the pull request. Touch and hold for more actions.`}
        accessibilityActions={[
          { name: "browser", label: gt`Open in Browser` },
          { name: "copy", label: gt`Copy Link` },
          { name: "share", label: gt`Share…` },
        ]}
        onAccessibilityAction={({ nativeEvent }) => {
          const action = nativeEvent.actionName;
          if (action === "browser" || action === "copy" || action === "share") act(action);
        }}
        onPress={() => props.onOpen(entry)}
        style={({ pressed }) => [
          styles.row,
          pressed || menuOpen ? { backgroundColor: PRESSED } : null,
        ]}
      >
        <View style={[styles.glyph, { width: 22 * scale, paddingTop: 2 * scale }]}>
          <MGlyph name={look.glyph} size={18 * scale} color={look.ink} weight="medium" />
        </View>
        <View style={styles.text} {...rowText}>
          <View style={styles.titleLine}>
            <MText variant="rowTitle" numberOfLines={stacked ? undefined : 2} style={styles.fill}>
              {entry.title}
            </MText>
            <View style={[styles.trailing, { height: 22 * scale }]}>
              <MText variant="rowTime">{age}</MText>
              <MChevron />
            </View>
          </View>
          <MText variant="rowDetail" numberOfLines={stacked ? undefined : 2}>
            {detail}
          </MText>
          <View style={styles.line}>
            {waitsLook ? (
              <MSymbol
                name={waitsLook.symbol}
                size={14 * scale}
                weight="semibold"
                color={waitsLook.color}
              />
            ) : null}
            <MText variant="rowDetail" numberOfLines={stacked ? undefined : 1} style={styles.fill}>
              {waitsLabel}
              <PullRequestTags labels={entry.labels} />
            </MText>
            {counted ? <PullRequestCounts {...entry} /> : null}
          </View>
        </View>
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
  titleLine: { flexDirection: "row", alignItems: "flex-start", gap: 8 },
  trailing: { flexDirection: "row", alignItems: "center", gap: 6 },
  line: { flexDirection: "row", alignItems: "center", gap: 6 },
  fill: { flex: 1, minWidth: 0 },
});
