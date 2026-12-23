import { useGT } from "gt-react";

import { ScopedSwitch } from "./ScopedSwitch";
import { SettingsRow } from "./settingsLayout";
import { useSearchableSetting } from "./settingsSearch";
import { useScopedSettings, useUpdateScopedSettings } from "./useScopedSettings";

/** Matter: Orchestrate shows in composers, and to agents, only where this is on. */
export function MatterOrchestrateLabRow() {
  const gt = useGT();
  const searchableSetting = useSearchableSetting();
  const settings = useScopedSettings();
  const updateSettings = useUpdateScopedSettings();
  return (
    <SettingsRow
      serverScoped
      {...searchableSetting("matter-orchestrate")}
      settingKeys={["matterOrchestrateEnabled"]}
      description={gt`Adds Orchestrate to the composer's mode menu. The agent then plans, hands the work to subagents, and comes back to you with decisions. Threads that already orchestrate keep going when this is off.`}
      control={
        <ScopedSwitch
          settingKeys={["matterOrchestrateEnabled"]}
          checked={settings.matterOrchestrateEnabled === true}
          onCheckedChange={(checked) =>
            updateSettings({ matterOrchestrateEnabled: Boolean(checked) })
          }
          aria-label={gt`Orchestrate`}
        />
      }
    />
  );
}
