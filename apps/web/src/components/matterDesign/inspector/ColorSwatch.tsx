import { cn } from "~/lib/utils";
import { CHECKER_STYLE } from "./ColorPicker";
import type { Rgba } from "./inspectorValues";

export function ColorSwatch({
  color,
  mixed = false,
  className,
}: {
  color: Rgba | null;
  mixed?: boolean;
  className?: string;
}) {
  return (
    <span
      aria-hidden
      className={cn(
        // The hairline sits over the colour, so a white swatch on a light field (or a black one
        // on a dark field) keeps its edge.
        "relative block size-4 shrink-0 overflow-hidden rounded-sm after:pointer-events-none after:absolute after:inset-0 after:rounded-sm after:ring-1 after:ring-foreground/16 after:ring-inset",
        className,
      )}
      style={CHECKER_STYLE}
    >
      <span
        className="absolute inset-0"
        style={{
          background: mixed
            ? "linear-gradient(135deg, #d4d4d4 0 50%, #737373 50% 100%)"
            : color
              ? `rgba(${color.r}, ${color.g}, ${color.b}, ${color.a})`
              : "transparent",
        }}
      />
    </span>
  );
}
