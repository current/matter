import {
  addonCopy,
  addonGroups,
  addonStatusLabel,
  offeredAddonEntries,
} from "@t3tools/client-runtime/matter/addon-catalog";
import { plainErrorText } from "@t3tools/client-runtime/matter/plain-error";
import { AuthSettingsWriteScope } from "@t3tools/contracts/auth";
import type { AddonEntry, AddonListResponse } from "@t3tools/contracts/matterAddons";
import { useIsFocused } from "@react-navigation/native";
import { useGT, useMessages } from "gt-react-native";
import { useEffect, useState, useSyncExternalStore } from "react";

import * as Dialog from "../../../../components/ui/Dialog";
import { useAppActive } from "../../../../lib/appState";
import { useEnvironmentsWithScope } from "../../../../state/session";
import {
  useSettingsEnvironmentFilter,
  type SettingsTarget,
} from "../../../settings/settings-environment-filter";
import { matterBotsRequest } from "../api/matterBots";
import { reloadAddonMachines } from "../api/matterHttp";
import { MRow, MSection, MSwitchRow, type MRowIcon } from "../ui/MList";
import { MGroupedScreen } from "../ui/MScreen";
import { createAddonBoard } from "./addonBoard";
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

/** How often the page asks for the add-ons again while it is in front: a status changes by itself. */
const READ_EVERY_MS = 5_000;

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
  const [board] = useState(() =>
    createAddonBoard({
      load: () =>
        matterBotsRequest<AddonListResponse>(environmentId, {
          method: "GET",
          path: "/api/mattr/addons",
        }),
      save: (id, enabled) =>
        matterBotsRequest<AddonListResponse>(environmentId, {
          method: "POST",
          path: "/api/mattr/addons/enabled",
          body: { id, enabled, source: "user" },
        }),
    }),
  );
  const { addons, error, moving } = useSyncExternalStore(board.subscribe, board.view);
  const focused = useIsFocused();
  const active = useAppActive();
  const inFront = focused && active;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- follows the add-ons' status on their machine while the page is in front
  useEffect(() => {
    if (!inFront) return;
    void board.read();
    const timer = setInterval(() => void board.read(), READ_EVERY_MS);
    return () => clearInterval(timer);
  }, [board, inFront]);
  if (addons === null) {
    return (
      <MSection header={label} footer={error ? plainErrorText(error, m) : undefined}>
        {error ? (
          <MRow action title={gt`Try Again`} accessory="none" onPress={() => void board.read()} />
        ) : (
          <MRow title={gt`Checking the server…`} accessory="spinner" />
        )}
      </MSection>
    );
  }
  const toggle = (entry: AddonEntry, enabled: boolean) =>
    board
      .set(entry.manifest.id, enabled)
      .then(reloadAddonMachines, (failure: unknown) =>
        Dialog.alert(gt`Could not save settings`, `${label}: ${plainErrorText(failure, m)}`),
      );
  return addonGroups(offeredAddonEntries({ entries: addons, source: "server" }, false)).map(
    (group) => (
      <MSection
        key={group.id}
        header={props.several ? `${m(group.title)} · ${label}` : m(group.title)}
        iconInset
      >
        {group.entries.map((entry) => {
          const { manifest, state } = entry;
          const copy = addonCopy(manifest);
          const wanted = moving.get(manifest.id);
          const status =
            state.enabled && wanted === undefined
              ? m(addonStatusLabel(manifest, state.status.kind))
              : null;
          return (
            <MSwitchRow
              key={manifest.id}
              icon={ADDON_ICONS[manifest.id] ?? { glyph: "addons" }}
              title={m(copy.title)}
              subtitle={[status, m(copy.description)].filter(Boolean).join(" · ")}
              value={wanted ?? state.enabled}
              disabled={!props.canWrite}
              onValueChange={(enabled) => void toggle(entry, enabled)}
            />
          );
        })}
      </MSection>
    ),
  );
}
