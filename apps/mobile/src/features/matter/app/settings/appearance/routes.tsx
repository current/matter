import type { useGT } from "gt-react-native";

import { pageOptions } from "../../navigation/matterScreenOptions";
import type { MatterSettingsStack } from "../MatterSettingsTab";
import { AppearanceScreen } from "./AppearanceScreen";
import { ChatBehaviorScreen } from "./ChatBehaviorScreen";
import { GeneralScreen } from "./GeneralScreen";
import { AppearanceAdvancedScreen } from "./AppearanceAdvancedScreen";
import { AppIconScreen } from "./AppIconScreen";
import { InterfaceFontScreen } from "./InterfaceFontScreen";
import { SidebarScreen } from "./SidebarScreen";
import { ThemeScreen } from "./ThemeScreen";
import { LanguageScreen } from "./LanguageScreen";

export type AppearancePagesParamList = {
  Appearance: undefined;
  Language: undefined;
  Theme: undefined;
  InterfaceFont: undefined;
  AppIcon: undefined;
  Sidebar: undefined;
  AppearanceAdvanced: undefined;
  ChatBehavior: undefined;
  General: undefined;
};

export function appearancePages(Stack: MatterSettingsStack, gt: ReturnType<typeof useGT>) {
  return [
    <Stack.Screen
      key="Appearance"
      name="Appearance"
      component={AppearanceScreen}
      options={pageOptions(gt`Appearance`)}
    />,
    <Stack.Screen
      key="Language"
      name="Language"
      component={LanguageScreen}
      options={pageOptions(gt`Language`)}
    />,
    <Stack.Screen
      key="Theme"
      name="Theme"
      component={ThemeScreen}
      options={pageOptions(gt`Theme`)}
    />,
    <Stack.Screen
      key="InterfaceFont"
      name="InterfaceFont"
      component={InterfaceFontScreen}
      options={pageOptions(gt`Interface Font`)}
    />,
    <Stack.Screen
      key="AppIcon"
      name="AppIcon"
      component={AppIconScreen}
      options={pageOptions(gt`App Icon`)}
    />,
    <Stack.Screen
      key="Sidebar"
      name="Sidebar"
      component={SidebarScreen}
      options={pageOptions(gt`Sidebar`)}
    />,
    <Stack.Screen
      key="AppearanceAdvanced"
      name="AppearanceAdvanced"
      component={AppearanceAdvancedScreen}
      options={pageOptions(gt`Advanced`)}
    />,
    <Stack.Screen
      key="ChatBehavior"
      name="ChatBehavior"
      component={ChatBehaviorScreen}
      options={pageOptions(gt`Chat`)}
    />,
    <Stack.Screen
      key="General"
      name="General"
      component={GeneralScreen}
      options={pageOptions(gt`General`)}
    />,
  ];
}
