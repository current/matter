import { useEffect, useRef, useState } from "react";
import { useGT } from "gt-react";
import { clampZoom } from "~/components/matterDesign/lib/designCanvas";
import { cn } from "~/lib/utils";
import { inputControlClassName } from "../ui/inputControl";
import { INSPECTOR_INPUT_CLASS_NAME } from "../inspector/InspectorControls";

const percentOf = (zoom: number) => String(Math.round(zoom * 100));

/**
 * A zoom percentage the user can type. Enter applies it (clamped to the canvas limits); Escape
 * and blur drop the draft and leave the zoom alone. Inside a menu it keeps typed keys from the
 * menu's typeahead; arrows and Escape still reach the menu.
 */
export function CanvasZoomField({
  zoom,
  onZoom,
  autoFocus = false,
  className,
}: {
  zoom: number;
  /** Receives the clamped zoom factor (1 = 100%). */
  onZoom: (zoom: number) => void;
  /** Focuses and selects the value on mount, so typing replaces it. */
  autoFocus?: boolean;
  className?: string;
}) {
  const gt = useGT();
  const input = useRef<HTMLInputElement>(null);
  const [draft, setDraft] = useState(() => percentOf(zoom));
  const [editing, setEditing] = useState(false);
  const value = editing ? draft : percentOf(zoom);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- focuses the field after the menu has moved focus into its popup
  useEffect(() => {
    if (!autoFocus) return;
    // The menu moves focus to its popup when it opens; take it once that has happened.
    const frame = requestAnimationFrame(() => {
      input.current?.focus({ preventScroll: true });
      input.current?.select();
    });
    return () => cancelAnimationFrame(frame);
  }, [autoFocus]);
  const commit = () => {
    const percent = Number.parseFloat(draft.replace(",", "."));
    setEditing(false);
    if (Number.isFinite(percent) && percent > 0) onZoom(clampZoom(percent / 100));
  };
  return (
    <label className={cn(inputControlClassName("sm"), "gap-1 px-2", className)}>
      <input
        ref={input}
        value={value}
        inputMode="decimal"
        aria-label={gt("Zoom level")}
        className={INSPECTOR_INPUT_CLASS_NAME}
        onFocus={() => {
          setDraft(percentOf(zoom));
          setEditing(true);
        }}
        onChange={(event) => {
          setEditing(true);
          setDraft(event.target.value.replace(/[^0-9.,]/g, ""));
        }}
        onBlur={() => setEditing(false)}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            event.preventDefault();
            event.stopPropagation();
            commit();
            return;
          }
          // Arrows move into the menu items and Escape closes the menu; every other key is
          // typing, which the menu's typeahead must not see.
          if (event.key !== "Escape" && event.key !== "ArrowDown" && event.key !== "ArrowUp")
            event.stopPropagation();
        }}
      />
      <span aria-hidden className="shrink-0 text-muted-foreground">
        %
      </span>
    </label>
  );
}
