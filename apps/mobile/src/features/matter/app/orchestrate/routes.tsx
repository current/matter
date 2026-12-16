import type { ParamListBase } from "@react-navigation/native";
import type { useGT } from "gt-react-native";

import type { createV5StackNavigator } from "../../../../native/createV5StackNavigator";
import type { ChatParams } from "../navigation/matterRoutes";
import { sheetOptions } from "../navigation/matterScreenOptions";
import { OrchestrateAsksSheet } from "./OrchestrateAsksSheet";

/** An Orchestrate thread's asks, on the root stack over its chat. */
export type OrchestrateSheetsParamList = {
  OrchestrateAsks: ChatParams;
};

export function orchestrateSheets<ParamList extends ParamListBase & OrchestrateSheetsParamList>(
  Stack: ReturnType<typeof createV5StackNavigator<ParamList>>,
  gt: ReturnType<typeof useGT>,
) {
  return [
    <Stack.Screen
      key="OrchestrateAsks"
      name="OrchestrateAsks"
      component={OrchestrateAsksSheet}
      options={sheetOptions(
        gt({
          context: "title of the sheet listing what the user asked an Orchestrate lead",
        })`Your Asks`,
      )}
    />,
  ];
}
