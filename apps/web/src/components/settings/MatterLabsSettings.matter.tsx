import { useGT } from "gt-react";

import { Switch } from "../ui/switch";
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

/** Matter: lists the add-ons held back from everyone else on Settings → Bots & add-ons. */
export function MatterHeldBackAddonsLabRow() {
  const gt = useGT();
  const searchableSetting = useSearchableSetting();
  const settings = useScopedSettings();
  const updateSettings = useUpdateScopedSettings();
  return (
    <SettingsRow
      {...searchableSetting("matter-held-back-addons")}
      devicePreference
      description={gt`Lists add-ons that aren't ready for everyone, such as Grok Bot and Aside, in Bots and add-ons. Each stays off until you turn it on. Ones you already use are always listed.`}
      control={
        <Switch
          checked={settings.matterHeldBackAddonsShown}
          onCheckedChange={(checked) =>
            updateSettings({ matterHeldBackAddonsShown: Boolean(checked) })
          }
          aria-label={gt`More add-ons`}
        />
      }
    />
  );
}
