import type { ParamListBase } from "@react-navigation/native";
import type { NativeStackNavigationOptions } from "@react-navigation/native-stack";
import type { useGT } from "gt-react-native";

import type { createV5StackNavigator } from "../../../../native/createV5StackNavigator";
import type { BotParams } from "../bots/routes";
import { sheetOptions } from "../navigation/matterScreenOptions";
import { BotCallsSheet } from "./BotCallsSheet";
import { PhoneCallSheet } from "./PhoneCallSheet";

/** A call's sheet and a bot's Calls, on the root stack so a chat and the roster both reach them. */
export type PhoneSheetsParamList = {
  PhoneCall: {
    readonly environmentId: string;
    readonly callId: string;
    /** Opens with the line to the assistant focused, to answer its question. */
    readonly reply?: boolean;
  };
  BotCalls: BotParams;
};

export function phoneSheets<ParamList extends ParamListBase & PhoneSheetsParamList>(
  Stack: ReturnType<typeof createV5StackNavigator<ParamList>>,
  gt: ReturnType<typeof useGT>,
) {
  // A transcript and its controls need the height; the medium detent would cut them off.
  const full = (title: string) =>
    ({ ...sheetOptions(title), sheetAllowedDetents: [1] }) as NativeStackNavigationOptions;
  return [
    <Stack.Screen
      key="PhoneCall"
      name="PhoneCall"
      component={PhoneCallSheet}
      options={{
        ...full(gt({ context: "title of a phone call's page" })`Call`),
        // A live transcript always sits under this bar, which holds two lines on the line: the
        // hard edge keeps them readable where the soft one lets the transcript show through.
        scrollEdgeEffects: { top: "hard", bottom: "hidden", left: "hidden", right: "hidden" },
      }}
    />,
    <Stack.Screen
      key="BotCalls"
      name="BotCalls"
      component={BotCallsSheet}
      options={full(gt({ context: "title of a bot's phone calls" })`Calls`)}
    />,
  ];
}
