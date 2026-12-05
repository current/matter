import type { NativeStackNavigationOptions } from "@react-navigation/native-stack";
import { useGT } from "gt-react-native";

import { createV5StackNavigator } from "../../../../native/createV5StackNavigator";
import { rootPageOptions, sheetOptions, useLargeTitle } from "../navigation/matterScreenOptions";
import { useAccessibilityTextSize } from "../ui/tokens";
import { TaskSheetScreen } from "./TaskSheetScreen";
import { TasksScreen } from "./TasksScreen";
import { pageSlideLayout } from "../navigation/PageSlideLayout";

export type TaskSheetParams =
  | { readonly kind: "new" }
  | { readonly kind: "edit"; readonly environmentId: string; readonly taskId: string };

export type MatterTasksStackParamList = {
  Tasks: undefined;
  /** A form sheet: a new task, or one task's details. */
  TaskSheet: TaskSheetParams;
};

const TasksStack = createV5StackNavigator<MatterTasksStackParamList>();

function taskSheetOptions(
  params: TaskSheetParams,
  gt: ReturnType<typeof useGT>,
  largeText: boolean,
): NativeStackNavigationOptions {
  const options = sheetOptions(
    params.kind === "new" ? gt`New Task` : gt({ context: "title of a task's form sheet" })`Details`,
  );
  // A new task's title field takes the keyboard at once, and at accessibility sizes the medium
  // detent holds about one row, so both open at full height.
  return params.kind === "new" || largeText
    ? ({ ...options, sheetAllowedDetents: [1] } as NativeStackNavigationOptions)
    : options;
}

/** The Tasks section's stack: the list, and its form sheet over it. */
export function MatterTasksTab() {
  const gt = useGT();
  const large = useLargeTitle();
  const largeText = useAccessibilityTextSize();
  return (
    <TasksStack.Navigator screenLayout={pageSlideLayout}>
      <TasksStack.Screen
        name="Tasks"
        component={TasksScreen}
        options={rootPageOptions(gt`Tasks`, large)}
      />
      <TasksStack.Screen
        name="TaskSheet"
        component={TaskSheetScreen}
        options={({ route }) => taskSheetOptions(route.params, gt, largeText)}
      />
    </TasksStack.Navigator>
  );
}
