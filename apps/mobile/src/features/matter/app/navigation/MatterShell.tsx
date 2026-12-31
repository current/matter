import { useGT } from "gt-react-native";
import { useEffect, useMemo, type ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import {
  SafeAreaFrameContext,
  SafeAreaInsetsContext,
  useSafeAreaFrame,
  useSafeAreaInsets,
} from "react-native-safe-area-context";

import { createV5StackNavigator } from "../../../../native/createV5StackNavigator";
import { useMatterNeedsYouCount } from "../../attention/useNextAttention";
import { ASIDE_ADDON_ID } from "@t3tools/contracts/matterAside";
import { useAddonMachines } from "../api/matterHttp";
import { MATTER_DESIGN_ADDON_ID } from "../api/matterDesign";
import { archivePages, MatterArchivedTab } from "../archive/routes";
import { useHasMatterBots, useLoadMatterBots, MATTER_BOTS_ADDON_ID } from "../api/matterBots";
import { useLoadMatterBotInbox } from "../api/matterBotInbox";
import { useLoadMatterPhone } from "../api/matterPhone";
import { useCallAnnouncements } from "../phone/useCallAnnouncements";
import { useMatterWidgetFeed } from "../widgets/widgetFeed";
import { useLoadMatterOrchestrator } from "../orchestrate/orchestratorStore";
import { useLoadAsideMachines } from "../aside/asideStore";
import { asidePage, MatterAsideTab } from "../aside/routes";
import { AppBar } from "../barnav/AppBar";
import { botsPage, MatterBotsTab } from "../bots/routes";
import { MatterCanvasTab } from "../canvas/routes";
import { ChatsScreen } from "../chats/ChatsScreen";
import { ChatsSearchCapsule, MatterDrawer } from "../drawer/MatterDrawer";
import { HomeScreen } from "../home/HomeScreen";
import { useSaveAccountFirstName } from "../homenav/accountName";
import { HomeNavPage } from "../homenav/HomeNavPage";
import { PullRequestGlyph } from "../../../pull-requests/pullRequestGlyphs";
import { PullRequestsScreen } from "../pullRequests/PullRequestsScreen";
import { pullRequestDetailPages, pullRequestPages } from "../pullRequests/routes";
import { SearchScreen } from "../search/SearchScreen";
import { MatterSettingsTab } from "../settings/MatterSettingsTab";
import { MatterTasksTab } from "../tasks/routes";
import { usePageMargins } from "../ui/tokens";
import { UsageScreen } from "../usage/UsageScreen";
import { useNativeLayoutMetrics } from "../../../../native/native-layout-metrics";
import { enablePostureCover } from "../../../../native/posture-cover";
import { createMatterShellNavigator } from "./createMatterShellNavigator";
import { isRegularShell } from "./regularShell";
import { useHomeNavigation } from "./homeNavigation";
import { useMatterNavigationMode } from "./matterNavigationStore";
import { useOpenIncomingShares } from "./useOpenIncomingShares";
import { useShellLayout, useTabletopDeck } from "./useShellLayout";
import type {
  ChatsStackParamList,
  MatterShellParamList,
  PullRequestsStackParamList,
  SearchStackParamList,
  UsageStackParamList,
} from "./matterRoutes";
import {
  pageOptions,
  rootPageOptions,
  searchFieldOptions,
  useLargeTitle,
} from "./matterScreenOptions";
import { pageSlideLayout } from "./PageSlideLayout";
import { ShellSideInsetsContext } from "./shellChrome";
import { useShellWindow } from "./useShellWindow";

const Shell = createMatterShellNavigator<MatterShellParamList>();
const ChatsStack = createV5StackNavigator<ChatsStackParamList>();
const PullRequestsStack = createV5StackNavigator<PullRequestsStackParamList>();
const UsageStack = createV5StackNavigator<UsageStackParamList>();
const SearchStack = createV5StackNavigator<SearchStackParamList>();

/** The drawer's list as a page of its own: search, then every chat. */
function ChatsList() {
  const margins = usePageMargins();
  const home = useHomeNavigation();
  // Under the Glass Bar the bar holds search, and what is alive leads as cards.
  if (useMatterNavigationMode().bot) return <ChatsScreen cards />;
  // Under the Home navigation it is the home page: the primary bot, then chats and bots.
  if (home) return <HomeNavPage />;
  return (
    <ChatsScreen
      header={
        <View style={[styles.search, { paddingLeft: margins.left, paddingRight: margins.right }]}>
          <ChatsSearchCapsule />
        </View>
      }
    />
  );
}

function ChatsTab() {
  const gt = useGT();
  const large = useLargeTitle();
  return (
    <ChatsStack.Navigator screenLayout={pageSlideLayout}>
      <ChatsStack.Screen
        name="Chats"
        component={ChatsList}
        options={rootPageOptions(gt`Chats`, large)}
      />
      {pullRequestPages(ChatsStack, gt, large)}
      {archivePages(ChatsStack, gt, large)}
      {botsPage(ChatsStack, gt, large)}
      {asidePage(ChatsStack, gt, large)}
      <ChatsStack.Screen
        name="Usage"
        component={UsageScreen}
        options={{ ...pageOptions(gt`Usage`), headerLargeTitle: large }}
      />
    </ChatsStack.Navigator>
  );
}

function PullRequestsTab() {
  const gt = useGT();
  const large = useLargeTitle();
  return (
    <PullRequestsStack.Navigator screenLayout={pageSlideLayout}>
      <PullRequestsStack.Screen
        name="PullRequests"
        component={PullRequestsScreen}
        options={{
          ...rootPageOptions(gt`Pull Requests`, large),
          headerSearchBarOptions: searchFieldOptions(gt`Search Pull Requests`, large),
        }}
      />
      {pullRequestDetailPages(PullRequestsStack, gt)}
    </PullRequestsStack.Navigator>
  );
}

function UsageTab() {
  const gt = useGT();
  const large = useLargeTitle();
  return (
    <UsageStack.Navigator screenLayout={pageSlideLayout}>
      <UsageStack.Screen
        name="Usage"
        component={UsageScreen}
        options={rootPageOptions(gt`Usage`, large)}
      />
    </UsageStack.Navigator>
  );
}

function SearchTab() {
  const gt = useGT();
  const large = useLargeTitle();
  return (
    <SearchStack.Navigator screenLayout={pageSlideLayout}>
      <SearchStack.Screen
        name="Search"
        component={SearchScreen}
        options={rootPageOptions(gt`Search`, large)}
      />
    </SearchStack.Navigator>
  );
}

/**
 * The shell's own safe area, beside the sides it keeps clear (the iPhone Duo's bar, a landscape
 * sensor housing). They come from the native metrics: UIKit can move the Duo's bar without telling
 * the screen's safe-area provider. A nested SafeAreaProvider would measure the shell, but it hides
 * the app from accessibility once a chat opens (XCTest finds no window).
 */
function ShellSafeArea(props: { readonly children: ReactNode }) {
  const provided = useSafeAreaInsets();
  const frame = useSafeAreaFrame();
  const { top, bottom, left, right } = useNativeLayoutMetrics()?.safeArea ?? provided;
  const sides = useMemo(() => ({ left, right }), [left, right]);
  const shellInsets = useMemo(() => ({ top, bottom, left: 0, right: 0 }), [top, bottom]);
  const shellFrame = useMemo(
    () => ({
      x: frame.x + left,
      y: frame.y,
      width: frame.width - left - right,
      height: frame.height,
    }),
    [frame, left, right],
  );
  return (
    <ShellSideInsetsContext value={sides}>
      <SafeAreaFrameContext value={shellFrame}>
        <SafeAreaInsetsContext value={shellInsets}>{props.children}</SafeAreaInsetsContext>
      </SafeAreaFrameContext>
    </ShellSideInsetsContext>
  );
}

/**
 * The shell, in the navigation this device chose (Settings → Appearance and Labs). Sidebar: Home over the
 * drawer, which shows Tasks, Canvas (while Matter Design is on somewhere), Pull Requests, Usage,
 * Archived and Settings as the page beneath it. Tab bar: Dockside's nav over Home · Chats · Tasks ·
 * Canvas · Settings, with Pull Requests, Usage and Archived in Chats and Settings. The iPad always has the sidebar.
 */
export function MatterShell() {
  const gt = useGT();
  const manifests = useAddonMachines();
  const design = manifests.enabled(MATTER_DESIGN_ADDON_ID);
  const bots = manifests.enabled(MATTER_BOTS_ADDON_ID);
  useLoadMatterBots(bots.machines, manifests.machines);
  useLoadMatterBotInbox();
  const hasBots = useHasMatterBots();
  const aside = manifests.enabled(ASIDE_ADDON_ID);
  useLoadAsideMachines(aside.machines);
  useLoadMatterPhone(manifests);
  useCallAnnouncements();
  useMatterWidgetFeed();
  useSaveAccountFirstName();
  useLoadMatterOrchestrator();
  useOpenIncomingShares();
  const mode = useMatterNavigationMode();
  const home = useHomeNavigation();
  const needsYou = useMatterNeedsYouCount();
  const wide = isRegularShell(useShellWindow());
  const layout = useShellLayout();
  const tabletop = useTabletopDeck() > 0;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- native cover: only the shell lifts it, so only the shell turns it on
  useEffect(() => enablePostureCover("#F4F4F4", "#000000"), []);
  const tabs = !wide && !mode.zen && !mode.bot && mode.value === "tabs";
  // The Glass Bar lands on Chats, a section of its own; Home is its New Chat.
  const bar = mode.bot;
  // The Home navigation lands on its home page, Chats; Home is its New Chat.
  const chats = tabs || bar || home;
  return (
    <ShellSafeArea>
      <Shell.Navigator
        sidebar={<MatterDrawer />}
        tabs={tabs}
        zenMode={mode.zen}
        botBar={bar ? <AppBar /> : null}
        homeNav={home}
        initialRouteName={bar || home ? "ChatsTab" : "HomeTab"}
      >
        <Shell.Screen
          name="HomeTab"
          component={HomeScreen}
          options={{ title: gt`Home`, icon: "house", selectedIcon: "house.fill", home: true }}
        />
        {chats ? (
          <Shell.Screen
            name="ChatsTab"
            component={ChatsTab}
            options={{
              title: gt`Chats`,
              icon: "bubble.left.and.bubble.right",
              selectedIcon: "bubble.left.and.bubble.right.fill",
              badge: needsYou,
            }}
          />
        ) : null}
        <Shell.Screen
          name="TasksTab"
          component={MatterTasksTab}
          options={{
            title: gt`Tasks`,
            icon: "list.bullet.clipboard",
            selectedIcon: "list.bullet.clipboard.fill",
          }}
        />
        {design.machines.length > 0 ? (
          <Shell.Screen
            name="CanvasTab"
            component={MatterCanvasTab}
            options={{
              title: gt`Canvas`,
              icon: "square.on.square.dashed",
              selectedIcon: "square.on.square",
            }}
          />
        ) : null}
        {hasBots && !tabs ? (
          <Shell.Screen
            name="BotsTab"
            component={MatterBotsTab}
            options={{ title: gt`Bots`, icon: "person.2", selectedIcon: "person.2.fill" }}
          />
        ) : null}
        {aside.machines.length > 0 && !tabs ? (
          <Shell.Screen
            name="AsideTab"
            component={MatterAsideTab}
            options={{ title: gt`Aside`, icon: "globe" }}
          />
        ) : null}
        {tabs ? null : (
          <Shell.Screen
            name="PullRequestsTab"
            component={PullRequestsTab}
            options={{ title: gt`Pull Requests`, icon: PullRequestGlyph.pullRequest }}
          />
        )}
        {tabs ? null : (
          <Shell.Screen
            name="UsageTab"
            component={UsageTab}
            options={{ title: gt`Usage`, icon: "gauge.with.dots.needle.33percent" }}
          />
        )}
        {tabs ? null : (
          <Shell.Screen
            name="ArchivedTab"
            component={MatterArchivedTab}
            options={{
              title: gt({ context: "page title, settled chats" })`Settled`,
              icon: "archivebox",
            }}
          />
        )}
        <Shell.Screen
          name="SettingsTab"
          component={MatterSettingsTab}
          options={{ title: gt`Settings`, icon: "gearshape", selectedIcon: "gearshape.fill" }}
        />
        {/* Search is a page of its own beside a sidebar, over the deck, and as a tab of the Duo's
            vertical bar; elsewhere it opens over the shell. */}
        {layout.split || tabletop || (layout.rail !== null && !tabs) ? (
          <Shell.Screen
            name="SearchTab"
            component={SearchTab}
            options={{ title: gt`Search`, icon: "magnifyingglass" }}
          />
        ) : null}
      </Shell.Navigator>
    </ShellSafeArea>
  );
}

const styles = StyleSheet.create({ fill: { flex: 1 }, search: { paddingBottom: 8 } });
