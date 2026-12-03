import { useGT } from "gt-react-native";

import { createV5StackNavigator } from "../../../../native/createV5StackNavigator";
import { useMatterDesignMachines } from "../api/matterDesign";
import { CanvasScreen } from "../canvas/CanvasScreen";
import { ChatsScreen } from "../chats/ChatsScreen";
import { MachineScreen } from "../machines/MachineScreen";
import { MachinesScreen } from "../machines/MachinesScreen";
import { PullRequestsScreen } from "../pullRequests/PullRequestsScreen";
import { SearchScreen } from "../search/SearchScreen";
import { DeveloperScreen } from "../settings/DeveloperScreen";
import { SettingsScreen } from "../settings/SettingsScreen";
import { TasksScreen } from "../tasks/TasksScreen";
import { UsageScreen } from "../usage/UsageScreen";
import { createMatterTabNavigator } from "./createMatterTabNavigator";
import type {
  CanvasStackParamList,
  ChatsStackParamList,
  MatterTabParamList,
  SearchStackParamList,
  SettingsStackParamList,
  TasksStackParamList,
} from "./matterRoutes";
import { pageOptions, rootPageOptions } from "./matterScreenOptions";

const Tab = createMatterTabNavigator<MatterTabParamList>();
const ChatsStack = createV5StackNavigator<ChatsStackParamList>();
const TasksStack = createV5StackNavigator<TasksStackParamList>();
const CanvasStack = createV5StackNavigator<CanvasStackParamList>();
const SettingsStack = createV5StackNavigator<SettingsStackParamList>();
const SearchStack = createV5StackNavigator<SearchStackParamList>();

function ChatsTab() {
  const gt = useGT();
  return (
    <ChatsStack.Navigator>
      <ChatsStack.Screen
        name="Chats"
        component={ChatsScreen}
        options={rootPageOptions(gt("Chats"), false)}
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

function SettingsTab() {
  const gt = useGT();
  return (
    <SettingsStack.Navigator>
      <SettingsStack.Screen
        name="Settings"
        component={SettingsScreen}
        options={rootPageOptions(gt("Settings"))}
      />
      <SettingsStack.Screen
        name="Machines"
        component={MachinesScreen}
        options={pageOptions(gt("Machines"))}
      />
      <SettingsStack.Screen name="Machine" component={MachineScreen} options={pageOptions("")} />
      <SettingsStack.Screen
        name="Developer"
        component={DeveloperScreen}
        options={pageOptions(gt("Developer"))}
      />
      <SettingsStack.Screen
        name="PullRequests"
        component={PullRequestsScreen}
        options={pageOptions(gt("Pull Requests"))}
      />
      <SettingsStack.Screen
        name="Usage"
        component={UsageScreen}
        options={pageOptions(gt("Usage"))}
      />
    </SettingsStack.Navigator>
  );
}

function SearchTab() {
  const gt = useGT();
  return (
    <SearchStack.Navigator>
      <SearchStack.Screen
        name="Search"
        component={SearchScreen}
        options={rootPageOptions(gt("Search"), false)}
      />
    </SearchStack.Navigator>
  );
}

/** Chats · Tasks · Canvas (while Matter Design is on somewhere) · Settings, and Search. */
export function MatterTabs() {
  const gt = useGT();
  const design = useMatterDesignMachines();
  return (
    <Tab.Navigator>
      <Tab.Screen
        name="ChatsTab"
        component={ChatsTab}
        options={{
          title: gt("Chats"),
          icon: "bubble.left.and.bubble.right",
          selectedIcon: "bubble.left.and.bubble.right.fill",
        }}
      />
      <Tab.Screen
        name="TasksTab"
        component={TasksTab}
        options={{ title: gt("Tasks"), icon: "checklist" }}
      />
      {design.machines.length > 0 ? (
        <Tab.Screen
          name="CanvasTab"
          component={CanvasTab}
          options={{
            title: gt("Canvas"),
            icon: "square.on.square.dashed",
            selectedIcon: "square.on.square",
          }}
        />
      ) : null}
      <Tab.Screen
        name="SettingsTab"
        component={SettingsTab}
        options={{ title: gt("Settings"), icon: "gearshape", selectedIcon: "gearshape.fill" }}
      />
      <Tab.Screen
        name="SearchTab"
        component={SearchTab}
        options={{ title: gt("Search"), icon: "magnifyingglass", search: true }}
      />
    </Tab.Navigator>
  );
}
