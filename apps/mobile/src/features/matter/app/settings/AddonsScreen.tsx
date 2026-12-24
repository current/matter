import {
  addonCopy,
  addonGroups,
  addonStatusLabel,
  offeredAddonEntries,
} from "@t3tools/client-runtime/matter/addon-catalog";
import { plainErrorText } from "@t3tools/client-runtime/matter/plain-error";
import {
  AuthSettingsWriteScope,
  type AddonEntry,
  type AddonListResponse,
} from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react-native";
import { useState } from "react";

import * as Dialog from "../../../../components/ui/Dialog";
import { useEnvironmentsWithScope } from "../../../../state/session";
import {
  useSettingsEnvironmentFilter,
  type SettingsTarget,
} from "../../../settings/settings-environment-filter";
import { matterBotsRequest } from "../api/matterBots";
import { reloadAddonMachines } from "../api/matterHttp";
import { useBotRequest } from "../bots/useBotRequest";
import { MRow, MSection, MSwitchRow, type MRowIcon } from "../ui/MList";
import { MGroupedScreen } from "../ui/MScreen";
import { NoSettingsTargets } from "./agents/ServerSettingsChrome";
import { useSettingsScopeMenu } from "./kit/useSettingsScopeMenu";
import { SettingsDestinations } from "./SettingsDestinations";

const ADDON_ICONS: Readonly<Record<string, MRowIcon>> = {
  "matter-bots": { glyph: "bots" },
  "matter-email": { glyph: "email" },
  "matter-slack": { glyph: "messages" },
  "matter-telegram": { name: "paperplane" },
  "matter-discord": { glyph: "chat" },
  "grok-bot": { glyph: "bots" },
  "devin-bot": { glyph: "bots" },
  "voice-assistant": { glyph: "microphone" },
  "claude-cloud": { glyph: "cloud" },
  aside: { glyph: "web" },
  "matter-design": { glyph: "design" },
  "matter-phone": { glyph: "call" },
};

/** Optional features each machine turns on or off. An add-on's own settings stay on the computer. */
export function AddonsScreen() {
  useSettingsScopeMenu({ projects: false });
  const { selectedTargets } = useSettingsEnvironmentFilter();
  const writable = useEnvironmentsWithScope(selectedTargets, AuthSettingsWriteScope);
  return (
    <MGroupedScreen>
      <SettingsDestinations pages={["ScheduledTasks"]} />
      {selectedTargets.length === 0 ? <NoSettingsTargets projectSelected={false} /> : null}
      {selectedTargets.map((environment) => (
        <MachineAddons
          key={environment.environmentId}
          environment={environment}
          several={selectedTargets.length > 1}
          canWrite={writable.has(environment.environmentId)}
        />
      ))}
    </MGroupedScreen>
  );
}

function MachineAddons(props: {
  readonly environment: SettingsTarget;
  readonly several: boolean;
  readonly canWrite: boolean;
}) {
  const gt = useGT();
  const m = useMessages();
  const { environmentId, label } = props.environment;
  const list = useBotRequest(
    () =>
      matterBotsRequest<AddonListResponse>(environmentId, {
        method: "GET",
        path: "/api/mattr/addons",
      }),
    true,
    environmentId,
  );
  const [answered, setAnswered] = useState<AddonListResponse | null>(null);
  const [pending, setPending] = useState<{ readonly id: string; readonly enabled: boolean } | null>(
    null,
  );
  const response = answered ?? list.value;
  if (response === null) {
    return (
      <MSection header={label} footer={list.error ? plainErrorText(list.error, m) : undefined}>
        {list.error ? (
          <MRow action title={gt`Try Again`} accessory="none" onPress={list.reload} />
        ) : (
          <MRow title={gt`Checking the server…`} accessory="spinner" />
        )}
      </MSection>
    );
  }
  const toggle = async (entry: AddonEntry, enabled: boolean) => {
    if (pending !== null) return;
    setPending({ id: entry.manifest.id, enabled });
    try {
      setAnswered(
        await matterBotsRequest<AddonListResponse>(environmentId, {
          method: "POST",
          path: "/api/mattr/addons/enabled",
          body: { id: entry.manifest.id, enabled, source: "user" },
        }),
      );
      reloadAddonMachines();
    } catch (error) {
      Dialog.alert(gt`Could not save settings`, plainErrorText(error, m));
    }
    setPending(null);
  };
  return addonGroups(
    offeredAddonEntries({ entries: response.addons, source: "server" }, false),
  ).map((group) => (
    <MSection
      key={group.id}
      header={props.several ? `${m(group.title)} · ${label}` : m(group.title)}
      iconInset
    >
      {group.entries.map((entry) => {
        const { manifest, state } = entry;
        const copy = addonCopy(manifest);
        const moving = pending?.id === manifest.id;
        const status =
          state.enabled && !moving ? m(addonStatusLabel(manifest, state.status.kind)) : null;
        return (
          <MSwitchRow
            key={manifest.id}
            icon={ADDON_ICONS[manifest.id] ?? { glyph: "addons" }}
            title={m(copy.title)}
            subtitle={[status, m(copy.description)].filter(Boolean).join(" · ")}
            value={moving ? pending.enabled : state.enabled}
            disabled={!props.canWrite}
            onValueChange={(enabled) => void toggle(entry, enabled)}
          />
        );
      })}
    </MSection>
  ));
}
