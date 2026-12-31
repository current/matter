/* oxlint-disable shadcn/no-unknown-classes -- the `mup*` classes come from the fork stylesheet matter/timeline-sidebar.css, which loads outside Tailwind. */
import { Popover as PopoverPrimitive } from "@base-ui/react/popover";
import type { ServerProviderUsageWindow } from "@t3tools/contracts/providerUsageLimits";
import type { ServerProvider } from "@t3tools/contracts/server";
import { remainingPercent, usageLimitDisplayPercent } from "@t3tools/shared/usageLimits";
import { useGT, useLocale } from "gt-react";
import { ArrowUpRightIcon } from "lucide-react";
import type { ReactElement } from "react";

import { useClientSettings } from "../../../hooks/useSettings";
import { renderClosingPositioner } from "../../ui/closing-positioner";

const DAY_MS = 86_400_000;

/** "Resets in 2 hr, 14 min" within a day, else "Resets Sat 1:00 AM". */
function useResetLabel() {
  const gt = useGT();
  const locale = useLocale();
  return (resetsAt: string | undefined, nowMs: number): string | null => {
    const at = resetsAt === undefined ? Number.NaN : Date.parse(resetsAt);
    if (!Number.isFinite(at) || at <= nowMs) return null;
    const ms = at - nowMs;
    if (ms >= DAY_MS) {
      const time = new Intl.DateTimeFormat(locale, {
        weekday: "short",
        hour: "numeric",
        minute: "2-digit",
      }).format(at);
      return gt({ context: "a usage limit resets at a weekday and time" })`Resets ${{ time }}`;
    }
    const hours = Math.floor(ms / 3_600_000);
    const minutes = Math.floor((ms % 3_600_000) / 60_000);
    const unit = (value: number, unitName: "hour" | "minute") =>
      new Intl.NumberFormat(locale, { style: "unit", unit: unitName, unitDisplay: "short" }).format(
        value,
      );
    const duration = new Intl.ListFormat(locale, { type: "unit", style: "short" }).format(
      hours > 0 ? [unit(hours, "hour"), unit(minutes, "minute")] : [unit(minutes, "minute")],
    );
    return gt`Resets in ${{ duration }}`;
  };
}

/** Plan name without the auth label's trailing "Subscription": "Claude Max 20x". */
function planName(provider: ServerProvider): string {
  const label = provider.auth.label?.replace(/\s+subscription$/i, "").trim();
  return label && label.length > 0 ? label : (provider.displayName ?? provider.instanceId);
}

/** Account-wide windows first, then the model-only ones such as Fable. */
function orderedWindows(windows: ReadonlyArray<ServerProviderUsageWindow>) {
  const general = windows.filter((window) => (window.modelIds?.length ?? 0) === 0);
  const scoped = windows.filter((window) => (window.modelIds?.length ?? 0) > 0);
  return [...general, ...scoped];
}

/** Every enabled account of a meter's provider with limits, the meter's own account first. */
export function usageAccountsFor(
  providers: ReadonlyArray<ServerProvider>,
  meter: { readonly driver: string; readonly instanceId: string },
): ReadonlyArray<ServerProvider> {
  return providers
    .filter(
      (entry) =>
        entry.enabled &&
        entry.driver === meter.driver &&
        (entry.usageLimits?.windows.length ?? 0) > 0 &&
        entry.usageLimits?.unavailable === undefined,
    )
    .toSorted(
      (left, right) =>
        Number(right.instanceId === meter.instanceId) -
        Number(left.instanceId === meter.instanceId),
    );
}

/** A footer meter that opens every account of its provider; the arrow opens the Usage page. */
/** What a small meter writes, as in "20% left" or "80% used". The number leads in every language. */
export function useMatterUsageAmount(): (remaining: number) => string {
  const gt = useGT();
  const showUsed = useClientSettings((settings) => settings.usageLimitsShowUsed);
  const word = showUsed
    ? gt({ context: "follows a bold percentage, as in 40% used" })`used`
    : gt({ context: "follows a bold percentage, as in 40% left" })`left`;
  return (remaining) => `${usageLimitDisplayPercent(remaining, showUsed)}% ${word}`;
}

export function MatterUsagePopover({
  providers,
  nowMs,
  onOpenUsage,
  trigger,
  align = "start",
}: {
  align?: "start" | "end";
  providers: ReadonlyArray<ServerProvider>;
  nowMs: number;
  onOpenUsage: () => void;
  trigger: ReactElement;
}) {
  const gt = useGT();
  const showUsed = useClientSettings((settings) => settings.usageLimitsShowUsed);
  const resetLabel = useResetLabel();
  const single = providers.length === 1;
  return (
    <PopoverPrimitive.Root>
      <PopoverPrimitive.Trigger render={trigger} />
      <PopoverPrimitive.Portal>
        <PopoverPrimitive.Positioner
          side="top"
          align={align}
          sideOffset={8}
          collisionPadding={8}
          className="z-[130]"
          render={renderClosingPositioner}
        >
          <PopoverPrimitive.Popup className="mup origin-(--transform-origin) outline-none [-webkit-app-region:no-drag]">
            {providers.map((provider, index) => (
              <section key={provider.instanceId} className="mup-account">
                <div className="mup-head">
                  <span>
                    {single
                      ? gt({
                          context: "popover heading: a provider's usage limits and its plan name",
                        })`Usage limits · ${{ plan: planName(provider) }}`
                      : gt({
                          context: "popover heading: an account's name and its plan name",
                        })`${{ account: provider.displayName ?? provider.instanceId }} · ${{ plan: planName(provider) }}`}
                  </span>
                  {index === 0 ? (
                    <PopoverPrimitive.Close
                      className="mup-open"
                      aria-label={gt`Open usage`}
                      onClick={onOpenUsage}
                    >
                      <ArrowUpRightIcon aria-hidden />
                    </PopoverPrimitive.Close>
                  ) : null}
                </div>
                <ul className="mup-rows">
                  {orderedWindows(provider.usageLimits?.windows ?? []).map((window) => {
                    const remaining = remainingPercent(window);
                    const displayed = usageLimitDisplayPercent(remaining, showUsed);
                    const reset = resetLabel(window.resetsAt, nowMs);
                    return (
                      <li key={window.id} className="mup-row">
                        <div className="mup-line">
                          <span className="mup-label">{window.label}</span>
                          {reset === null ? null : <span className="mup-reset">{reset}</span>}
                          <span className="mup-pct">
                            {showUsed
                              ? gt`${{ used: displayed }}% used`
                              : gt`${{ remaining }}% left`}
                          </span>
                        </div>
                        <span
                          className="mup-bar"
                          role="meter"
                          aria-valuemin={0}
                          aria-valuemax={100}
                          aria-valuenow={displayed}
                          aria-label={
                            showUsed
                              ? gt`${{ label: window.label }}: ${{ used: displayed }}% used`
                              : gt`${{ label: window.label }}: ${{ remaining }}% left`
                          }
                        >
                          <i style={{ width: `${displayed}%` }} />
                        </span>
                      </li>
                    );
                  })}
                </ul>
              </section>
            ))}
          </PopoverPrimitive.Popup>
        </PopoverPrimitive.Positioner>
      </PopoverPrimitive.Portal>
    </PopoverPrimitive.Root>
  );
}
