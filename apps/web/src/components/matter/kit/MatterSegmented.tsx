/* oxlint-disable shadcn/no-unknown-classes -- the `mk-*` classes come from the fork stylesheet matter/kit.css, which loads outside Tailwind. */
import type { KeyboardEvent, ReactNode } from "react";

export interface MatterSegmentedOption<Value extends string> {
  readonly value: Value;
  readonly label: ReactNode;
}

/** Matter's segmented control (`.mk-seg`): a radio group whose arrow keys move the choice. */
export function MatterSegmented<Value extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: Value;
  options: ReadonlyArray<MatterSegmentedOption<Value>>;
  onChange: (value: Value) => void;
}) {
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const step =
      event.key === "ArrowRight" || event.key === "ArrowDown"
        ? 1
        : event.key === "ArrowLeft" || event.key === "ArrowUp"
          ? -1
          : 0;
    if (step === 0) return;
    event.preventDefault();
    const index = options.findIndex((option) => option.value === value);
    const next = options[(index + step + options.length) % options.length];
    if (next === undefined) return;
    onChange(next.value);
    const buttons = event.currentTarget.querySelectorAll<HTMLButtonElement>("button");
    buttons[options.indexOf(next)]?.focus();
  };
  return (
    <div className="mk-seg" role="radiogroup" aria-label={label} onKeyDown={onKeyDown}>
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          role="radio"
          aria-checked={option.value === value}
          tabIndex={option.value === value ? 0 : -1}
          onClick={() => onChange(option.value)}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}
