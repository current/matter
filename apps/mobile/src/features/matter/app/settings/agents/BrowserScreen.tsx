import { useGT } from "gt-react-native";

import { MGroupedScreen } from "../../ui/MScreen";
import { useMatterServerSettings } from "../kit/useMatterServerSettings";
import { useSettingsScopeMenu } from "../kit/useSettingsScopeMenu";
import {
  MServerSwitchSection,
  NoSettingsTargets,
  ServerSettingsHeader,
} from "./ServerSettingsChrome";

/** The part of the Mac's Browser page a phone can change: whether agents may use the browser. */
export function BrowserScreen() {
  const gt = useGT();
  useSettingsScopeMenu({ projects: true });
  const settings = useMatterServerSettings(["enableAgentBrowserAccess"]);
  if (settings.targets.length === 0 || settings.reference === null) {
    return (
      <MGroupedScreen>
        <NoSettingsTargets projectSelected={settings.projectSelected} />
      </MGroupedScreen>
    );
  }
  return (
    <MGroupedScreen>
      <ServerSettingsHeader settings={settings} />
      <MServerSwitchSection
        settings={settings}
        settingKey="enableAgentBrowserAccess"
        title={gt`Agent Browser Access`}
        description={
          settings.projectSelected
            ? gt`Allow agents in this project to use the shared browser. Applies when the agent session next starts.`
            : gt`Allow agents to use the shared browser. Projects can override it.`
        }
      />
    </MGroupedScreen>
  );
}
