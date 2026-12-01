import { cn } from "~/lib/utils";

type InputControlSize = "sm" | "default";

/**
 * Matter's input chrome for a wrapper that holds a bare `<input>` and adornments (a unit, an
 * icon): the same border, fill and focus ring as `ui/input`, sized for dense canvas panels.
 */
export function inputControlClassName(size: InputControlSize = "default"): string {
  return cn(
    "relative inline-flex w-full min-w-0 items-center rounded-md border border-input bg-background text-foreground ring-ring/24 transition-shadow has-focus-visible:border-ring has-focus-visible:ring-2 has-focus-visible:ring-inset has-disabled:opacity-64 dark:bg-input/32",
    size === "sm" ? "h-6.5 text-xs" : "h-7.5 text-sm",
  );
}
