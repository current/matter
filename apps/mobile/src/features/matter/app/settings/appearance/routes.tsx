import type { useGT } from "gt-react-native";

import { pageOptions } from "../../navigation/matterScreenOptions";
import type { MatterSettingsStack } from "../MatterSettingsTab";
import { AppearanceScreen } from "./AppearanceScreen";
import { ChatBehaviorScreen } from "./ChatBehaviorScreen";
import { GeneralScreen } from "./GeneralScreen";
import { KeyboardScreen } from "./KeyboardScreen";
import { LanguageScreen } from "./LanguageScreen";

export type AppearancePagesParamList = {
  Appearance: undefined;
  Language: undefined;
  Keyboard: undefined;
  ChatBehavior: undefined;
  General: undefined;
};

export function appearancePages(Stack: MatterSettingsStack, gt: ReturnType<typeof useGT>) {
  return [
    <Stack.Screen
      key="Appearance"
      name="Appearance"
      component={AppearanceScreen}
      options={pageOptions(gt("Appearance"))}
    />,
    <Stack.Screen
      key="Language"
      name="Language"
      component={LanguageScreen}
      options={pageOptions(gt("Language"))}
    />,
    <Stack.Screen
      key="Keyboard"
      name="Keyboard"
      component={KeyboardScreen}
      options={pageOptions(gt("Keyboard"))}
    />,
    <Stack.Screen
      key="ChatBehavior"
      name="ChatBehavior"
      component={ChatBehaviorScreen}
      options={pageOptions(gt("Chat"))}
    />,
    <Stack.Screen
      key="General"
      name="General"
      component={GeneralScreen}
      options={pageOptions(gt("General"))}
    />,
  ];
}
