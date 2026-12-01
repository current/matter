import { useRef, type KeyboardEvent, type ReactNode } from "react";

import { cn } from "~/lib/utils";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../../ui/tooltip";

export interface SegmentedPickerOption<T extends string> {
  readonly value: T;
  readonly label: string;
  readonly icon?: ReactNode;
  readonly disabled?: boolean;
  /** With `iconOnly`: the tooltip's content (a label with its shortcut); defaults to the label. */
  readonly tooltip?: ReactNode;
}

const ARROW_DELTAS: Record<string, 1 | -1> = {
  ArrowRight: 1,
  ArrowDown: 1,
  ArrowLeft: -1,
  ArrowUp: -1,
};

/**
 * Matter's segmented control (the `ToggleGroup` segmented look) as a radio group, at the dense
 * 24px height of the design inspector's fields. Arrow keys move selection and focus together.
 */
export function SegmentedPicker<T extends string>({
  value,
  options,
  onValueChange,
  ariaLabel,
  disabled = false,
  iconOnly = false,
  variant = "track",
  className,
}: {
  /** `null` selects nothing (a mixed value); the first option then takes the tab stop. */
  value: T | null;
  options: ReadonlyArray<SegmentedPickerOption<T>>;
  onValueChange: (value: T) => void;
  ariaLabel: string;
  disabled?: boolean;
  /** Show only each option's icon; its label names it and shows as a tooltip. */
  iconOnly?: boolean;
  /** `tabs`: the trackless pills of the design rail's and Settings' tabs, each as wide as its label. */
  variant?: "track" | "tabs";
  className?: string;
}) {
  const nodes = useRef(new Map<T, HTMLButtonElement>());
  const enabled = options.filter((option) => !option.disabled).map((option) => option.value);
  const tabStop = value !== null && enabled.includes(value) ? value : (enabled[0] ?? null);

  const handleKeyDown = (event: KeyboardEvent<HTMLButtonElement>, current: T) => {
    const delta = ARROW_DELTAS[event.key];
    if (!delta || enabled.length === 0) return;
    event.preventDefault();
    const index = Math.max(0, enabled.indexOf(current));
    const next = enabled[(index + delta + enabled.length) % enabled.length];
    if (next === undefined || next === current) return;
    onValueChange(next);
    nodes.current.get(next)?.focus();
  };

  return (
    <div
      role="radiogroup"
      aria-label={ariaLabel}
      className={cn(
        variant === "tabs"
          ? "flex w-fit items-center gap-0.5"
          : "grid h-6 w-full gap-0.5 rounded-md bg-input/40 p-0.5",
        className,
      )}
      style={
        variant === "tabs"
          ? undefined
          : { gridTemplateColumns: `repeat(${options.length}, minmax(0, 1fr))` }
      }
    >
      {options.map((option) => {
        const active = option.value === value;
        const button = (
          <button
            key={option.value}
            ref={(node) => {
              if (node) nodes.current.set(option.value, node);
              else nodes.current.delete(option.value);
            }}
            type="button"
            role="radio"
            aria-checked={active}
            aria-label={iconOnly ? option.label : undefined}
            tabIndex={option.value === tabStop ? 0 : -1}
            disabled={disabled || option.disabled}
            className={cn(
              "flex min-w-0 cursor-default items-center justify-center gap-1 outline-none transition-colors focus-visible:ring-inset focus-visible:ring-ring disabled:opacity-50 [&_svg]:shrink-0",
              variant === "tabs"
                ? cn(
                    "h-7 rounded-md px-2.5 text-sm focus-visible:ring-2",
                    active
                      ? "bg-muted font-medium text-foreground"
                      : "text-muted-foreground hover:bg-muted/60 hover:text-foreground",
                  )
                : cn(
                    "h-5 rounded-sm px-1.5 text-xs font-medium focus-visible:ring-1",
                    active
                      ? "bg-background text-foreground shadow-xs/10 dark:bg-input/72"
                      : "text-muted-foreground hover:bg-background/55 hover:text-foreground dark:hover:bg-input/32",
                  ),
            )}
            onClick={() => onValueChange(option.value)}
            onKeyDown={(event) => handleKeyDown(event, option.value)}
          >
            {option.icon}
            {iconOnly ? null : <span className="truncate">{option.label}</span>}
          </button>
        );
        if (!iconOnly) return button;
        return (
          <Tooltip key={option.value}>
            <TooltipTrigger render={button} />
            <TooltipPopup>{option.tooltip ?? option.label}</TooltipPopup>
          </Tooltip>
        );
      })}
    </div>
  );
}
