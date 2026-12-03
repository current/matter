import type { ServerProviderUsageWindow } from "@t3tools/contracts";
import { resetCountdown } from "@t3tools/shared/usageLimits";
import { formatDuration } from "@t3tools/shared/usageLimitsCopy";
import { useGT, useLocale, useMessages } from "gt-react-native";

const DAY_MS = 86_400_000;

/**
 * "Resets in 2h 14m" within a day, "Resets Fri 9:00 AM" within the week, else "Resets Dec 14",
 * as the Mac's usage popover words it.
 */
export function useUsageResetLabel() {
  const gt = useGT();
  const m = useMessages();
  const locale = useLocale();
  return (window: ServerProviderUsageWindow, now: number): string | null => {
    const countdown = resetCountdown(window, now);
    if (countdown === null) return null;
    if (countdown.kind === "now") return gt("Resets now", { $context: "a usage limit" });
    if (countdown.kind === "momentarily") {
      return gt("Resets momentarily", { $context: "a usage limit" });
    }
    if (countdown.ms < DAY_MS) {
      return gt("Resets in {duration}", { duration: formatDuration(countdown.ms, m) });
    }
    const time = new Intl.DateTimeFormat(
      locale,
      countdown.ms < 6 * DAY_MS
        ? { weekday: "short", hour: "numeric", minute: "2-digit" }
        : { month: "short", day: "numeric" },
    ).format(now + countdown.ms);
    return gt("Resets {time}", { time, $context: "a usage limit resets at a weekday and time" });
  };
}
