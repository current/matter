import { EnvironmentId, ThreadId, type ScopedThreadRef } from "@t3tools/contracts";
import { LegendList } from "@legendapp/list/react-native";
import { MenuView } from "@react-native-menu/menu";
import type { SFSymbol, SymbolWeight } from "expo-symbols";
import { useGT } from "gt-react-native";
import { useEffect, useMemo, useRef, useState, type ComponentRef, type Ref } from "react";
import { AccessibilityInfo, Pressable, StyleSheet, Text, useColorScheme, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { NativeScrollView } from "../../../../native/NativeScrollViewMarker";
import { startOpeningEnvironmentThread } from "../../../../state/threads";
import { useWorkspaceConnectionState } from "../../../../state/workspace";
import { PullRequestGlyph } from "../../../pull-requests/pullRequestGlyphs";
import { CustomSnoozeSheet } from "../../../threads/CustomSnoozeSheet";
import { readMatterNextAttention, useMatterNeedsYouCount } from "../../attention/useNextAttention";
import { setMatterTimelineFold, useMatterTimelineFolds } from "../../timeline/matterTimelineFolds";
import { useChatRowActions } from "../chats/chatRowActions";
import { chatsFilterName, ChatsUndoNotice, useChatsFilterMenu } from "../chats/ChatsListParts";
import { OfflineNotice } from "../chats/ChatsScreen";
import { inChatsScope } from "../chats/chatsTimeline";
import { useChatsFilter, useChatsTimeline } from "../chats/useChatsTimeline";
import { HeaderDisc } from "../home/HeaderDisc";
import { chatKey } from "../navigation/chatPlacement";
import { useMatterRootNavigation } from "../navigation/matterRoutes";
import { useOpenChat } from "../navigation/useOpenChat";
import { useShellChrome, type MatterSection } from "../navigation/shellChrome";
import { useShellPalette } from "../navigation/shellPalette";
import { selectionHaptic } from "../ui/haptics";
import { MSymbol } from "../ui/MSymbol";
import { MText } from "../ui/MText";
import { NeedsYouMenu } from "../ui/NeedsYouMenu";
import {
  MatterColors,
  MatterSpace,
  useLayoutMargin,
  useMatterGlyphScale,
  useMatterTint,
} from "../ui/tokens";
import { buildDrawerChats, type DrawerChatsEntry } from "./drawerChats";
import {
  DRAWER_HEADER_INSET,
  DrawerChatRow,
  DrawerDestinationRow,
  DrawerSectionHeader,
} from "./DrawerRows";

const PINNED_SECTION = "pinned";
/** Room the list keeps above the New chat capsule's top edge, so its last row clears it. */
const CAPSULE_CLEARANCE = 20;
/** The list fades out from this far above the capsule's top, solid only at its middle. */
const FADE_START = 40;

/**
 * Claude's drawer with Matter's content: the wordmark with Filter and Search, the sections as
 * plain rows, Pinned, then Recents as one-line chats, and a floating New chat capsule at the
 * foot. At regular width the shell shows it as the sidebar.
 */
export function MatterDrawer() {
  const gt = useGT();
  const chrome = useShellChrome();
  const root = useMatterRootNavigation();
  const openChat = useOpenChat();
  const insets = useSafeAreaInsets();
  const palette = useShellPalette();
  const margin = useLayoutMargin();
  const dark = useColorScheme() === "dark";
  const tint = useMatterTint();
  const glyphScale = useMatterGlyphScale();
  const title = useRef<ComponentRef<typeof Text>>(null);
  const revealed = chrome.drawer?.revealed ?? false;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- moves VoiceOver focus, which lives outside React, into the drawer as it opens
  useEffect(() => {
    if (revealed && title.current) AccessibilityInfo.sendAccessibilityEvent(title.current, "focus");
  }, [revealed]);

  const filter = useChatsFilter();
  const filterMenu = useChatsFilterMenu(filter);
  const timeline = useChatsTimeline(filter.scope, { pageArchived: false });
  const { folds } = useMatterTimelineFolds();
  const pinnedOpen = folds[PINNED_SECTION] ?? true;
  const { items, nowMs, shellByKey, projectByKey } = timeline;
  const entries = useMemo(
    () =>
      buildDrawerChats({
        items: items.filter((item) => inChatsScope(item, filter.scope)),
        nowMs,
        pinnedOpen,
      }),
    [items, filter.scope, nowMs, pinnedOpen],
  );
  const recentsEmpty = entries.at(-1)?.type === "recents";
  const rowActions = useChatRowActions();
  const { connectionState } = useWorkspaceConnectionState();
  const offline = connectionState !== "connected" && connectionState !== "connecting";
  // The open chat is the selected row only while it is the page, not under another section.
  const selectedKey = chrome.section === "HomeTab" ? chatKey(chrome.chat) : null;

  // Measured, since the capsule grows with Dynamic Type.
  const [capsuleHeight, setCapsuleHeight] = useState(MatterSpace.hit + 6);
  const capsuleBottom = Math.max(12, insets.bottom - 4);
  const capsuleTop = capsuleBottom + capsuleHeight;
  const capsuleZone = capsuleTop + 8;
  const fadeHeight = capsuleTop + FADE_START;
  const percent = (fromTop: number) => `${Math.round((fromTop / fadeHeight) * 100)}%`;
  const bottomFade = `linear-gradient(180deg, rgba(${palette.drawerRgb},0) 0%, rgba(${palette.drawerRgb},0.85) ${percent(FADE_START)}, rgba(${palette.drawerRgb},1) ${percent(FADE_START + capsuleHeight / 2)}, rgba(${palette.drawerRgb},1) 100%)`;

  // The chats waiting on the user, in the attention queue's order: each tap opens the next.
  const needsYou = useMatterNeedsYouCount();
  const openNextNeedsYou = () => {
    const open = chrome.chat;
    const { next } = readMatterNextAttention(
      open === null
        ? null
        : {
            environmentId: EnvironmentId.make(open.environmentId),
            threadId: ThreadId.make(open.threadId),
          },
    );
    if (next === null) return chrome.drawer?.close();
    openWaiting(next);
  };
  const openWaiting = (ref: ScopedThreadRef) => {
    startOpeningEnvironmentThread(ref.environmentId, ref.threadId);
    openChat({ environmentId: ref.environmentId, threadId: ref.threadId });
  };

  const open = (entry: Extract<DrawerChatsEntry, { type: "chat" }>) => {
    const chat = { environmentId: entry.item.ref.environmentId, threadId: entry.item.ref.threadId };
    startOpeningEnvironmentThread(chat.environmentId as EnvironmentId, chat.threadId as ThreadId);
    openChat(chat);
  };
  const destination = (
    name: MatterSection,
    label: string,
    icon: SFSymbol,
    weight?: SymbolWeight,
  ) => (
    <DrawerDestinationRow
      key={name}
      icon={icon}
      weight={weight}
      title={label}
      selected={chrome.section === name}
      margin={margin}
      onPress={() => chrome.openSection(name)}
    />
  );

  const filterTrailing = filter.active ? (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={gt`Show All Chats`}
      accessibilityHint={chatsFilterName(filter)}
      onPress={() => {
        selectionHaptic();
        filter.clear();
      }}
      hitSlop={{ left: 8, right: 12 }}
      style={({ pressed }) => [styles.filterChip, { opacity: pressed ? 0.6 : 1 }]}
    >
      <MText variant="subheadline" numberOfLines={1} style={[styles.shrink, { color: tint }]}>
        {chatsFilterName(filter)}
      </MText>
      <MSymbol name="xmark.circle.fill" size={16 * glyphScale} tintColor={tint} />
    </Pressable>
  ) : null;

  return (
    <View style={[styles.fill, { backgroundColor: palette.drawer }]}>
      <View
        style={[
          styles.header,
          { paddingTop: insets.top, paddingLeft: margin + 2, paddingRight: margin },
        ]}
      >
        <Text
          ref={title}
          accessibilityRole="header"
          numberOfLines={1}
          maxFontSizeMultiplier={1.3}
          style={[styles.wordmark, { color: palette.ink }]}
        >
          Matter
        </Text>
        <MenuView
          actions={filterMenu.actions}
          title={gt`Show Chats From`}
          themeVariant={dark ? "dark" : "light"}
          onPressAction={({ nativeEvent }) => filterMenu.onPick(nativeEvent.event)}
        >
          {/* The menu's own button takes the tap; the disc only draws it. */}
          <HeaderDisc label={gt`Filter chats`} onPress={() => undefined}>
            {/* Not decreasing lines: beside the menu disc's lines they read as a second menu. */}
            <MSymbol
              name="slider.horizontal.3"
              size={18}
              tintColor={filter.active ? tint : palette.ink}
            />
          </HeaderDisc>
        </MenuView>
        <HeaderDisc label={gt`Search`} onPress={() => root.navigate("Search")}>
          <MSymbol name="magnifyingglass" size={19} tintColor={palette.ink} />
        </HeaderDisc>
      </View>
      <View style={styles.fill}>
        <LegendList
          renderScrollComponent={NativeScrollView}
          data={entries}
          estimatedItemSize={60}
          extraData={selectedKey}
          recycleItems={false}
          keyExtractor={(entry) => entry.key}
          contentContainerStyle={{ paddingTop: 8, paddingBottom: capsuleZone + CAPSULE_CLEARANCE }}
          style={styles.fill}
          ListHeaderComponent={
            <View style={styles.destinations}>
              {needsYou > 0 ? (
                <NeedsYouMenu onOpen={openWaiting}>
                  <DrawerDestinationRow
                    icon="exclamationmark.bubble"
                    title={gt`Needs You`}
                    selected={false}
                    margin={margin}
                    badge={needsYou}
                    onPress={openNextNeedsYou}
                  />
                </NeedsYouMenu>
              ) : null}
              {destination("TasksTab", gt`Tasks`, "list.bullet.clipboard")}
              {chrome.sections.includes("CanvasTab")
                ? destination("CanvasTab", gt`Canvas`, "square.on.square.dashed")
                : null}
              {destination(
                "PullRequestsTab",
                gt`Pull Requests`,
                PullRequestGlyph.pullRequest,
                "regular",
              )}
              {destination("UsageTab", gt`Usage`, "gauge.with.dots.needle.33percent")}
              {chrome.sections.includes("ArchivedTab")
                ? destination(
                    "ArchivedTab",
                    gt({ context: "page title, settled chats" })`Settled`,
                    "archivebox",
                  )
                : null}
              {destination("SettingsTab", gt`Settings`, "gearshape")}
              {offline ? <OfflineNotice /> : null}
            </View>
          }
          ListFooterComponent={
            recentsEmpty ? (
              <MText
                variant="subheadline"
                color="tertiaryLabel"
                style={{ paddingHorizontal: margin + DRAWER_HEADER_INSET, paddingVertical: 8 }}
              >
                {filter.active
                  ? gt`No chats in ${{ name: chatsFilterName(filter) }}`
                  : gt`Chats you start show up here.`}
              </MText>
            ) : null
          }
          renderItem={({ item: entry }) => {
            if (entry.type === "pinned") {
              return (
                <DrawerSectionHeader
                  title={gt`Pinned`}
                  margin={margin}
                  open={entry.open}
                  onToggle={() => {
                    selectionHaptic();
                    setMatterTimelineFold(PINNED_SECTION, !entry.open);
                  }}
                />
              );
            }
            if (entry.type === "recents") {
              return (
                <DrawerSectionHeader
                  title={gt`Recents`}
                  margin={margin}
                  trailing={filterTrailing}
                />
              );
            }
            return (
              <DrawerChatRow
                entry={entry}
                selected={entry.key === selectedKey}
                margin={margin}
                project={
                  entry.item.projectKey ? projectByKey.get(entry.item.projectKey) : undefined
                }
                shell={shellByKey.get(entry.key)}
                actionsFor={rowActions.actionsFor}
                onAction={rowActions.run}
                onOpen={open}
              />
            );
          }}
        />
        {/* The list scrolls on under the header and fades out beneath it. */}
        <View
          pointerEvents="none"
          style={[styles.topFade, { experimental_backgroundImage: palette.drawerTopFade }]}
        />
        <View
          pointerEvents="none"
          style={[
            styles.bottomFade,
            { height: fadeHeight, experimental_backgroundImage: bottomFade },
          ]}
        />
        <NewChatCapsule
          bottom={capsuleBottom}
          onHeight={setCapsuleHeight}
          margin={margin}
          onPress={() => chrome.openSection("HomeTab")}
        />
      </View>
      <ChatsUndoNotice bottom={capsuleZone + 8} margin={margin} />
      {rowActions.customSnooze ? (
        <CustomSnoozeSheet
          onClose={rowActions.closeCustomSnooze}
          onSnooze={(until) => {
            const thread = rowActions.customSnooze;
            rowActions.closeCustomSnooze();
            if (thread) rowActions.snooze(thread, until);
          }}
        />
      ) : null}
    </View>
  );
}

/** Claude's New chat: an ink capsule floating over the list's end, inverted in dark mode. */
function NewChatCapsule(props: {
  readonly bottom: number;
  readonly margin: number;
  readonly onHeight: (height: number) => void;
  readonly onPress: () => void;
}) {
  const gt = useGT();
  const palette = useShellPalette();
  const glyph = 17 * Math.min(1.6, useMatterGlyphScale());
  return (
    <View
      pointerEvents="box-none"
      style={[styles.capsuleSlot, { bottom: props.bottom, paddingHorizontal: props.margin }]}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={gt`New chat`}
        onPress={props.onPress}
        onLayout={(event) => props.onHeight(Math.round(event.nativeEvent.layout.height))}
        style={({ pressed }) => [
          styles.capsule,
          {
            backgroundColor: MatterColors.label,
            boxShadow: palette.capsuleShadow,
            transform: [{ scale: pressed ? 0.97 : 1 }],
            opacity: pressed ? 0.85 : 1,
          },
        ]}
      >
        <MSymbol name="plus" size={glyph} weight="medium" color="background" />
        <MText
          weight="500"
          color="background"
          numberOfLines={1}
          maxFontSizeMultiplier={1.6}
          style={styles.shrink}
        >
          {gt`New chat`}
        </MText>
      </Pressable>
    </View>
  );
}

/** Sleeve's search capsule over the Chats tab's list; it opens Search. */
export function ChatsSearchCapsule({ ref }: { readonly ref?: Ref<ComponentRef<typeof View>> }) {
  const gt = useGT();
  const root = useMatterRootNavigation();
  const palette = useShellPalette();
  const glyph = 17 * useMatterGlyphScale();
  return (
    <Pressable
      ref={ref}
      accessibilityRole="button"
      accessibilityLabel={gt`Search chats`}
      onPress={() => root.navigate("Search")}
      style={({ pressed }) => [
        styles.searchCapsule,
        {
          backgroundColor: palette.field,
          boxShadow: palette.fieldShadow,
          opacity: pressed ? 0.7 : 1,
        },
      ]}
    >
      <View style={[styles.searchIcon, { width: Math.max(20, glyph) }]}>
        <MSymbol name="magnifyingglass" size={glyph} weight="medium" color="secondaryLabel" />
      </View>
      <MText color="secondaryLabel" numberOfLines={1} style={styles.shrink}>
        {gt`Search`}
      </MText>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  shrink: { flexShrink: 1 },
  // Above the list's top fade, which would otherwise cut the discs' glass shadows off flat.
  header: { flexDirection: "row", alignItems: "center", gap: 10, paddingBottom: 6, zIndex: 1 },
  wordmark: {
    flex: 1,
    fontSize: 30,
    lineHeight: 36,
    fontWeight: "700",
    letterSpacing: -0.6,
  },
  destinations: { paddingBottom: 6 },
  filterChip: {
    flexShrink: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    minHeight: MatterSpace.hit,
  },
  topFade: { position: "absolute", top: 0, left: 0, right: 0, height: 22 },
  bottomFade: { position: "absolute", bottom: 0, left: 0, right: 0 },
  capsuleSlot: { position: "absolute", left: 0, right: 0, alignItems: "flex-end" },
  capsule: {
    minHeight: MatterSpace.hit + 6,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingLeft: 20,
    paddingRight: 24,
    paddingVertical: 10,
    borderRadius: 999,
    borderCurve: "continuous",
  },
  searchCapsule: {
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
  searchIcon: { alignItems: "center" },
});
