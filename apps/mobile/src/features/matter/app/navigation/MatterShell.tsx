import { useGT } from "gt-react-native";

import { createV5StackNavigator } from "../../../../native/createV5StackNavigator";
import { useMatterDesignMachines } from "../api/matterDesign";
import { CanvasScreen } from "../canvas/CanvasScreen";
import { MatterDrawer } from "../drawer/MatterDrawer";
import { HomeScreen } from "../home/HomeScreen";
import { MatterSettingsTab } from "../settings/MatterSettingsTab";
import { TasksScreen } from "../tasks/TasksScreen";
import { createMatterShellNavigator } from "./createMatterShellNavigator";
import type {
  CanvasStackParamList,
  MatterShellParamList,
  TasksStackParamList,
} from "./matterRoutes";
import { rootPageOptions } from "./matterScreenOptions";

const Shell = createMatterShellNavigator<MatterShellParamList>();
const TasksStack = createV5StackNavigator<TasksStackParamList>();
const CanvasStack = createV5StackNavigator<CanvasStackParamList>();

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

/**
 * Home (the chat home, over the drawer) · Tasks · Canvas (while Matter Design is on somewhere) ·
 * Settings. The drawer reaches every section, plus Search, Pull Requests and Usage; Dockside's
 * nav joins them on every section but Home.
 */
export function MatterShell() {
  const gt = useGT();
  const design = useMatterDesignMachines();
  return (
    <Shell.Navigator sidebar={<MatterDrawer />}>
      <Shell.Screen
        name="HomeTab"
        component={HomeScreen}
        options={{
          title: gt("Home"),
          icon: "house",
          selectedIcon: "house.fill",
          home: true,
        }}
      />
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
      <Shell.Screen
        name="SettingsTab"
        component={MatterSettingsTab}
        options={{ title: gt("Settings"), icon: "person.fill" }}
      />
    </Shell.Navigator>
  );
}
