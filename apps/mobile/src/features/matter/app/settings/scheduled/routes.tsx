import type { useGT } from "gt-react-native";

import { pageOptions } from "../../navigation/matterScreenOptions";
import type { MatterSettingsStack } from "../MatterSettingsTab";
import {
  ScheduledTaskBranchScreen,
  ScheduledTaskModelScreen,
  ScheduledTaskProjectScreen,
  ScheduledTaskThreadScreen,
} from "./ScheduledTaskPickers";
import { ScheduledTaskScreen } from "./ScheduledTaskScreen";
import { ScheduledTasksScreen } from "./ScheduledTasksScreen";

export type ScheduledPagesParamList = {
  ScheduledTasks: undefined;
  ScheduledTask: { readonly environmentId?: string; readonly taskId?: string } | undefined;
  /** The pickers below edit the open task's draft. */
  ScheduledTaskProject: undefined;
  ScheduledTaskModel: undefined;
  ScheduledTaskBranch: undefined;
  ScheduledTaskThread: undefined;
};

export function scheduledPages(Stack: MatterSettingsStack, gt: ReturnType<typeof useGT>) {
  return [
    <Stack.Screen
      key="ScheduledTasks"
      name="ScheduledTasks"
      component={ScheduledTasksScreen}
      options={pageOptions(gt("Scheduled Tasks"))}
    />,
    <Stack.Screen
      key="ScheduledTask"
      name="ScheduledTask"
      component={ScheduledTaskScreen}
      options={pageOptions(gt("Scheduled Task"))}
    />,
    <Stack.Screen
      key="ScheduledTaskProject"
      name="ScheduledTaskProject"
      component={ScheduledTaskProjectScreen}
      options={pageOptions(gt("Project"))}
    />,
    <Stack.Screen
      key="ScheduledTaskModel"
      name="ScheduledTaskModel"
      component={ScheduledTaskModelScreen}
      options={pageOptions(gt("Model"))}
    />,
    <Stack.Screen
      key="ScheduledTaskBranch"
      name="ScheduledTaskBranch"
      component={ScheduledTaskBranchScreen}
      options={pageOptions(gt("Base Branch"))}
    />,
    <Stack.Screen
      key="ScheduledTaskThread"
      name="ScheduledTaskThread"
      component={ScheduledTaskThreadScreen}
      options={pageOptions(gt("Thread"))}
    />,
  ];
}
