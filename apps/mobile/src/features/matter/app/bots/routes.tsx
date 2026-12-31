import type { NavigatorScreenParams, ParamListBase } from "@react-navigation/native";
import type { NativeStackNavigationOptions } from "@react-navigation/native-stack";
import type { ThreadId } from "@t3tools/contracts/baseSchemas";
import { useGT } from "gt-react-native";
import { DynamicColorIOS } from "react-native";

import { SettingsEnvironmentFilterProvider } from "../../../settings/settings-environment-filter";

import { createV5StackNavigator } from "../../../../native/createV5StackNavigator";
import type { ArtifactOwner } from "../api/artifactClient";
import { pageSlideLayout } from "../navigation/PageSlideLayout";
import {
  pageOptions,
  rootPageOptions,
  searchFieldOptions,
  sheetOptions,
  useLargeTitle,
} from "../navigation/matterScreenOptions";
import {
  SCHEDULED_TASK_SHEET_OPTIONS,
  ScheduledTaskSheet,
  type ScheduledTaskSheetParamList,
} from "../settings/scheduled/routes";
import { BotArtifactsRoute, type ArtifactStackParams } from "./BotArtifactsSheet";
import { BotConversationFilesSheet } from "./BotConversationFilesSheet";
import { BotComputerSheet } from "./BotComputerSheet";
import { BotConnectionsSheet } from "./BotConnectionsSheet";
import { BotEmailSheet } from "./BotEmailSheet";
import { EmailDraftEditorSheet } from "../chat/cards/bot/EmailDraftEditorSheet";
import { BotCardItemSheet } from "../chat/cards/bot/PickCards";
import { BotMemorySheet } from "./BotMemorySheet";
import { BotMoveSheet } from "./BotMoveSheet";
import { BotPermissionsSheet } from "./BotPermissionsSheet";
import { BotRoutinesSheet } from "./BotRoutinesSheet";
import { BotSettingsSheet } from "./BotSettingsSheet";
import { BotTopicsSheet } from "./BotTopicsSheet";
import { BotsScreen } from "./BotsScreen";
import { BarBotsScreen } from "../barnav/BarBotsScreen";
import { useMatterNavigationMode } from "../navigation/matterNavigationStore";
import { NewBotSheet } from "./NewBotSheet";
import { ArchivedRoomsSheet } from "./rooms/ArchivedRoomsSheet";
import { BotRoomScreen } from "./rooms/BotRoomScreen";
import { NewRoomSheet } from "./rooms/NewRoomSheet";
import { RoomSettingsSheet } from "./rooms/RoomSettingsSheet";

export type BotParams = { readonly environmentId: string; readonly botId: string };

export type MatterBotsStackParamList = { Bots: undefined };

/** The sheets a bot opens, on the root stack so the roster and a bot's chat both reach them. */
export type BotSheetsParamList = {
  NewBot: undefined;
  BotTopics: BotParams & {
    readonly mainThreadId: string;
    readonly currentThreadId?: string;
    readonly placement?: "pushed" | "page";
  };
  BotMemory: BotParams;
  BotRoutines: BotParams;
  /** One routine in the task editor, as its own sheet over the Routines sheet. */
  BotRoutine: NavigatorScreenParams<ScheduledTaskSheetParamList>;
  BotSettings: BotParams;
  BotMove: BotParams;
  BotPermissions: BotParams;
  BotConnections: BotParams & {
    readonly server?: string;
  };
  BotConversationFiles: BotParams & { readonly threadId?: ThreadId };
  BotArtifacts:
    | ArtifactOwner
    | (ArtifactOwner & {
        readonly screen: "Artifact";
        readonly initial: false;
        readonly params: ArtifactStackParams["Artifact"];
      })
    | (ArtifactOwner & {
        readonly screen: "ArtifactLink";
        readonly initial: false;
        readonly params: ArtifactStackParams["ArtifactLink"];
      });
  BotEmail: BotParams;
  /** A bot's email draft card in the full editor. */
  BotEmailDraft: BotParams & { readonly cardId: string };
  /** A product, place or picture of a bot's card, in full. */
  BotCardItem: BotParams & {
    readonly cardId: string;
    readonly itemId: string;
    /** Whether the card it opened from could still be picked on this device. */
    readonly canPick?: boolean;
  };
  BotComputer: BotParams & { readonly threadId?: ThreadId; readonly placement?: "pushed" | "page" };
  NewBotRoom: { readonly environmentId?: string } | undefined;
  BotRoom: RoomParams;
  BotRoomSettings: RoomParams;
  ArchivedBotRooms: undefined;
};

