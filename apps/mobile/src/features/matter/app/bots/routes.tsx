import type { ParamListBase } from "@react-navigation/native";
import type { NativeStackNavigationOptions } from "@react-navigation/native-stack";
import { useGT } from "gt-react-native";
import { DynamicColorIOS } from "react-native";

import { createV5StackNavigator } from "../../../../native/createV5StackNavigator";
import { pageSlideLayout } from "../navigation/PageSlideLayout";
import {
  pageOptions,
  rootPageOptions,
  sheetOptions,
  useLargeTitle,
} from "../navigation/matterScreenOptions";
import { BotEmailSheet } from "./BotEmailSheet";
import { BotMemorySheet } from "./BotMemorySheet";
import { BotRoutinesSheet } from "./BotRoutinesSheet";
import { BotSettingsSheet } from "./BotSettingsSheet";
import { BotsScreen } from "./BotsScreen";
import { NewBotSheet } from "./NewBotSheet";
import { BotRoomScreen } from "./rooms/BotRoomScreen";
import { NewRoomSheet } from "./rooms/NewRoomSheet";
import { RoomSettingsSheet } from "./rooms/RoomSettingsSheet";

export type BotParams = { readonly environmentId: string; readonly botId: string };

export type MatterBotsStackParamList = { Bots: undefined };

/** The sheets a bot opens, on the root stack so the roster and a bot's chat both reach them. */
export type BotSheetsParamList = {
  NewBot: undefined;
  BotMemory: BotParams;
  BotRoutines: BotParams;
  BotSettings: BotParams;
  BotEmail: BotParams;
  NewBotRoom: { readonly environmentId?: string } | undefined;
  BotRoom: RoomParams;
  BotRoomSettings: RoomParams;
};

export type RoomParams = { readonly environmentId: string; readonly roomId: string };

/** A room's page sits on the chat's ground (`chat/chatColors.ts`). */
const ROOM_GROUND = DynamicColorIOS({ light: "#F4F4F4", dark: "#000000" });

const BotsStack = createV5StackNavigator<MatterBotsStackParamList>();

/** The Bots section's stack: the roster. A bot's chat opens where chats open. */
export function MatterBotsTab() {
  const gt = useGT();
  const large = useLargeTitle();
  return (
    <BotsStack.Navigator screenLayout={pageSlideLayout}>
      <BotsStack.Screen
        name="Bots"
        component={BotsScreen}
        options={rootPageOptions(gt`Bots`, large)}
      />
    </BotsStack.Navigator>
  );
}

type StackWithBots<ParamList extends ParamListBase> = ReturnType<
  typeof createV5StackNavigator<ParamList>
>;

/** The roster as a page of another stack: the tab bar's Chats. */
export function botsPage<ParamList extends ParamListBase & { Bots: undefined }>(
  Stack: StackWithBots<ParamList>,
  gt: ReturnType<typeof useGT>,
  large: boolean,
) {
  return (
    <Stack.Screen
      key="Bots"
      name="Bots"
      component={BotsScreen}
      options={{ ...pageOptions(gt`Bots`), headerLargeTitle: large }}
    />
  );
}

/** New Bot, Memory, Routines and Settings as form sheets of the root stack, and the rooms. */
export function botSheets<ParamList extends ParamListBase & BotSheetsParamList>(
  Stack: StackWithBots<ParamList>,
  gt: ReturnType<typeof useGT>,
) {
  // Each holds fields or a long list, which the medium detent would cut off.
  const full = (title: string) =>
    ({ ...sheetOptions(title), sheetAllowedDetents: [1] }) as NativeStackNavigationOptions;
  return [
    <Stack.Screen key="NewBot" name="NewBot" component={NewBotSheet} options={full(gt`New Bot`)} />,
    <Stack.Screen
      key="BotMemory"
      name="BotMemory"
      component={BotMemorySheet}
      options={full(gt({ context: "title of a bot's memory files" })`Memory`)}
    />,
    <Stack.Screen
      key="BotRoutines"
      name="BotRoutines"
      component={BotRoutinesSheet}
      options={sheetOptions(gt`Routines`)}
    />,
    <Stack.Screen
      key="BotSettings"
      name="BotSettings"
      component={BotSettingsSheet}
      options={full(gt`Bot Settings`)}
    />,
    <Stack.Screen
      key="BotEmail"
      name="BotEmail"
      component={BotEmailSheet}
      options={full(gt`Email`)}
    />,
    <Stack.Screen
      key="BotRoom"
      name="BotRoom"
      component={BotRoomScreen}
      options={{ ...pageOptions("", false), contentStyle: { backgroundColor: ROOM_GROUND } }}
    />,
    <Stack.Screen
      key="NewBotRoom"
      name="NewBotRoom"
      component={NewRoomSheet}
      options={full(gt`New Room`)}
    />,
    <Stack.Screen
      key="BotRoomSettings"
      name="BotRoomSettings"
      component={RoomSettingsSheet}
      options={full(gt`Room Settings`)}
    />,
  ];
}
