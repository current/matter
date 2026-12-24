import { useGT } from "gt-react-native";

import { createV5StackNavigator } from "../../../../native/createV5StackNavigator";
import { SettingsEnvironmentFilterProvider } from "../../../settings/settings-environment-filter";
import { HiddenScreen } from "../archive/HiddenScreen";
import { MachinePermissionsScreen } from "../machines/MachinePermissionsScreen";
import { MachineScreen } from "../machines/MachineScreen";
import { MachinesScreen } from "../machines/MachinesScreen";
import { MaintenanceScreen } from "../machines/MaintenanceScreen";
import { UnusedWorktreesScreen } from "../machines/UnusedWorktreesScreen";
import { MatterConnectScreen } from "../machines/MatterConnectScreen";
import {
  pageOptions,
  rootPageOptions,
  searchFieldOptions,
  useLargeTitle,
} from "../navigation/matterScreenOptions";
import { UsageScreen } from "../usage/UsageScreen";
import { AddonsScreen } from "./AddonsScreen";
import { AdvancedScreen } from "./AdvancedScreen";
import { agentPages, type AgentPagesParamList } from "./agents/routes";
import { appearancePages, type AppearancePagesParamList } from "./appearance/routes";
import { scheduledPages, type ScheduledPagesParamList } from "./scheduled/routes";
import { SettingsScreen } from "./SettingsScreen";
import { systemPages, type SystemPagesParamList } from "./system/routes";
import { pageSlideLayout } from "../navigation/PageSlideLayout";

export type MatterSettingsStackParamList = {
  Settings: undefined;
  /** Optional features each machine turns on, and Automations. */
  Addons: undefined;
  Advanced: undefined;
  /** Chats put out of sight; also a page of the Archived section. */
  Hidden: undefined;
  Machines: undefined;
  Machine: { readonly environmentId: string };
  MachinePermissions: { readonly environmentId: string };
  /** Server updates, storage and restart behavior across machines. */
  Maintenance: undefined;
  /** One machine's unused worktrees, to pick and delete. */
  UnusedWorktrees: { readonly environmentId: string };
  /** The Matter Connect account: who's signed in, its registered servers. */
  MatterConnect: undefined;
  Usage: undefined;
} & AppearancePagesParamList &
  SystemPagesParamList &
  AgentPagesParamList &
  ScheduledPagesParamList;

const SettingsStack = createV5StackNavigator<MatterSettingsStackParamList>();
export type MatterSettingsStack = typeof SettingsStack;

/**
 * The Settings tab's stack. Its pages share one machine and project scope (the bar's Applies To
 * menu on pages that write machine settings), kept while the tab is mounted.
 */
export function MatterSettingsTab() {
  const gt = useGT();
  const large = useLargeTitle();
  return (
    <SettingsEnvironmentFilterProvider open>
      <SettingsStack.Navigator screenLayout={pageSlideLayout}>
        <SettingsStack.Screen
          name="Settings"
          component={SettingsScreen}
          options={{
            ...rootPageOptions(gt`Settings`, large),
            headerSearchBarOptions: searchFieldOptions(gt`Search`, large),
          }}
        />
        <SettingsStack.Screen
          name="Addons"
          component={AddonsScreen}
          options={pageOptions(gt`Bots and Add-ons`)}
        />
        <SettingsStack.Screen
          name="Advanced"
          component={AdvancedScreen}
          options={pageOptions(gt`Advanced`)}
        />
        <SettingsStack.Screen
          name="Hidden"
          component={HiddenScreen}
          options={pageOptions(gt({ context: "page title, hidden chats" })`Archived`)}
        />
        <SettingsStack.Screen
          name="Machines"
          component={MachinesScreen}
          options={pageOptions(gt`Machines`)}
        />
        <SettingsStack.Screen name="Machine" component={MachineScreen} options={pageOptions("")} />
        <SettingsStack.Screen
          name="MachinePermissions"
          component={MachinePermissionsScreen}
          options={pageOptions(gt`Permissions`)}
        />
        <SettingsStack.Screen
          name="Maintenance"
          component={MaintenanceScreen}
          options={pageOptions(gt`Maintenance`)}
        />
        <SettingsStack.Screen
          name="UnusedWorktrees"
          component={UnusedWorktreesScreen}
          options={pageOptions(gt`Unused Worktrees`)}
        />
        <SettingsStack.Screen
          name="MatterConnect"
          component={MatterConnectScreen}
          options={pageOptions("Matter Connect")}
        />
        <SettingsStack.Screen
          name="Usage"
          component={UsageScreen}
          options={pageOptions(gt`Usage`)}
        />
        {appearancePages(SettingsStack, gt)}
        {systemPages(SettingsStack, gt)}
        {agentPages(SettingsStack, gt)}
        {scheduledPages(SettingsStack, gt)}
      </SettingsStack.Navigator>
    </SettingsEnvironmentFilterProvider>
  );
}
