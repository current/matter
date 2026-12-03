import type { SFSymbol } from "expo-symbols";
import { useGT } from "gt-react-native";
import { Pressable, StyleSheet, useWindowDimensions, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { PullRequestGlyph } from "../../../pull-requests/pullRequestGlyphs";
import { ChatsScreen } from "../chats/ChatsScreen";
import { useMatterRootNavigation } from "../navigation/matterRoutes";
import { useShellPalette } from "../navigation/shellPalette";
import { MSymbol } from "../ui/MSymbol";
import { MText } from "../ui/MText";
import { MatterColors, MatterSpace } from "../ui/tokens";

const MARGIN = 16;

/** Glyphs beside text grow with it, up to 1.5×, as UIKit's list icons do. */
function useGlyphSize(base: number): number {
  return Math.round(base * Math.min(1.5, Math.max(1, useWindowDimensions().fontScale)));
}

/**
 * What lies under Home's page: search, Pull Requests and Usage, then every chat. At regular width
 * the shell shows it as a sidebar instead.
 */
export function MatterDrawer() {
  const gt = useGT();
  const root = useMatterRootNavigation();
  const insets = useSafeAreaInsets();
  const palette = useShellPalette();
  const glyph = useGlyphSize(17);
  return (
    <View style={[styles.fill, { backgroundColor: palette.drawer, paddingTop: insets.top }]}>
      <View style={styles.top}>
        <Pressable
          accessibilityRole="search"
          accessibilityLabel={gt("Search chats")}
          onPress={() => root.navigate("Search")}
          style={({ pressed }) => [
            styles.capsule,
            {
              backgroundColor: palette.navFill,
              experimental_backgroundImage: palette.navGradient,
              boxShadow: palette.navShadow,
              opacity: pressed ? 0.7 : 1,
            },
          ]}
        >
          <MSymbol name="magnifyingglass" size={glyph} weight="medium" color="secondaryLabel" />
          <MText color="secondaryLabel" numberOfLines={1} style={styles.capsuleText}>
            {gt("Search")}
          </MText>
        </Pressable>
        <View style={styles.rows}>
          <DrawerRow
            icon={PullRequestGlyph.pullRequest}
            title={gt("Pull Requests")}
            onPress={() => root.navigate("PullRequests")}
          />
          <DrawerRow
            icon="gauge.with.dots.needle.33percent"
            title={gt("Usage")}
            onPress={() => root.navigate("Usage")}
          />
        </View>
        <View style={styles.rule} />
      </View>
      <View style={styles.fill}>
        <ChatsScreen />
      </View>
    </View>
  );
}

function DrawerRow(props: {
  readonly icon: SFSymbol;
  readonly title: string;
  readonly onPress: () => void;
}) {
  const glyph = useGlyphSize(19);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={props.title}
      onPress={props.onPress}
      style={({ pressed }) => [styles.row, pressed ? styles.rowPressed : null]}
    >
      <View style={[styles.rowIcon, { width: glyph + 7 }]}>
        <MSymbol name={props.icon} size={glyph} weight="medium" color="label" />
      </View>
      <MText style={styles.fill}>{props.title}</MText>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  top: { paddingHorizontal: MARGIN, gap: 10 },
  capsule: {
    minHeight: MatterSpace.hit,
    borderRadius: 999,
    borderCurve: "continuous",
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 15,
    paddingVertical: 8,
  },
  capsuleText: { flexShrink: 1 },
  rows: { marginHorizontal: -8 },
  row: {
    minHeight: MatterSpace.hit,
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingHorizontal: 8,
    paddingVertical: 8,
    borderRadius: 12,
    borderCurve: "continuous",
  },
  rowPressed: { backgroundColor: MatterColors.fill },
  rowIcon: { alignItems: "center" },
  rule: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: MatterColors.separator,
    marginHorizontal: -MARGIN,
  },
});
