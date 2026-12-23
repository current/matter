/* oxlint-disable shadcn/no-unknown-classes -- the `mob-*` classes come from the fork stylesheet matter/onboarding.css, which loads outside Tailwind. */
import type { EnvironmentId } from "@t3tools/contracts";
import { T, useGT } from "gt-react";
import { CircleCheckIcon } from "lucide-react";
import { useEffect, useId } from "react";

import { loadAddons, setAddonEnabled, useAddonStore } from "../../addons/addonStore";
import { useMatterApiConfig } from "../../addons/matterApi";
import { useEnvironmentSettings, useUpdateEnvironmentSettings } from "../../hooks/useSettings";
import { updateIslandSettings, useIslandSettings } from "../../island/islandSettingsStore";
import { isMacPlatform } from "../../lib/utils";
import { Button } from "../ui/button";
import { Switch } from "../ui/switch";
import { useOnboardingPermission } from "./onboardingPermission.matter";

const BOTS_ADDON = "matter-bots";

/** The optional features setup offers, their live values and how each is switched. */
export function useOnboardingExtras(environmentId: EnvironmentId) {
  const config = useMatterApiConfig(environmentId);
  const addons = useAddonStore();
  const suggestions = useEnvironmentSettings(
    environmentId,
    (settings) => settings.promptSuggestionsEnabled,
  );
  const updateSettings = useUpdateEnvironmentSettings(environmentId);
  const island = useIslandSettings();
  // The notch panel exists only in the Mac app.
  const islandAvailable =
    window.desktopBridge?.island !== undefined && isMacPlatform(navigator.platform);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads which add-ons this computer has on
  useEffect(() => {
    if (config !== null) void loadAddons(config);
  }, [config]);

  return {
    bots: {
      on: addons.entries.some((entry) => entry.manifest.id === BOTS_ADDON && entry.state.enabled),
      disabled: config === null || addons.pendingIds.includes(BOTS_ADDON),
      set: (on: boolean) => {
        if (config !== null) void setAddonEnabled(config, BOTS_ADDON, on);
      },
    },
    suggestions: {
      on: suggestions,
      disabled: false,
      set: (on: boolean) => updateSettings({ promptSuggestionsEnabled: on }),
    },
    island: islandAvailable
      ? {
          on: island.enabled,
          disabled: false,
          set: (on: boolean) => updateIslandSettings({ enabled: on }),
        }
      : null,
  };
}

type Extras = ReturnType<typeof useOnboardingExtras>;

export function OnboardingExtras({
  extras,
  change,
}: {
  readonly extras: Extras;
  /** Carries the page across a choice that brings a card out or puts one away. */
  readonly change: (apply: () => void) => void;
}) {
  const gt = useGT();
  const { island } = extras;
  // Held here, so an answer outlasts the card it was given on.
  const microphone = useOnboardingPermission("microphone");
  return (
    <>
      <div className="mob-group">
        <ExtraRow
          title={gt`Matter Bots`}
          description={gt`Assistants with their own name, memory and chat.`}
          cost={gt`Uses none of your plan until you message one.`}
          extra={extras.bots}
        />
        <ExtraRow
          title={gt`Suggested replies`}
          description={gt`When an agent finishes, Matter suggests what to say next.`}
          cost={gt`Uses a little of your plan after each answer.`}
          extra={extras.suggestions}
        />
        {island === null ? null : (
          <ExtraRow
            title={gt`Matter Island`}
            description={gt`See your agents at the top of your screen, and answer them without leaving the app you're in.`}
            cost={gt`Listens for the Control key in every app.`}
            extra={{ ...island, set: (on) => change(() => island.set(on)) }}
          />
        )}
      </div>
      {island?.on ? (
        <PermissionCard
          permission={microphone}
          title={gt`Microphone`}
          reason={gt`Lets you hold Control in the Island and speak instead of typing.`}
        />
      ) : null}
    </>
  );
}

/** One macOS permission a choice above it can use. Nothing waits for it. */
function PermissionCard({
  permission: { state, ask, openSettings },
  title,
  reason,
}: {
  readonly permission: ReturnType<typeof useOnboardingPermission>;
  readonly title: string;
  readonly reason: string;
}) {
  const id = useId();
  return (
    <div className="mob-group mob-permission" role="group" aria-labelledby={id}>
      <div>
        <h2 id={id}>{title}</h2>
        <p>
          {state === "refused" ? <T>Off for now. You can allow it in System Settings.</T> : reason}
        </p>
      </div>
      <div role="status">
        {state === "granted" ? (
          <span className="mob-allowed">
            <CircleCheckIcon aria-hidden />
            <T context="permission status">Allowed</T>
          </span>
        ) : null}
      </div>
      {state === "granted" ? null : state === "refused" ? (
        <Button size="sm" variant="outline" aria-describedby={id} onClick={openSettings}>
          <T>Open Settings</T>
        </Button>
      ) : (
        <Button
          size="sm"
          variant="outline"
          aria-describedby={id}
          disabled={state === "asking"}
          onClick={ask}
        >
          <T context="verb, grant a permission">Allow</T>
        </Button>
      )}
    </div>
  );
}

function ExtraRow({
  title,
  description,
  cost,
  extra,
}: {
  readonly title: string;
  readonly description: string;
  readonly cost: string;
  readonly extra: Extras["bots"];
}) {
  const id = useId();
  return (
    <label className="mob-extra">
      <span>
        <span id={id} className="mob-extra-title">
          {title}
        </span>
        <span id={`${id}-more`} className="mob-extra-text">
          {description} <span>{cost}</span>
        </span>
      </span>
      <Switch
        aria-labelledby={id}
        aria-describedby={`${id}-more`}
        checked={extra.on}
        disabled={extra.disabled}
        onCheckedChange={extra.set}
      />
    </label>
  );
}
