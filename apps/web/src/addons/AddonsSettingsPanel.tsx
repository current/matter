import type { AddonCategory, AddonEntry } from "@t3tools/contracts";
import { Link } from "@tanstack/react-router";
import { T, msg, useGT, useMessages } from "gt-react";

import { useClientSettings } from "../hooks/useSettings";
import { Button } from "../components/ui/button";
import { Switch } from "../components/ui/switch";
import {
  SettingsPageContainer,
  SettingsRow,
  SettingsSection,
} from "../components/settings/settingsLayout";
import { SettingsDestinations } from "../components/settings/SettingsDestinations";
import { offeredAddonEntries } from "./addonStore";
import { ADDON_STATUS_LABELS, addonPresentation } from "./addonRegistry";
import { AsideAddonSettings } from "./AsideAddonSettings";
import { ClaudeCloudAddonSettings } from "./ClaudeCloudAddonSettings";
import { DevinBotAddonSettings } from "./DevinBotAddonSettings";
import { BotEmailAddonSettings } from "./BotEmailAddonSettings";
import { BotGmailAddonSettings } from "./BotGmailAddonSettings";
import { BotHostAddonSetting } from "./BotHostAddonSetting";
import { BotSlackAddonSettings } from "./BotSlackAddonSettings";
import { GrokBotAddonSettings } from "./GrokBotAddonSettings";
import { PhoneAddonSettings } from "./PhoneAddonSettings";
import { useAddonRegistry } from "./useAddonRegistry";

const GROUP_TITLES = { bots: msg("Bots"), cloud: msg("Cloud"), tools: msg("Tools") };

// Exhaustive, so a new category fails to compile instead of hiding its add-ons.
const GROUP_OF_CATEGORY: Record<AddonCategory, keyof typeof GROUP_TITLES> = {
  bots: "bots",
  cloud: "cloud",
  assistant: "tools",
  design: "tools",
};

const ADDONS_PAGE = "/settings/addons";

/**
 * Settings → Bots and add-ons: turn optional features on or off, grouped as Bots, Cloud and Tools.
 * Off means no UI and no background work; an add-on's own settings open under its row.
 */
export function AddonsSettingsPanel() {
  const gt = useGT();
  const m = useMessages();
  const registry = useAddonRegistry();
  const showHeldBack = useClientSettings((settings) => settings.matterHeldBackAddonsShown);
  const offered = offeredAddonEntries(registry, showHeldBack);
  const groups = Object.entries(GROUP_TITLES)
    .map(([id, title]) => ({
      id,
      title,
      entries: offered.filter((entry) => GROUP_OF_CATEGORY[entry.manifest.category] === id),
    }))
    .filter((group) => group.entries.length > 0);
  return (
    <SettingsPageContainer>
      <SettingsDestinations pages={["/settings/scheduled-tasks"]} />
      {groups.map((group, index) => (
        <SettingsSection
          key={group.id}
          // The first group keeps the page's search target.
          {...(index === 0 ? { id: "addons" } : {})}
          title={m(group.title)}
          headerAction={
            index === 0 && registry.source === "local" && registry.loading ? (
              <span className="text-xs text-muted-foreground" role="status">
                <T>Checking the server…</T>
              </span>
            ) : null
          }
        >
          {group.entries.map((entry) => (
            <AddonRow
              key={entry.manifest.id}
              entry={entry}
              pending={registry.pendingIds.includes(entry.manifest.id)}
              canWrite={registry.canWrite}
              onToggle={(enabled) => void registry.setEnabled(entry.manifest.id, enabled)}
              onReconnect={() => registry.reconnect(entry.manifest.id)}
              onStatusChange={() => void registry.reload()}
            />
          ))}
        </SettingsSection>
      ))}
      {registry.error ? (
        <div
          className="flex flex-wrap items-center gap-2 px-3 text-sm text-destructive-foreground sm:px-4"
          role="alert"
        >
          <span>{gt`Could not reach the server's add-on settings: ${{ error: registry.error }}`}</span>
          <Button size="xs" variant="outline" onClick={() => void registry.reload()}>
            {gt`Retry`}
          </Button>
        </div>
      ) : null}
    </SettingsPageContainer>
  );
}

function AddonRow({
  entry,
  pending,
  canWrite,
  onToggle,
  onReconnect,
  onStatusChange,
}: {
  entry: AddonEntry;
  pending: boolean;
  canWrite: boolean;
  onToggle: (enabled: boolean) => void;
  onReconnect: () => Promise<void>;
  onStatusChange: () => void;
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
    // Its status says why when an administrator's policy keeps it off.
    state.status.kind === "error" ? null : (
      <ClaudeCloudAddonSettings canWrite={canWrite} />
    )
  ) : manifest.id === "aside" ? (
    <AsideAddonSettings
      canWrite={canWrite}
      listedReady={state.status.kind === "connected"}
      onReadyChange={onStatusChange}
    />
  ) : manifest.id === "matter-bots" ? (
    <div className="flex flex-col gap-3">
      <BotHostAddonSetting />
      <BotGmailAddonSettings canWrite={canWrite} />
    </div>
  ) : manifest.id === "matter-email" ? (
    <BotEmailAddonSettings canWrite={canWrite} />
  ) : manifest.id === "matter-phone" ? (
    <PhoneAddonSettings
      canWrite={canWrite}
      listedReady={state.status.kind === "connected"}
      onReadyChange={onStatusChange}
    />
  ) : manifest.id === "matter-slack" ? (
    <BotSlackAddonSettings canWrite={canWrite} />
  ) : null;
  const statusDetail =
    state.enabled && manifest.id !== "grok-bot" && manifest.id !== "devin-bot"
      ? state.status.detail
      : undefined;
  return (
    <SettingsRow
      id={`addon-${manifest.id}`}
      data-addon={manifest.id}
      title={
        <span className="inline-flex items-center gap-2">
          <span data-addon-icon="" className="inline-flex shrink-0" aria-hidden>
            <presentation.Icon className="size-4 text-muted-foreground" />
          </span>
          {title}
          {presentation.tag || manifest.experimental ? (
            <span data-addon-tag="" className="text-xs text-muted-foreground">
              {presentation.tag ? m(presentation.tag) : <T>Experimental</T>}
            </span>
          ) : null}
        </span>
      }
      description={
        <>
          {m(presentation.description)}
          {statusDetail ? (
            <span className="mt-1 block text-muted-foreground">{statusDetail}</span>
          ) : null}
        </>
      }
      control={
        <div className="flex items-center gap-2">
          {state.enabled ? (
            <span
              data-addon-status={state.status.kind}
              className="text-xs whitespace-nowrap text-muted-foreground"
            >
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
            aria-label={gt`Enable ${{ name: title }}`}
          />
        </div>
      }
    >
      {ownSettings ? <div data-addon-settings="">{ownSettings}</div> : null}
    </SettingsRow>
  );
}
