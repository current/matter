import type { ParamListBase } from "@react-navigation/native";
import type { NativeStackNavigationOptions } from "@react-navigation/native-stack";
import { useGT } from "gt-react-native";

import { createV5StackNavigator } from "../../../../native/createV5StackNavigator";
import { pageSlideLayout } from "../navigation/PageSlideLayout";
import {
  pageOptions,
  rootPageOptions,
  searchFieldOptions,
  sheetOptions,
  useLargeTitle,
} from "../navigation/matterScreenOptions";
import { AsideScreen } from "./AsideScreen";
import { NewAsideChatSheet } from "./NewAsideChatSheet";

export type MatterAsideStackParamList = { Aside: undefined };

/** New Aside Chat, a sheet of the root stack so the list and the shell both reach it. */
export type AsideSheetsParamList = { NewAsideChat: undefined };

const AsideStack = createV5StackNavigator<MatterAsideStackParamList>();

/** The Aside section's stack: the chat list. A chat opens where chats open. */
export function MatterAsideTab() {
  const gt = useGT();
  const large = useLargeTitle();
  return (
    <AsideStack.Navigator screenLayout={pageSlideLayout}>
      <AsideStack.Screen
        name="Aside"
        component={AsideScreen}
        options={{
          ...rootPageOptions(gt`Aside`, large),
          headerSearchBarOptions: searchFieldOptions(gt`Search Chats`, large),
        }}
      />
    </AsideStack.Navigator>
  );
}

type StackWithAside<ParamList extends ParamListBase> = ReturnType<
  typeof createV5StackNavigator<ParamList>
>;

/** The list as a page of another stack: the tab bar's Chats. */
export function asidePage<ParamList extends ParamListBase & { Aside: undefined }>(
  Stack: StackWithAside<ParamList>,
  gt: ReturnType<typeof useGT>,
  large: boolean,
) {
  return (
    <Stack.Screen
      key="Aside"
      name="Aside"
      component={AsideScreen}
      options={{
        ...pageOptions(gt`Aside`),
        headerLargeTitle: large,
        headerSearchBarOptions: searchFieldOptions(gt`Search Chats`, large),
      }}
    />
  );
}

export function asideSheets<ParamList extends ParamListBase & AsideSheetsParamList>(
  Stack: StackWithAside<ParamList>,
  gt: ReturnType<typeof useGT>,
) {
  return [
    <Stack.Screen
      key="NewAsideChat"
      name="NewAsideChat"
      component={NewAsideChatSheet}
      // The prompt and its options would be cut off at the medium detent.
      options={
        {
          ...sheetOptions(gt`New Aside Chat`),
          sheetAllowedDetents: [1],
        } as NativeStackNavigationOptions
      }
    />,
  ];
}
