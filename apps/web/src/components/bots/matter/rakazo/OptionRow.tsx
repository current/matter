// Adapted from Rakazo for Matter. Apache-2.0, see matter/NOTICE.
import { cn } from "../../../../lib/utils";
import type { ReactNode } from "react";

/** A lettered answer row for question cards; it only fills on hover, and its letter fills once chosen. */
export function OptionRow({
  letter,
  selected,
  dimmed,
  disabled,
  onClick,
  children,
}: {
  letter: string;
  selected: boolean;
  dimmed?: boolean;
  disabled?: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      aria-pressed={selected}
      onClick={onClick}
      className={cn(
        "-mx-2 flex items-center rounded-lg hover:bg-muted/70 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring h-auto w-[calc(100%+1rem)] min-w-0 justify-start gap-3 whitespace-normal px-2 py-2 text-start text-base font-normal",
        (selected || dimmed) && "disabled:opacity-100",
        dimmed && "text-foreground/40",
      )}
    >
      <OptionLetter letter={letter} selected={selected} dimmed={dimmed} />
      <span className="flex-1" dir="auto">
        {children}
      </span>
    </button>
  );
}

export function OptionLetter({
  letter,
  selected,
  dimmed,
}: {
  letter: string;
  selected: boolean;
  dimmed?: boolean | undefined;
}) {
  return (
    <span
      aria-hidden
      className={cn(
        "grid size-7 shrink-0 place-items-center rounded-md border border-border bg-muted text-sm text-muted-foreground",
        selected && "border-transparent bg-primary text-primary-foreground",
        dimmed && "bg-foreground/5 text-foreground/40",
      )}
    >
      {letter}
    </span>
  );
}
