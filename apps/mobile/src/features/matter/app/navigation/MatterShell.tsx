import { useGT } from "gt-react-native";
import { StyleSheet, useWindowDimensions, View } from "react-native";

import { createV5StackNavigator } from "../../../../native/createV5StackNavigator";
import { useMatterDesignMachines } from "../api/matterDesign";
import { CanvasScreen } from "../canvas/CanvasScreen";
import { ChatsScreen } from "../chats/ChatsScreen";
import { ChatsSearchCapsule, MatterDrawer } from "../drawer/MatterDrawer";
import { HomeScreen } from "../home/HomeScreen";
import { PullRequestGlyph } from "../../../pull-requests/pullRequestGlyphs";
import { PullRequestsScreen } from "../pullRequests/PullRequestsScreen";
import { MatterSettingsTab } from "../settings/MatterSettingsTab";
import { TasksScreen } from "../tasks/TasksScreen";
import { useLayoutMargin } from "../ui/tokens";
import { UsageScreen } from "../usage/UsageScreen";
import { createMatterShellNavigator, isRegularShell } from "./createMatterShellNavigator";
import { useMatterNavigationMode } from "./matterNavigationStore";
import type {
  CanvasStackParamList,
  ChatsStackParamList,
  MatterShellParamList,
  PullRequestsStackParamList,
  TasksStackParamList,
  UsageStackParamList,
} from "./matterRoutes";
import { pageOptions, rootPageOptions } from "./matterScreenOptions";

const Shell = createMatterShellNavigator<MatterShellParamList>();
const ChatsStack = createV5StackNavigator<ChatsStackParamList>();
const TasksStack = createV5StackNavigator<TasksStackParamList>();
const CanvasStack = createV5StackNavigator<CanvasStackParamList>();
const PullRequestsStack = createV5StackNavigator<PullRequestsStackParamList>();
const UsageStack = createV5StackNavigator<UsageStackParamList>();

/** The drawer's list as a page of its own: search, then every chat. */
function ChatsList() {
  const margin = useLayoutMargin();
  return (
    <ChatsScreen
      header={
        <View style={[styles.search, { paddingHorizontal: margin }]}>
          <ChatsSearchCapsule />
        </View>
      }
    />
  );
}

function ChatsTab() {
  const gt = useGT();
  return (
    <ChatsStack.Navigator>
      <ChatsStack.Screen
        name="Chats"
        component={ChatsList}
        options={rootPageOptions(gt("Chats"))}
      />
      <ChatsStack.Screen
        name="PullRequests"
        component={PullRequestsScreen}
        options={pageOptions(gt("Pull Requests"))}
      />
      <ChatsStack.Screen name="Usage" component={UsageScreen} options={pageOptions(gt("Usage"))} />
    </ChatsStack.Navigator>
  );
}

function TasksTab() {
  const gt = useGT();
  return (
    <TasksStack.Navigator>
      <TasksStack.Screen
        name="Tasks"
        component={TasksScreen}
        options={rootPageOptions(gt("Tasks"))}
      />
    </TasksStack.Navigator>
  );
}

function CanvasTab() {
  const gt = useGT();
  return (
    <CanvasStack.Navigator>
      <CanvasStack.Screen
        name="Canvas"
        component={CanvasScreen}
        options={rootPageOptions(gt("Canvas"))}
      />
    </CanvasStack.Navigator>
  );
}

function PullRequestsTab() {
  const gt = useGT();
  return (
    <PullRequestsStack.Navigator>
      <PullRequestsStack.Screen
        name="PullRequests"
        component={PullRequestsScreen}
        options={rootPageOptions(gt("Pull Requests"))}
      />
    </PullRequestsStack.Navigator>
  );
}

function UsageTab() {
  const gt = useGT();
  return (
    <UsageStack.Navigator>
      <UsageStack.Screen
        name="Usage"
        component={UsageScreen}
        options={rootPageOptions(gt("Usage"))}
      />
    </UsageStack.Navigator>
  );
}

/**
 * The shell, in the navigation this device chose (Settings → Appearance). Sidebar: Home over the
 * drawer, which shows Tasks, Canvas (while Matter Design is on somewhere), Pull Requests, Usage
 * and Settings as the page beneath it. Tab bar: Dockside's nav over Home · Chats · Tasks · Canvas ·
 * Settings, with Pull Requests and Usage in Chats and Settings. The iPad always has the sidebar.
 */
export function MatterShell() {
  const gt = useGT();
  const design = useMatterDesignMachines();
  const mode = useMatterNavigationMode();
  const wide = isRegularShell(useWindowDimensions().width);
  // The stored choice is read in a moment; until then the shell waits rather than flip.
  if (!mode.loaded) return null;
  const tabs = !wide && mode.value === "tabs";
  return (
    <Shell.Navigator sidebar={<MatterDrawer />} tabs={tabs}>
      <Shell.Screen
        name="HomeTab"
        component={HomeScreen}
        options={{ title: gt("Home"), icon: "house", selectedIcon: "house.fill", home: true }}
      />
      {tabs ? (
        <Shell.Screen
          name="ChatsTab"
          component={ChatsTab}
          options={{
            title: gt("Chats"),
            icon: "bubble.left.and.bubble.right",
            selectedIcon: "bubble.left.and.bubble.right.fill",
          }}
        />
      ) : null}
      <Shell.Screen
        name="TasksTab"
        component={TasksTab}
        options={{
          title: gt("Tasks"),
          icon: "list.bullet.clipboard",
          selectedIcon: "list.bullet.clipboard.fill",
        }}
      />
      {design.machines.length > 0 ? (
        <Shell.Screen
          name="CanvasTab"
          component={CanvasTab}
          options={{
            title: gt("Canvas"),
            icon: "square.on.square.dashed",
            selectedIcon: "square.on.square",
          }}
        />
      ) : null}
      {tabs ? null : (
        <Shell.Screen
          name="PullRequestsTab"
          component={PullRequestsTab}
          options={{ title: gt("Pull Requests"), icon: PullRequestGlyph.pullRequest }}
        />
      )}
      {tabs ? null : (
        <Shell.Screen
          name="UsageTab"
          component={UsageTab}
          options={{ title: gt("Usage"), icon: "gauge.with.dots.needle.33percent" }}
        />
      )}
      <Shell.Screen
        name="SettingsTab"
        component={MatterSettingsTab}
        options={{ title: gt("Settings"), icon: "person.fill" }}
      />
    </Shell.Navigator>
  );
}

const styles = StyleSheet.create({ search: { paddingBottom: 8 } });
