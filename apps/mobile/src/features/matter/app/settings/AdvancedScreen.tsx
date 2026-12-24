import { MGroupedScreen } from "../ui/MScreen";
import { SettingsDestinations } from "./SettingsDestinations";

/** The pages most people never need, one row each, as on the Mac. */
export function AdvancedScreen() {
  return (
    <MGroupedScreen>
      <SettingsDestinations pages={["Projects", "Worktrees", "SourceControl"]} />
      <SettingsDestinations pages={["Maintenance", "Labs"]} />
    </MGroupedScreen>
  );
}
