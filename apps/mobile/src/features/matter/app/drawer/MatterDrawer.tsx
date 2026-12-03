import type { SFSymbol } from "expo-symbols";
import { useGT } from "gt-react-native";
import { useEffect, useRef, type ComponentRef } from "react";
import { AccessibilityInfo, Pressable, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { PullRequestGlyph } from "../../../pull-requests/pullRequestGlyphs";
import { ChatsScreen } from "../chats/ChatsScreen";
import { useMatterRootNavigation } from "../navigation/matterRoutes";
import { useShellChrome, type MatterSection } from "../navigation/shellChrome";
import { useShellPalette } from "../navigation/shellPalette";
import { MSymbol } from "../ui/MSymbol";
import { MText } from "../ui/MText";
import { MatterColors, MatterSpace, useLayoutMargin, useMatterGlyphScale } from "../ui/tokens";

/**
 * What lies under the page: search, then every section (Tasks, Canvas while it's on, Pull
 * Requests, Usage, Settings), then every chat. At regular width the shell shows it as a sidebar,
 * which leads with Home and marks the section beside it.
 */
export function MatterDrawer() {
  const gt = useGT();
  const root = useMatterRootNavigation();
  const chrome = useShellChrome();
  const insets = useSafeAreaInsets();
  const palette = useShellPalette();
  const margin = useLayoutMargin();
  const glyph = 17 * useMatterGlyphScale();
  const search = useRef<ComponentRef<typeof View>>(null);
  const revealed = chrome.drawer?.revealed ?? false;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- moves VoiceOver focus, which lives outside React, into the drawer as it opens
  useEffect(() => {
    if (revealed && search.current)
      AccessibilityInfo.sendAccessibilityEvent(search.current, "focus");
  }, [revealed]);
  const section = (name: MatterSection, title: string, icon: SFSymbol) => (
    <DrawerRow
      key={name}
      icon={icon}
      title={title}
      selected={chrome.sidebar && chrome.section === name}
      onPress={() => chrome.openSection(name)}
    />
  );
  return (
    <View style={[styles.fill, { backgroundColor: palette.drawer, paddingTop: insets.top }]}>
      <View style={[styles.top, { paddingHorizontal: margin }]}>
        <Pressable
          ref={search}
          accessibilityRole="button"
          accessibilityLabel={gt("Search chats")}
          onPress={() => root.navigate("Search")}
          style={({ pressed }) => [
            styles.capsule,
            {
              backgroundColor: palette.field,
              boxShadow: palette.fieldShadow,
              opacity: pressed ? 0.7 : 1,
            },
          ]}
        >
          <View style={[styles.capsuleIcon, { width: Math.max(20, glyph) }]}>
            <MSymbol name="magnifyingglass" size={glyph} weight="medium" color="secondaryLabel" />
          </View>
          <MText color="secondaryLabel" numberOfLines={1} style={styles.capsuleText}>
            {gt("Search")}
          </MText>
        </Pressable>
        <View style={styles.rows}>
          {chrome.sidebar ? section("HomeTab", gt("Home"), "house") : null}
          {section("TasksTab", gt("Tasks"), "list.bullet.clipboard")}
          {chrome.sections.includes("CanvasTab")
            ? section("CanvasTab", gt("Canvas"), "square.on.square.dashed")
            : null}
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
          {section("SettingsTab", gt("Settings"), "person")}
        </View>
        <View style={[styles.rule, { marginHorizontal: -margin }]} />
      </View>
      <View style={styles.fill}>
        <ChatsScreen />
      </View>
    </View>
  );
}

/** The chats' project icon, so section titles start where chat titles do. */
const CHAT_ICON = 30;

function DrawerRow(props: {
  readonly icon: SFSymbol;
  readonly title: string;
  readonly selected?: boolean;
  readonly onPress: () => void;
}) {
  const glyph = 19 * useMatterGlyphScale();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={props.title}
      accessibilityState={props.selected ? { selected: true } : undefined}
      onPress={props.onPress}
      style={({ pressed }) => [styles.row, pressed || props.selected ? styles.rowPressed : null]}
    >
      <View style={[styles.rowIcon, { width: Math.max(CHAT_ICON, glyph) }]}>
        <MSymbol name={props.icon} size={glyph} weight="medium" color="label" />
      </View>
      <MText style={styles.fill}>{props.title}</MText>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  top: { gap: 10 },
  capsule: {
    minHeight: 48,
    borderRadius: 999,
    borderCurve: "continuous",
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingLeft: 12,
    paddingRight: 16,
    paddingVertical: 8,
  },
  capsuleIcon: { alignItems: "center" },
  capsuleText: { flexShrink: 1 },
  rows: { marginHorizontal: -8 },
  row: {
    minHeight: MatterSpace.hit,
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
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
  },
});
