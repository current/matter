// The compact on-canvas label: a layer's type, its W × H, a position or a distance in one tabular
// line (hover, selection, marquee count, drag and measure overlays). Gesture overlays that draw
// without React fill the same markup with fillMeasureChip.

import { Fragment, type CSSProperties } from "react";
import { cn } from "~/lib/utils";
import { CANVAS_SIZE_BADGE_ATTRIBUTE } from "./canvasPinPlacement";

type ChipVariant = "label" | "distance" | "badge";

const chipClassName = (variant: ChipVariant, className?: string) =>
  cn(
    "pointer-events-none absolute flex items-center whitespace-nowrap tabular-nums",
    variant === "label"
      ? "h-4 gap-1.5 rounded-xs bg-(--canvas-chip) px-1.25 text-2xs leading-none text-(--canvas-chip-foreground)"
      : variant === "badge"
        ? // The accent W × H badge under the selection.
          "h-4 gap-1.5 rounded-xs bg-(--canvas-accent) px-1.25 text-2xs leading-none text-(--canvas-accent-foreground)"
        : "h-[13px] rounded-xs bg-(--canvas-measure) px-0.75 text-3xs leading-none text-(--canvas-chip-foreground)",
    className,
  );
const MUTED_CLASS_NAME = "text-(--canvas-chip-muted)";
const LABEL_CLASS_NAME = "max-w-60 truncate";
const BADGE_MUTED_CLASS_NAME = "opacity-70";

/** Marks a chip's value spans, which a gesture may rewrite while it previews. */
export const CHIP_META_ATTRIBUTE = "data-canvas-chip-meta";

export type MeasureChipContent = {
  leading?: string | undefined;
  label?: string | undefined;
  meta?: readonly string[];
};

export function CanvasMeasureChip({
  leading,
  label,
  meta = [],
  mutedMeta,
  variant = "label",
  className,
  style,
}: MeasureChipContent & {
  /** On the badge, which `meta` entries are drawn muted (a size's sizing mode). */
  mutedMeta?: readonly boolean[];
  /** `distance` is the smaller grey chip on a measure line. */
  variant?: ChipVariant;
  className?: string;
  style?: CSSProperties;
}) {
  return (
    <div
      className={chipClassName(variant, className)}
      style={style}
      {...(variant === "badge" ? { [CANVAS_SIZE_BADGE_ATTRIBUTE]: "" } : {})}
    >
      {leading ? <span className={MUTED_CLASS_NAME}>{leading}</span> : null}
      {label ? <span className={LABEL_CLASS_NAME}>{label}</span> : null}
      {variant === "badge" ? (
        // One inline run, so the spaces between its parts render (a flex row drops them).
        <span>
          {meta.map((value, index) => (
            // Both sizes can show the same mode, so a part is keyed by its repeat as well.
            <Fragment key={`${value}:${meta.slice(0, index).filter((v) => v === value).length}`}>
              {index > 0 ? " " : null}
              <span
                {...{ [CHIP_META_ATTRIBUTE]: index }}
                className={mutedMeta?.[index] ? BADGE_MUTED_CLASS_NAME : undefined}
              >
                {value}
              </span>
            </Fragment>
          ))}
        </span>
      ) : (
        meta.map((value, index) => (
          <span key={value} {...{ [CHIP_META_ATTRIBUTE]: index }} className={MUTED_CLASS_NAME}>
            {value}
          </span>
        ))
      )}
    </div>
  );
}

/** The same chip drawn into an element outside React (a gesture's live layer). */
export function fillMeasureChip(element: HTMLElement, content: MeasureChipContent) {
  element.className = chipClassName("label");
  const parts: HTMLElement[] = [];
  const span = (text: string, className: string) => {
    const part = element.ownerDocument.createElement("span");
    part.className = className;
    part.textContent = text;
    parts.push(part);
  };
  if (content.leading) span(content.leading, MUTED_CLASS_NAME);
  if (content.label) span(content.label, LABEL_CLASS_NAME);
  for (const value of content.meta ?? []) span(value, MUTED_CLASS_NAME);
  element.replaceChildren(...parts);
}
