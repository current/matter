import { Platform, Switch } from "react-native";

import { DEFAULT_MOBILE_THEME_ID } from "../../lib/mobileTheme";
import { NativeSwitch } from "./NativeSwitch";
import type { ThemedSwitchProps } from "./NativeSwitch.types";
import { useControlTheme } from "./useControlTheme";

export type { ThemedSwitchProps } from "./NativeSwitch.types";

export function ThemedSwitch(props: ThemedSwitchProps) {
  const { themeId } = useControlTheme();
  if (Platform.OS === "android") {
    return <NativeSwitch {...props} />;
  }

  // The default accent is ink, near-white in dark like the thumb: its switches stay the system's green.
  return (
    <Switch
      {...props}
      ios_backgroundColorClassName="accent-switch-inactive-track"
      trackColorOffClassName="accent-switch-inactive-track"
      trackColorOnClassName={
        themeId === DEFAULT_MOBILE_THEME_ID ? undefined : "accent-switch-active-track"
      }
    />
  );
}
