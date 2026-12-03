import type { NativeStackNavigationOptions } from "@react-navigation/native-stack";
import type { NavigatorScreenParams } from "@react-navigation/native";
import { useGT } from "gt-react-native";

import { createV5StackNavigator } from "../../../../../native/createV5StackNavigator";
import { pageOptions } from "../../navigation/matterScreenOptions";
import { MatterColors } from "../../ui/tokens";
import type { MatterSettingsStack } from "../MatterSettingsTab";
import {
  ScheduledTaskBranchScreen,
  ScheduledTaskModelScreen,
  ScheduledTaskProjectScreen,
  ScheduledTaskThreadScreen,
} from "./ScheduledTaskPickers";
import { ScheduledTaskScreen } from "./ScheduledTaskScreen";
import { ScheduledTasksScreen } from "./ScheduledTasksScreen";

/** The task editor's own stack, so its pickers push inside the sheet. */
export type ScheduledTaskSheetParamList = {
  ScheduledTask: { readonly environmentId?: string; readonly taskId?: string } | undefined;
  /** The pickers below edit the open task's draft. */
  ScheduledTaskProject: undefined;
  ScheduledTaskModel: undefined;
  ScheduledTaskBranch: undefined;
  ScheduledTaskThread: undefined;
};

export type ScheduledPagesParamList = {
  ScheduledTasks: undefined;
  ScheduledTaskSheet: NavigatorScreenParams<ScheduledTaskSheetParamList>;
};

const TaskSheetStack = createV5StackNavigator<ScheduledTaskSheetParamList>();

const SHEET_OPTIONS = {
  presentation: "formSheet",
  headerShown: false,
  sheetAllowedDetents: [1],
  // Cancel is the way out, so a stray drag can't drop a half-written task.
  gestureEnabled: false,
  contentStyle: { backgroundColor: MatterColors.groupedBackground },
} as NativeStackNavigationOptions;

function ScheduledTaskSheet() {
  const gt = useGT();
  return (
    <TaskSheetStack.Navigator>
      <TaskSheetStack.Screen
        name="ScheduledTask"
        component={ScheduledTaskScreen}
        options={pageOptions(gt("Scheduled Task"))}
      />
      <TaskSheetStack.Screen
        name="ScheduledTaskProject"
        component={ScheduledTaskProjectScreen}
        options={pageOptions(gt("Project"))}
      />
      <TaskSheetStack.Screen
        name="ScheduledTaskModel"
        component={ScheduledTaskModelScreen}
        options={pageOptions(gt("Model"))}
      />
      <TaskSheetStack.Screen
        name="ScheduledTaskBranch"
        component={ScheduledTaskBranchScreen}
        options={pageOptions(gt("Base Branch"))}
      />
      <TaskSheetStack.Screen
        name="ScheduledTaskThread"
        component={ScheduledTaskThreadScreen}
        options={pageOptions(gt("Thread"))}
      />
    </TaskSheetStack.Navigator>
  );
}

export function scheduledPages(Stack: MatterSettingsStack, gt: ReturnType<typeof useGT>) {
  return [
    <Stack.Screen
      key="ScheduledTasks"
      name="ScheduledTasks"
      component={ScheduledTasksScreen}
      options={pageOptions(gt("Scheduled Tasks"))}
    />,
    <Stack.Screen
      key="ScheduledTaskSheet"
      name="ScheduledTaskSheet"
      component={ScheduledTaskSheet}
      options={SHEET_OPTIONS}
    />,
  ];
}
