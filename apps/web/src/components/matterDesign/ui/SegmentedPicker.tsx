import type { KeyboardEvent, ReactNode } from "react";

import { cn } from "~/lib/utils";

import { Tooltip, TooltipPopup, TooltipTrigger } from "../../ui/tooltip";

export interface SegmentedPickerOption<T extends string> {
  readonly value: T;
  readonly label: string;
  readonly icon?: ReactNode;
  readonly disabled?: boolean;
}

/**
 * A row of options as a radio group (arrow keys move the choice), the selected one on a soft
 * fill like Tasks' view toggle. `iconOnly` names each option in its tooltip.
 */
export function SegmentedPicker<T extends string>({
  value,
  options,
  onValueChange,
  ariaLabel,
  disabled = false,
  iconOnly = false,
  className,
}: {
  value: T;
  options: ReadonlyArray<SegmentedPickerOption<T>>;
  onValueChange: (value: T) => void;
  ariaLabel: string;
  disabled?: boolean;
  iconOnly?: boolean;
  className?: string;
}) {
  const enabled = options.filter((option) => !option.disabled && !disabled);
  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    const step =
      event.key === "ArrowRight" || event.key === "ArrowDown"
        ? 1
        : event.key === "ArrowLeft" || event.key === "ArrowUp"
          ? -1
          : 0;
    if (step === 0 || enabled.length === 0) return;
    event.preventDefault();
    const at = enabled.findIndex((option) => option.value === value);
    const next = enabled[(at + step + enabled.length) % enabled.length]!;
    onValueChange(next.value);
    const group = event.currentTarget.closest('[role="radiogroup"]');
    requestAnimationFrame(() =>
      group?.querySelector<HTMLElement>('[role="radio"][aria-checked="true"]')?.focus(),
    );
  };
  return (
    <div
      role="radiogroup"
      aria-label={ariaLabel}
      className={cn("inline-flex items-center gap-0.5", className)}
    >
      {options.map((option) => {
        const active = option.value === value;
        const button = (
          <button
            key={option.value}
            type="button"
            role="radio"
            aria-checked={active}
            aria-label={iconOnly ? option.label : undefined}
            tabIndex={active ? 0 : -1}
            disabled={disabled || option.disabled}
            className={cn(
              "inline-flex h-7 items-center justify-center gap-1.5 rounded-md text-sm leading-none outline-none transition-colors focus-visible:ring-1 focus-visible:ring-ring focus-visible:ring-inset disabled:opacity-50",
              iconOnly ? "w-7" : "px-2.5",
              active
                ? "bg-foreground/8 text-foreground"
                : "text-muted-foreground hover:text-foreground",
            )}
            onClick={() => onValueChange(option.value)}
            onKeyDown={onKeyDown}
          >
            {option.icon}
            {iconOnly ? null : option.label}
          </button>
        );
        if (!iconOnly) return button;
        return (
          <Tooltip key={option.value}>
            <TooltipTrigger render={button} />
            <TooltipPopup side="bottom">{option.label}</TooltipPopup>
          </Tooltip>
        );
      })}
    </div>
  );
}
