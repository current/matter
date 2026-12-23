import { OptionKey } from "../bots/matter/cards/botCardParts";

/** The Questions card's lettered rows, for one pick. */
export function NeedsYouOptions({
  label,
  options,
  pick,
  onPick,
}: {
  readonly label: string;
  readonly options: ReadonlyArray<{
    readonly value: string;
    readonly label: string;
    readonly description: string | null;
  }>;
  readonly pick: string | null;
  readonly onPick: (value: string) => void;
}) {
  return (
    <div data-matter-qp-options="" data-mbi-options="" role="group" aria-label={label}>
      {options.map((option, index) => (
        <button
          key={option.label}
          type="button"
          data-matter-qp-option=""
          data-selected={pick === option.value ? "" : undefined}
          aria-pressed={pick === option.value}
          onClick={() => onPick(option.value)}
        >
          <OptionKey index={index} />
          <span data-matter-qp-option-text="">
            <span dir="auto">{option.label}</span>
            {option.description ? (
              <span data-matter-qp-option-description="" dir="auto">
                {option.description}
              </span>
            ) : null}
          </span>
        </button>
      ))}
    </div>
  );
}
