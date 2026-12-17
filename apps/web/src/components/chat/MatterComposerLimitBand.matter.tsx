import { deriveMatterLimitBand } from "@t3tools/client-runtime/matter/limit-band";
import {
  type ModelSelection,
  PROVIDER_DISPLAY_NAMES,
  type ProjectId,
  type ProviderInstanceId,
  type ServerProvider,
  type ServerSettings,
} from "@t3tools/contracts";
import type { TimestampFormat } from "@t3tools/contracts/settings";
import { useGT, useLocale } from "gt-react";
import { XIcon } from "lucide-react";
import { useState } from "react";

import { useNowMinute } from "../../hooks/useNowMinute";
import { type ProviderInstanceEntry, shouldShowInstanceBadge } from "../../providerInstances";
import { resolveHour12 } from "../../timestampFormat";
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

/**
 * A line at the top of the composer shelf while the account it will send on is near or at a
 * usage limit; `matter/composer-limit-band.css` turns the whole shelf amber while it shows.
 */
export function MatterComposerLimitBand(props: {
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
  const [dismissed, setDismissed] = useState(readDismissed);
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
  if (!band) return null;
  // Hidden until this window resets; reaching the limit is a new warning and shows again.
  const dismissKey = [
    props.selection?.instanceId,
    band.window.label,
    band.window.resetsAt,
    band.blocked ? "blocked" : "near",
  ].join("|");
  if (dismissed.includes(dismissKey)) return null;
  const dismiss = () => {
    const next = [...readDismissed().filter((key) => key !== dismissKey), dismissKey];
    writeDismissed(next);
    setDismissed(next);
  };
  const find = (instanceId: ProviderInstanceId | undefined) =>
    props.providers.find((entry) => entry.instanceId === instanceId);
  const account = accountName(props.entries, find(props.selection?.instanceId));
  const limit = limitName(band.window.label);
  const percent = Math.round(Math.min(100, band.window.usedPercent));
  const resets = resetTime(band.window.resetsAt, nowMs, locale, props.timestampFormat);
  const target = band.target;
  const targetProvider = find(target?.instanceId);
  const targetEntry = props.entries.find(
    (entry) => entry.instanceId === targetProvider?.instanceId,
  );

  return (
    <div data-matter-limit-band="" data-blocked={band.blocked || undefined} role="status">
      <span data-matter-limit-band-dot="" aria-hidden />
      <span data-matter-limit-band-text="">
        <span data-matter-limit-band-title="">
          {band.blocked
            ? gt`${{ account }} ${{ limit }} limit reached`
            : gt`${{ account }} ${{ limit }} limit ${{ percent }}% used`}
        </span>
        {resets ? (
          <span data-matter-limit-band-reset="">
            {gt({
              context: "a usage limit resets at a time, after a separator dot",
            })`resets ${{ time: resets }}`}
          </span>
        ) : null}
      </span>
      {target && targetProvider ? (
        <button
          type="button"
          data-matter-limit-band-switch=""
          onClick={() => props.onSwitch(target.instanceId, target.model)}
        >
          <ProviderInstanceIcon
            driverKind={targetProvider.driver}
            displayName={targetEntry?.displayName ?? targetProvider.driver}
            accentColor={targetEntry?.accentColor}
            acpRegistryAgentId={targetEntry?.acpRegistryAgentId}
            acpRegistryIconUrl={targetEntry?.acpRegistryIconUrl}
            iconClassName="size-3.5"
          />
          {gt`Send on ${{ account: accountName(props.entries, targetProvider) }}`}
        </button>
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
