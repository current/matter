import { pullRequestRowStatus } from "@t3tools/client-runtime/matter/pull-request-row";
import { MenuView, type MenuAction } from "@react-native-menu/menu";
import { useGT, useMessages } from "gt-react-native";
import { memo, useState } from "react";
import { PlatformColor, Pressable, StyleSheet, useColorScheme, View } from "react-native";

import { SymbolView } from "../../../../components/ui/AppSymbol";
import { relativeTime } from "../../relativeTime";
import type { EnvironmentPullRequestListEntry } from "../../../pull-requests/pullRequestList";
import { copyPullRequestLink, sharePullRequestLink } from "../../../pull-requests/pullRequestLink";
import { MSymbol } from "../ui/MSymbol";
import { MText } from "../ui/MText";
import {
  MatterColors,
  MatterSpace,
  useAccessibilityTextSize,
  useMatterGlyphScale,
} from "../ui/tokens";
import { useMatterRowTextEdge } from "../ui/MList";
import {
  openInBrowser,
  PULL_REQUEST_STATE_LOOK,
  pullRequestStateLabel,
  pullRequestVisualState,
  ROW_STATUS_LOOK,
  rowStatusLabel,
} from "./pullRequestPresentation";

const PRESSED = PlatformColor("systemGray4");

type RowAction = "open" | "browser" | "copy" | "share";

/**
 * A pull request in the list, as the Mac's row reads: its state glyph and title, then the number,
 * author and repository, then the one thing it waits on with its age trailing. A touch and hold
 * opens the row's menu.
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
  const age = relativeTime(entry.updatedAt, props.now, m);
  const waits = pullRequestRowStatus(entry);
  const waitsLook = waits ? ROW_STATUS_LOOK[waits] : null;
  const waitsLabel = waits ? rowStatusLabel(waits, entry.baseBranch, m) : null;
  const detail = [`#${entry.number}`, entry.author?.login, entry.repository, props.machine]
    .filter(Boolean)
    .join("\u00a0· ");
  const ageText = (
    <MText variant="subheadline" color="secondaryInk" tabular>
      {age}
    </MText>
  );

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
        { id: "open", title: gt`Open`, ...menuIcon("arrow.up.right.square") },
        { id: "browser", title: gt`Open in Browser`, ...menuIcon("safari") },
      ],
    },
    {
      id: "link",
      title: "",
      displayInline: true,
      subactions: [
        { id: "copy", title: gt`Copy Link`, ...menuIcon("doc.on.doc") },
        { id: "share", title: gt`Share…`, ...menuIcon("square.and.arrow.up") },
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
          waits === "draft" ? null : waitsLabel,
          detail,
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
          <SymbolView name={look.symbol} size={18 * scale} tintColor={MatterColors[look.color]} />
        </View>
        <View style={styles.text} onLayout={onTextLayout}>
          <MText numberOfLines={stacked ? undefined : 2}>{entry.title}</MText>
          <View style={styles.line}>
            <MText
              variant="subheadline"
              color="secondaryInk"
              numberOfLines={stacked ? undefined : 2}
              style={styles.fill}
            >
              {detail}
            </MText>
            {waits ? null : ageText}
          </View>
          {waitsLook ? (
            <View style={styles.line}>
              <MSymbol
                name={waitsLook.symbol}
                size={14 * scale}
                weight="semibold"
                color={waitsLook.color}
              />
              <MText
                variant="subheadline"
                color="secondaryInk"
                numberOfLines={stacked ? undefined : 1}
                style={styles.fill}
              >
                {waitsLabel}
              </MText>
              {ageText}
            </View>
          ) : null}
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
  line: { flexDirection: "row", alignItems: "center", gap: 6 },
  fill: { flex: 1, minWidth: 0 },
});