export type RoomParams = { readonly environmentId: string; readonly roomId: string };

/** A room's page sits on the chat's ground (`chat/chatColors.ts`). */
const ROOM_GROUND = DynamicColorIOS({ light: "#F4F4F4", dark: "#000000" });

const BotsStack = createV5StackNavigator<MatterBotsStackParamList>();

/** The Bots section's stack: the roster. A bot's chat opens where chats open. */
export function MatterBotsTab() {
  const gt = useGT();
  const large = useLargeTitle();
  const { bot } = useMatterNavigationMode();
  return (
    <BotsStack.Navigator screenLayout={pageSlideLayout}>
      <BotsStack.Screen
        name="Bots"
        component={bot ? BarBotsScreen : BotsScreen}
        options={{
          ...rootPageOptions(gt`Bots`, large),
          ...(bot ? {} : { headerSearchBarOptions: searchFieldOptions(gt`Search Bots`, large) }),
        }}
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
      options={{
        ...pageOptions(gt`Bots`),
        headerLargeTitle: large,
        headerSearchBarOptions: searchFieldOptions(gt`Search Bots`, large),
      }}
    />
  );
}

/** The task editor outside Settings: its machine scope lives in this provider, here unfiltered. */
function BotRoutineSheet() {
  return (
    <SettingsEnvironmentFilterProvider open>
      <ScheduledTaskSheet />
    </SettingsEnvironmentFilterProvider>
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
      key="BotComputer"
      name="BotComputer"
      component={BotComputerSheet}
      options={{ ...full(gt`Computer`), headerShown: false }}
    />,
    <Stack.Screen
      key="BotTopics"
      name="BotTopics"
      component={BotTopicsSheet}
      options={full(gt`Conversations`)}
    />,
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
      key="BotRoutine"
      name="BotRoutine"
      component={BotRoutineSheet}
      options={SCHEDULED_TASK_SHEET_OPTIONS}
    />,
    <Stack.Screen
      key="BotSettings"
      name="BotSettings"
      component={BotSettingsSheet}
      options={full(gt`Bot Settings`)}
    />,
    <Stack.Screen
      key="BotMove"
      name="BotMove"
      component={BotMoveSheet}
      options={full(gt`Move Bot`)}
    />,
    <Stack.Screen
      key="BotPermissions"
      name="BotPermissions"
      component={BotPermissionsSheet}
      options={full(gt`Permissions`)}
    />,
    <Stack.Screen
      key="BotConnections"
      name="BotConnections"
      component={BotConnectionsSheet}
      options={{ ...full(gt`Connections`), headerShown: false }}
    />,
    <Stack.Screen
      key="BotConversationFiles"
      name="BotConversationFiles"
      component={BotConversationFilesSheet}
      options={full(gt`Files`)}
    />,
    <Stack.Screen
      key="BotArtifacts"
      name="BotArtifacts"
      component={BotArtifactsRoute}
      options={{ ...full(gt`Artifacts`), headerShown: false }}
    />,
    <Stack.Screen
      key="BotEmail"
      name="BotEmail"
      component={BotEmailSheet}
      options={full(gt`Email`)}
    />,
    <Stack.Screen
      key="BotEmailDraft"
      name="BotEmailDraft"
      component={EmailDraftEditorSheet}
      options={{ ...full(gt`New Message`), gestureEnabled: false }}
    />,
    <Stack.Screen
      key="BotCardItem"
      name="BotCardItem"
      component={BotCardItemSheet}
      options={sheetOptions("")}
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
    <Stack.Screen
      key="ArchivedBotRooms"
      name="ArchivedBotRooms"
      component={ArchivedRoomsSheet}
      options={sheetOptions(gt`Archived Rooms`)}
    />,
  ];
}
