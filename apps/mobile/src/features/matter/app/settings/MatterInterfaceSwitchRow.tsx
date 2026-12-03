import { useGT } from "gt-react-native";

import { SettingsSwitchRow } from "../../../settings/components/SettingsSwitchRow";
import {
  MATTER_INTERFACE_AVAILABLE,
  setMatterInterface,
  useMatterInterface,
} from "../matterInterfaceStore";

/** The classic Settings' way back to the new interface (iOS only, where the new app exists). */
export function MatterInterfaceSwitchRow() {
  const gt = useGT();
  const { value } = useMatterInterface();
  if (!MATTER_INTERFACE_AVAILABLE) return null;
  return (
    <SettingsSwitchRow
      icon="iphone"
      label={gt("New Interface")}
      subtitle={gt("The rebuilt, native iPhone and iPad app.")}
      value={value === "matter"}
      onValueChange={(on) => setMatterInterface(on ? "matter" : "classic")}
    />
  );
}
