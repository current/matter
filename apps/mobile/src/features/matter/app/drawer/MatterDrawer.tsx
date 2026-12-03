import type { SFSymbol } from "expo-symbols";
import { useGT } from "gt-react-native";
import { useEffect, useRef, useState, type ComponentRef, type Ref } from "react";
import {
  AccessibilityInfo,
  PlatformColor,
  Pressable,
  StyleSheet,
  useWindowDimensions,
  View,
} from "react-native";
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
 * What lies under the page: search, then Home and every section (Tasks, Canvas while it's on,
 * Pull Requests, Usage, Settings), marking the one the page shows, then every chat, all in one
 * scroll. At regular width the shell shows it as a sidebar.
 */
export function MatterDrawer() {
  const gt = useGT();
  const chrome = useShellChrome();
  const insets = useSafeAreaInsets();
  const palette = useShellPalette();
  const margin = useLayoutMargin();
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
      selected={chrome.section === name && (name !== "HomeTab" || chrome.chat === null)}
      onPress={() => chrome.openSection(name)}
    />
  );
  const header = (
    <View style={[styles.top, { paddingHorizontal: margin }]}>
      <ChatsSearchCapsule ref={search} />
      <View style={styles.rows}>
        {section("HomeTab", gt("Home"), "house")}
        {section("TasksTab", gt("Tasks"), "list.bullet.clipboard")}
        {chrome.sections.includes("CanvasTab")
          ? section("CanvasTab", gt("Canvas"), "square.on.square.dashed")
          : null}
        {section("PullRequestsTab", gt("Pull Requests"), PullRequestGlyph.pullRequest)}
        {section("UsageTab", gt("Usage"), "gauge.with.dots.needle.33percent")}
        {section("SettingsTab", gt("Settings"), "gearshape")}
      </View>
      <View style={[styles.rule, { marginHorizontal: -margin }]} />
    </View>
  );
  return (
    <View style={[styles.fill, { backgroundColor: palette.drawer }]}>
      <ChatsScreen header={header} onOpen={chrome.openChat} selected={chrome.chat} />
      {/* The list scrolls on under the status bar and fades out beneath it. */}
      <View
        pointerEvents="none"
        style={[
          styles.topFade,
          { height: insets.top + 24, experimental_backgroundImage: palette.drawerTopFade },
        ]}
      />
    </View>
  );
}

/** Sleeve's search capsule over the chats; it opens Search. */
export function ChatsSearchCapsule({ ref }: { readonly ref?: Ref<ComponentRef<typeof View>> }) {
  const gt = useGT();
  const root = useMatterRootNavigation();
  const palette = useShellPalette();
  const glyph = 17 * useMatterGlyphScale();
  return (
    <Pressable
      ref={ref}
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
  );
}

/** The chats' project icon, so section titles start where chat titles do. */
const CHAT_ICON = 30;
/** MText's body line at the default text size. */
const BODY_LINE = 22;

function DrawerRow(props: {
  readonly icon: SFSymbol;
  readonly title: string;
  readonly selected?: boolean;
  readonly onPress: () => void;
}) {
  const glyph = 19 * useMatterGlyphScale();
  // A label that wraps keeps its glyph on its first line, as UIKit's list cells do.
  const estimate = Math.round(BODY_LINE * useWindowDimensions().fontScale);
  const [measured, setMeasured] = useState<number | null>(null);
  const line = measured ?? estimate;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={props.title}
      accessibilityState={props.selected ? { selected: true } : undefined}
      onPress={props.onPress}
      style={({ pressed }) => [
        styles.row,
        { paddingVertical: Math.max(8, (MatterSpace.hit - line) / 2) },
        pressed ? styles.rowPressed : props.selected ? styles.rowSelected : null,
      ]}
    >
      <View style={[styles.rowIcon, { width: Math.max(CHAT_ICON, glyph), height: line }]}>
        <MSymbol name={props.icon} size={glyph} weight="medium" color="label" />
      </View>
      <MText
        style={styles.fill}
        onTextLayout={(event) => {
          const first = event.nativeEvent.lines[0]?.height;
          if (first !== undefined) setMeasured(Math.round(first));
        }}
      >
        {props.title}
      </MText>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  topFade: { position: "absolute", top: 0, left: 0, right: 0 },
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
    alignItems: "flex-start",
    gap: 12,
    paddingHorizontal: 8,
    borderRadius: 12,
    borderCurve: "continuous",
  },
  rowSelected: { backgroundColor: MatterColors.fill },
  rowPressed: { backgroundColor: PlatformColor("secondarySystemFill") },
  rowIcon: { alignItems: "center", justifyContent: "center" },
  rule: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: MatterColors.separator,
  },
});
