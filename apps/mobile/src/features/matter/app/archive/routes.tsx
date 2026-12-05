import type { ParamListBase } from "@react-navigation/native";
import { useGT } from "gt-react-native";

import { createV5StackNavigator } from "../../../../native/createV5StackNavigator";
import { pageOptions, rootPageOptions, useLargeTitle } from "../navigation/matterScreenOptions";
import { ArchivedScreen } from "./ArchivedScreen";
import { HiddenScreen } from "./HiddenScreen";
import { pageSlideLayout } from "../navigation/PageSlideLayout";

export type ArchivePagesParamList = {
  Archived: undefined;
  Hidden: undefined;
};

type StackWithArchive<ParamList extends ParamListBase & ArchivePagesParamList> = ReturnType<
  typeof createV5StackNavigator<ParamList>
>;

// Upstream's words: the rebrand reads "Settled" as Archived and "Archived" as Hidden.
function hiddenPage<ParamList extends ParamListBase & ArchivePagesParamList>(
  Stack: StackWithArchive<ParamList>,
  gt: ReturnType<typeof useGT>,
  large: boolean,
) {
  return (
    <Stack.Screen
      key="Hidden"
      name="Hidden"
      component={HiddenScreen}
      // A list page keeps its large title, as Mail's mailboxes do.
      options={{
        ...pageOptions(gt({ context: "page title, hidden chats" })`Archived`),
        headerLargeTitle: large,
      }}
    />
  );
}

/** Archived and Hidden pushed in another section's stack (Chats, under the Tab Bar). */
export function archivePages<ParamList extends ParamListBase & ArchivePagesParamList>(
  Stack: StackWithArchive<ParamList>,
  gt: ReturnType<typeof useGT>,
  large: boolean,
) {
  return [
    <Stack.Screen
      key="Archived"
      name="Archived"
      component={ArchivedScreen}
      options={{
        ...pageOptions(gt({ context: "page title, settled chats" })`Settled`),
        headerLargeTitle: large,
      }}
    />,
    hiddenPage(Stack, gt, large),
  ];
}

const ArchivedStack = createV5StackNavigator<ArchivePagesParamList>();

/** The Archived section's stack (the drawer's and the iPad sidebar's row), Hidden pushed on it. */
export function MatterArchivedTab() {
  const gt = useGT();
  const large = useLargeTitle();
  return (
    <ArchivedStack.Navigator screenLayout={pageSlideLayout}>
      <ArchivedStack.Screen
        name="Archived"
        component={ArchivedScreen}
        options={rootPageOptions(gt({ context: "page title, settled chats" })`Settled`, large)}
      />
      {hiddenPage(ArchivedStack, gt, large)}
    </ArchivedStack.Navigator>
  );
}
