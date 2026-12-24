import { useGT, useLocale } from "gt-react-native";

/**
 * A row's trailing time, as Messages dates a conversation; a chat at work counts its run instead,
 * or how long its agent has been quiet.
 */
export type ChatRowTime =
  | { readonly kind: "elapsed"; readonly text: string }
  | { readonly kind: "time"; readonly ms: number }
  | { readonly kind: "yesterday" }
  | { readonly kind: "weekday"; readonly ms: number }
  | { readonly kind: "date"; readonly ms: number };

function startOfDay(ms: number, daysBack = 0): number {
  const date = new Date(ms);
  date.setHours(0, 0, 0, 0);
  date.setDate(date.getDate() - daysBack);
  return date.getTime();
}

/** Today's time, then Yesterday, then the weekday within the week, then the date. */
export function chatRowTime(iso: string | null, nowMs: number): ChatRowTime | null {
  const ms = iso === null ? Number.NaN : Date.parse(iso);
  if (!Number.isFinite(ms) || ms <= 0) return null;
  if (ms >= startOfDay(nowMs)) return { kind: "time", ms };
  if (ms >= startOfDay(nowMs, 1)) return { kind: "yesterday" };
  if (ms >= startOfDay(nowMs, 6)) return { kind: "weekday", ms };
  return { kind: "date", ms };
}

/** Words for row times, the same in every list. */
export function useChatRowTimeLabel(): (time: ChatRowTime | null) => string {
  const gt = useGT();
  const locale = useLocale();
  return (time) => {
    switch (time?.kind) {
      case undefined:
        return "";
      case "elapsed":
        return time.text;
      case "time":
        return formatDate(locale, time.ms, { hour: "numeric", minute: "2-digit" });
      case "yesterday":
        return gt({ context: "when a chat last moved" })`Yesterday`;
      case "weekday":
        return formatDate(locale, time.ms, { weekday: "long" });
      case "date":
        return formatDate(locale, time.ms, { day: "numeric", month: "numeric", year: "2-digit" });
    }
  };
}

function formatDate(locale: string, ms: number, options: Intl.DateTimeFormatOptions): string {
  try {
    return new Intl.DateTimeFormat(locale, options).format(new Date(ms));
  } catch {
    return new Intl.DateTimeFormat(undefined, options).format(new Date(ms));
  }
}
