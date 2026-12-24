import { pullRequestRowStatus } from "@t3tools/client-runtime/matter/pull-request-row";
import { MenuView, type MenuAction } from "@react-native-menu/menu";
import { useGT, useMessages } from "gt-react-native";
import { memo, useState } from "react";
import { PlatformColor, Pressable, StyleSheet, useColorScheme, View } from "react-native";

import type { EnvironmentPullRequestListEntry } from "../../../pull-requests/pullRequestList";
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

const PRESSED = PlatformColor("systemGray4");

type RowAction = "open" | "browser" | "copy" | "share";

/**
 * A pull request in the list: its state glyph and title, then its number, repository and the one
 * thing it waits on, which takes a line of its own before it would cut the repository's name. The author, age, labels and line counts are on its own page.
 * A touch and hold opens the row's menu.
 */
export const PullRequestRow = memo(function PullRequestRow(props: {
  readonly entry: EnvironmentPullRequestListEntry;
  /** The repository's name in this list, with its owner where the name alone isn't enough. */
  readonly repository: string;
  /** Set when several machines list this repository. */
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
  const waits = pullRequestRowStatus(entry);
  const waitsLook = waits ? ROW_STATUS_LOOK[waits] : null;
  const waitsLabel = waits ? rowStatusLabel(waits, entry.baseBranch, m) : stateLabel;
  const place = (repository: string) =>
    [`#${entry.number}`, repository, props.machine].filter(Boolean).join("\u00a0· ");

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
          place(entry.repository),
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
          <MText variant="rowTitle" numberOfLines={stacked ? undefined : 2}>
            {entry.title}
          </MText>
          <View style={styles.line}>
            <MText variant="rowDetail" numberOfLines={stacked ? undefined : 1} style={styles.place}>
              {place(props.repository)}
            </MText>
            <View style={styles.state}>
              {waitsLook ? (
                <MSymbol
                  name={waitsLook.symbol}
                  size={13 * scale}
                  weight="semibold"
                  color={waitsLook.color}
                />
              ) : null}
              <MText
                variant="rowDetail"
                numberOfLines={stacked ? undefined : 1}
                style={styles.shrink}
              >
                {waitsLabel}
              </MText>
            </View>
          </View>
        </View>
        <View style={styles.chevron}>
          <MChevron />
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
  line: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", columnGap: 8, rowGap: 2 },
  place: { flexShrink: 1, minWidth: 0 },
  state: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    flexShrink: 1,
    minWidth: 0,
  },
  shrink: { flexShrink: 1, minWidth: 0 },
  chevron: { alignSelf: "center" },
});
