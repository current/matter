import { deriveMatterLimitBand } from "@t3tools/client-runtime/matter/limit-band";
import { AuthSettingsWriteScope } from "@t3tools/contracts/auth";
import type { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import { PROVIDER_DISPLAY_NAMES } from "@t3tools/contracts/model";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import type { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ServerProvider } from "@t3tools/contracts/server";
import type { ServerSettings, TimestampFormat } from "@t3tools/contracts/settings";
import { remainingPercent, usageLimitDisplayPercent } from "@t3tools/shared/usageLimits";
import { useGT, useLocale } from "gt-react";
import { XIcon } from "lucide-react";
import { useState } from "react";

import { useNowMinute } from "../../hooks/useNowMinute";
import { useClientSettings, useUpdateEnvironmentSettings } from "../../hooks/useSettings";
import { attachPresenceMotion, useMatterPresence } from "../../lib/matterPresence";
import { type ProviderInstanceEntry, shouldShowInstanceBadge } from "../../providerInstances";
import { useEnvironmentScope } from "../../state/session";
import { resolveHour12 } from "../../timestampFormat";
import { MatterLiveText } from "../matter/MatterLiveText";
import { ProviderInstanceIcon } from "./ProviderInstanceIcon";

const DAY_MS = 86_400_000;
const DISMISSED_STORAGE_KEY = "mattr:composer:limit-band-dismissed:v1";

function readDismissed(): ReadonlyArray<string> {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(DISMISSED_STORAGE_KEY) ?? "[]");
    return Array.isArray(parsed) ? parsed.filter((key) => typeof key === "string") : [];
  } catch {
    return [];
  }
}

function writeDismissed(keys: ReadonlyArray<string>) {
  try {
    localStorage.setItem(DISMISSED_STORAGE_KEY, JSON.stringify(keys.slice(-20)));
  } catch {}
}

/** "Claude", or the account's own name when several accounts share its driver. */
function accountName(
  entries: ReadonlyArray<ProviderInstanceEntry>,
  provider: ServerProvider | undefined,
): string {
  const entry = entries.find((candidate) => candidate.instanceId === provider?.instanceId);
  if (entry && shouldShowInstanceBadge(entry, entries)) return entry.displayName;
  if (!provider) return entry?.displayName ?? "";
  return PROVIDER_DISPLAY_NAMES[provider.driver] ?? entry?.displayName ?? provider.driver;
}

/** "Weekly · Fable" → "weekly · Fable", "Monthly credit limit" → "monthly credit". */
function limitName(label: string): string {
  const name = label.replace(/\s+limit$/i, "");
  return name.charAt(0).toLocaleLowerCase() + name.slice(1);
}

/** Today's time, a weekday and time within the week, else the date and time. */
function resetTime(
  resetsAt: string | undefined,
  nowMs: number,
  locale: string,
  timestampFormat: TimestampFormat,
): string | null {
  const at = resetsAt === undefined ? Number.NaN : Date.parse(resetsAt);
  if (!Number.isFinite(at) || at <= nowMs) return null;
  const sameDay = new Date(at).toDateString() === new Date(nowMs).toDateString();
  return new Intl.DateTimeFormat(locale, {
    ...(sameDay
      ? {}
      : at - nowMs < 6 * DAY_MS
        ? { weekday: "short" as const }
        : { month: "short" as const, day: "numeric" as const }),
    hour: "numeric",
    minute: "2-digit",
    hour12: resolveHour12(timestampFormat),
  }).format(at);
}

interface LimitBandSnapshot {
  readonly fingerprint: string;
  readonly dismissKey: string;
  readonly blocked: boolean;
  readonly titleText: string;
  readonly resetText: string | null;
  readonly target: {
    readonly instanceId: ProviderInstanceId;
    readonly model: string;
    readonly driver: ServerProvider["driver"];
    readonly displayName: string;
    readonly accentColor: string | undefined;
    readonly acpRegistryAgentId: string | undefined;
    readonly acpRegistryIconUrl: string | undefined;
    readonly switchLabel: string;
  } | null;
}

/**
 * A line at the top of the composer shelf while the account it will send on is near or at a
 * usage limit; `matter/composer-limit-band.css` turns the whole shelf amber while it shows.
 */
