/* oxlint-disable shadcn/no-unknown-classes -- the `mns-*` classes come from matter/native-settings.css, which loads outside Tailwind. */
import type { AddonCategory, AddonEntry } from "@t3tools/contracts";
import { Link } from "@tanstack/react-router";
import { T, msg, useGT, useMessages } from "gt-react";

import { ADDON_STATUS_LABELS, addonPresentation } from "../../../addons/addonRegistry";
import { ClaudeCloudAddonSettings } from "../../../addons/ClaudeCloudAddonSettings";
import { DevinBotAddonSettings } from "../../../addons/DevinBotAddonSettings";
import { GrokBotAddonSettings } from "../../../addons/GrokBotAddonSettings";
import { useAddonRegistry } from "../../../addons/useAddonRegistry";
import { SettingsGroup } from "../../settings/SettingsGroup";
import { SettingsPageContainer, SettingsRow } from "../../settings/settingsLayout";
import { Button } from "../../ui/button";
import { Switch } from "../../ui/switch";

const ADDONS_PAGE = "/settings/addons";

const CATEGORIES: ReadonlyArray<{
  readonly id: AddonCategory;
  readonly title: string;
  readonly description: string;
}> = [
  {
    id: "bots",
    title: msg("Bots"),
    description: msg("Teammates from other apps, answered from the sidebar."),
  },
  { id: "cloud", title: msg("Cloud"), description: msg("Heavy work that runs off this Mac.") },
  {
    id: "assistant",
    title: msg("Assistant"),
    description: msg("Hands-free help across your threads."),
  },
  { id: "design", title: msg("Design"), description: msg("A canvas beside your chats.") },
];

/**
 * Settings → Add-ons in the Native Mac look: one grouped list per category (Bots, Cloud, …), each
 * add-on a row with its icon, a switch, and its own settings opening under it once it is on.
 */
export function MatterNativeAddonsPanel() {
  const gt = useGT();
  const m = useMessages();
  const registry = useAddonRegistry();
  const groups = CATEGORIES.map((category) => ({
    ...category,
    entries: registry.entries.filter((entry) => entry.manifest.category === category.id),
  })).filter((group) => group.entries.length > 0);

  return (
    <SettingsPageContainer>
      {registry.source === "local" && registry.loading ? (
        <p className="mns-addons-note" role="status">
          <T>Checking the server…</T>
        </p>
      ) : null}
      {groups.map((group, index) => (
        <section
          key={group.id}
          // The first group carries the page's search target, as the single list did.
          {...(index === 0 ? { id: "addons" } : {})}
          className="mns-addons-section"
          data-mns-addons-category={group.id}
        >
          <div data-settings-scroll-target className="mns-addons-head">
            <h2>{m(group.title)}</h2>
            <p>{m(group.description)}</p>
          </div>
          <SettingsGroup>
            {group.entries.map((entry) => (
              <NativeAddonRow
                key={entry.manifest.id}
                entry={entry}
                pending={registry.pendingIds.includes(entry.manifest.id)}
                canWrite={registry.canWrite}
                onToggle={(enabled) => void registry.setEnabled(entry.manifest.id, enabled)}
                onReconnect={() => registry.reconnect(entry.manifest.id)}
              />
            ))}
          </SettingsGroup>
        </section>
      ))}
      {registry.error ? (
        <p className="px-3 text-sm text-destructive-foreground sm:px-4" role="alert">
          {gt("Could not reach the server's add-on settings: {error}", { error: registry.error })}
        </p>
      ) : null}
    </SettingsPageContainer>
  );
}

function NativeAddonRow({
  entry,
  pending,
  canWrite,
  onToggle,
  onReconnect,
}: {
  entry: AddonEntry;
  pending: boolean;
  canWrite: boolean;
  onToggle: (enabled: boolean) => void;
  onReconnect: () => Promise<void>;
}) {
  const gt = useGT();
  const m = useMessages();
  const { manifest, state } = entry;
  const presentation = addonPresentation(manifest);
  const title = m(presentation.title);
  const [configurePath, configureHash] = manifest.settingsRoute.split("#");
  const showConfigure =
    state.enabled && configurePath !== undefined && configurePath !== ADDONS_PAGE;
  const ownSettings = !state.enabled ? null : manifest.id === "grok-bot" ? (
    <GrokBotAddonSettings
      status={state.status}
      busy={pending}
      canWrite={canWrite}
      onReconnect={onReconnect}
    />
  ) : manifest.id === "devin-bot" ? (
    <DevinBotAddonSettings
      status={state.status}
      busy={pending}
      canWrite={canWrite}
      onReconnect={onReconnect}
    />
  ) : manifest.id === "claude-cloud" ? (
    <ClaudeCloudAddonSettings canWrite={canWrite} />
  ) : null;
  const statusDetail =
    state.enabled && manifest.id !== "grok-bot" && manifest.id !== "devin-bot"
      ? state.status.detail
      : undefined;
  return (
    <SettingsRow
      id={`addon-${manifest.id}`}
      data-mns-addon={manifest.id}
      data-mns-addon-on={state.enabled ? "" : undefined}
      title={
        <span className="mns-addon-title">
          <span className="mns-addon-icon" aria-hidden>
            <presentation.Icon />
          </span>
          {title}
          {manifest.experimental ? (
            <span className="mns-addon-tag">
              <T>Experimental</T>
            </span>
          ) : null}
        </span>
      }
      description={
        <>
          {m(presentation.description)}
          {statusDetail ? <span className="mns-addon-detail">{statusDetail}</span> : null}
        </>
      }
      control={
        <div className="flex items-center gap-2">
          {state.enabled ? (
            <span className="mns-addon-status" data-kind={state.status.kind}>
              {m(
                presentation.statusLabels?.[state.status.kind] ??
                  ADDON_STATUS_LABELS[state.status.kind],
              )}
            </span>
          ) : null}
          {showConfigure ? (
            <Button
              size="xs"
              variant="outline"
              render={
                <Link to={configurePath} {...(configureHash ? { hash: configureHash } : {})} />
              }
            >
              <T>Configure</T>
            </Button>
          ) : null}
          <Switch
            checked={state.enabled}
            disabled={pending || !canWrite}
            onCheckedChange={(checked) => onToggle(Boolean(checked))}
            aria-label={gt("Enable {name}", { name: title })}
          />
        </div>
      }
    >
      {ownSettings ? <div className="mns-addon-settings">{ownSettings}</div> : null}
    </SettingsRow>
  );
}