export function MatterComposerLimitBand(props: {
  readonly environmentId: EnvironmentId;
  readonly providers: ReadonlyArray<ServerProvider>;
  readonly entries: ReadonlyArray<ProviderInstanceEntry>;
  readonly selection: ModelSelection | null;
  readonly settings: ServerSettings;
  readonly projectId: ProjectId | null;
  readonly timestampFormat: TimestampFormat;
  readonly canSwitchTo: (provider: ServerProvider) => boolean;
  readonly onSwitch: (instanceId: ProviderInstanceId, model: string) => void;
}) {
  const gt = useGT();
  const locale = useLocale();
  const showUsed = useClientSettings((settings) => settings.usageLimitsShowUsed);
  const [dismissed, setDismissed] = useState(readDismissed);
  const canWriteSettings = useEnvironmentScope(props.environmentId, AuthSettingsWriteScope);
  const updateSettings = useUpdateEnvironmentSettings(props.environmentId);
  const nowMinute = useNowMinute();
  const nowMs = Date.parse(`${nowMinute}:00Z`);
  const band = deriveMatterLimitBand({
    providers: props.providers,
    selection: props.selection,
    settings: props.settings,
    projectId: props.projectId,
    now: nowMs,
    canSwitchTo: props.canSwitchTo,
  });
  // Hidden until this window resets; reaching the limit is a new warning and shows again.
  const dismissKey = band
    ? [
        props.selection?.instanceId,
        band.window.label,
        band.window.resetsAt,
        band.blocked ? "blocked" : "near",
      ].join("|")
    : null;
  const visibleBand =
    band !== null && dismissKey !== null && !dismissed.includes(dismissKey) ? band : null;
  const find = (instanceId: ProviderInstanceId | undefined) =>
    props.providers.find((entry) => entry.instanceId === instanceId);
  let activeSnapshot: LimitBandSnapshot | null = null;
  if (visibleBand !== null && dismissKey !== null) {
    const account = accountName(props.entries, find(props.selection?.instanceId));
    const limit = limitName(visibleBand.window.label);
    const displayed = usageLimitDisplayPercent(remainingPercent(visibleBand.window), showUsed);
    const resets = resetTime(visibleBand.window.resetsAt, nowMs, locale, props.timestampFormat);
    const titleText = visibleBand.blocked
      ? gt`${{ account }} ${{ limit }} limit reached`
      : showUsed
        ? gt`${{ account }} ${{ limit }} limit ${{ percent: displayed }}% used`
        : gt`${{ account }} ${{ limit }} limit ${{ percent: displayed }}% left`;
    const resetText = resets
      ? gt({
          context: "a usage limit resets at a time, after a separator dot",
        })`resets ${{ time: resets }}`
      : null;
    const target = visibleBand.target;
    const targetProvider = find(target?.instanceId);
    const targetEntry = props.entries.find(
      (entry) => entry.instanceId === targetProvider?.instanceId,
    );
    const switchLabel =
      target && targetProvider
        ? gt`Send on ${{ account: accountName(props.entries, targetProvider) }}`
        : "";
    activeSnapshot = {
      fingerprint: [
        dismissKey,
        titleText,
        resetText ?? "",
        target?.instanceId ?? "",
        switchLabel,
      ].join("\0"),
      dismissKey,
      blocked: visibleBand.blocked,
      titleText,
      resetText,
      target:
        target && targetProvider
          ? {
              instanceId: target.instanceId,
              model: target.model,
              driver: targetProvider.driver,
              displayName: targetEntry?.displayName ?? targetProvider.driver,
              accentColor: targetEntry?.accentColor,
              acpRegistryAgentId: targetEntry?.acpRegistryAgentId,
              acpRegistryIconUrl: targetEntry?.acpRegistryIconUrl,
              switchLabel,
            }
          : null,
    };
  }
  const [saved, setSaved] = useState<LimitBandSnapshot | null>(activeSnapshot);
  if (activeSnapshot !== null && saved?.fingerprint !== activeSnapshot.fingerprint) {
    setSaved(activeSnapshot);
  }
  const presence = useMatterPresence(activeSnapshot !== null ? [activeSnapshot] : [], () => "band");
  const entry = presence.entries[0];
  if (entry === undefined) return null;
  const shown = entry.phase === "exit" ? (saved ?? entry.item) : entry.item;
  const leaving = entry.phase === "exit";
  const phase = entry.phase;
  const dismiss = () => {
    const next = [...readDismissed().filter((key) => key !== shown.dismissKey), shown.dismissKey];
    writeDismissed(next);
    setDismissed(next);
  };

  return (
    <div
      ref={(element) =>
        attachPresenceMotion(
          element,
          phase === "enter" ? "open" : leaving ? "close" : null,
          phase === "enter" ? "mlb-open" : "mlb-close",
          phase === "enter" || leaving
            ? () => (leaving ? presence.exited(entry.key) : presence.entered(entry.key))
            : undefined,
          phase === "enter" ? { activeSpan: 2 / 3 } : undefined,
        )
      }
      data-matter-limit-band=""
      data-blocked={shown.blocked || undefined}
      data-presence={phase === "steady" ? undefined : phase}
      data-matter-height-self={phase === "steady" ? undefined : ""}
      inert={leaving || undefined}
      aria-hidden={leaving || undefined}
      role={leaving ? undefined : "status"}
      onAnimationEnd={(event) => {
        if (event.target !== event.currentTarget || phase === "steady") return;
        if (phase === "exit") presence.exited(entry.key);
        else presence.entered(entry.key);
      }}
    >
      <span data-matter-limit-band-dot="" aria-hidden />
      <span data-matter-limit-band-text="">
        <MatterLiveText data-matter-limit-band-title="" text={shown.titleText} hold={leaving} />
        {shown.resetText ? (
          <span data-matter-limit-band-reset="">
            <MatterLiveText text={shown.resetText} hold={leaving} />
          </span>
        ) : null}
      </span>
      {shown.target ? (
        <>
          <button
            type="button"
            data-matter-limit-band-switch=""
            onClick={() => props.onSwitch(shown.target!.instanceId, shown.target!.model)}
          >
            <ProviderInstanceIcon
              driverKind={shown.target.driver}
              displayName={shown.target.displayName}
              accentColor={shown.target.accentColor}
              acpRegistryAgentId={shown.target.acpRegistryAgentId}
              acpRegistryIconUrl={shown.target.acpRegistryIconUrl}
              iconClassName="size-3.5"
            />
            <MatterLiveText text={shown.target.switchLabel} hold={leaving} />
          </button>
          {shown.blocked && !props.settings.fallbackToAvailableAccounts && canWriteSettings ? (
            <button
              type="button"
              data-matter-limit-band-always=""
              onClick={() => {
                updateSettings({ fallbackToAvailableAccounts: true });
                props.onSwitch(shown.target!.instanceId, shown.target!.model);
              }}
            >
              {gt`Always switch`}
            </button>
          ) : null}
        </>
      ) : null}
      <button
        type="button"
        data-matter-limit-band-dismiss=""
        aria-label={gt`Hide until the limit resets`}
        onClick={dismiss}
      >
        <XIcon className="size-3.5" aria-hidden />
      </button>
    </div>
  );
}
