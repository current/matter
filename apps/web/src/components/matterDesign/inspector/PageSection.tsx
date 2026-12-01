import {
  designTokenModes,
  designWorkTokens,
} from "@t3tools/shared/matterDesign/designCanvasTokens";
import { useGT } from "gt-react";
import { useEffect, useState } from "react";
import { useTheme } from "~/hooks/useTheme";
import { useCanvasEditor } from "../editor/CanvasEditorContext";
import { useCanvasPageActions } from "../useCanvasPageActions";
import { ColorField } from "./ColorField";
import { InspectorSection } from "./InspectorControls";
import { toCssColor } from "./inspectorValues";
import { activeTokenMode, TokenModeSelect, tokenModeName } from "./TokenModes";
import { resolveCssColor } from "./useInspectorModel";

const noop = () => {};

/** A picked CSS colour as a page stores it (`#rrggbb`, or `#rrggbbaa` when see-through). */
export function pageColorOf(css: string): string | null {
  const rgba = resolveCssColor(css);
  return rgba ? toCssColor(rgba).toLowerCase() : null;
}

/** The last colour `themeCanvasColor` read, so a mounting Page section need not probe again. */
let lastThemeCanvasColor: string | null = null;

/** The theme's canvas colour where the page sets none: the canvas backdrop, as a hex colour. */
export function themeCanvasColor(): string {
  if (typeof document === "undefined") return "#f2f2f2";
  // The backdrop is a `color-mix()` of app tokens; a probe resolves it to one colour.
  const probe = document.createElement("div");
  probe.style.backgroundColor = "var(--canvas-backdrop)";
  document.body.append(probe);
  const color = pageColorOf(getComputedStyle(probe).backgroundColor);
  probe.remove();
  lastThemeCanvasColor = color ?? "#f2f2f2";
  return lastThemeCanvasColor;
}

/** The canvas element of this editor, for a live preview of the colour being picked. */
function viewports(): HTMLElement[] {
  return [...document.querySelectorAll<HTMLElement>("[data-canvas-viewport]")];
}

export function PageSection() {
  const gt = useGT();
  const editor = useCanvasEditor();
  const { page, work } = editor;
  const { theme, resolvedTheme } = useTheme();
  // The probe forces a style pass over the whole document (every frame's layers): a remount
  // starts from the last reading, and the frame below reads it again.
  const [themeColor, setThemeColor] = useState(() => lastThemeCanvasColor ?? themeCanvasColor());
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads the theme's canvas colour from the live styles a frame after a theme switch has applied them
  useEffect(() => {
    const id = requestAnimationFrame(() => setThemeColor(themeCanvasColor()));
    return () => cancelAnimationFrame(id);
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- a theme switch changes the colour the probe reads
  }, [theme, resolvedTheme]);
  const actions = useCanvasPageActions(work, page.id, editor.selectPage ?? noop);
  const disabled = actions.readOnly;
  const preview = (color: string | null) => {
    for (const viewport of viewports())
      if (viewport.dataset.canvasPage === page.id) viewport.style.backgroundColor = color ?? "";
  };
  const save = (color: string | null) => {
    preview(color);
    void actions.setColor(page.id, color).finally(() => preview(null));
  };
  return (
    <InspectorSection title={gt("Page")}>
      <ColorField
        value={page.color ?? themeColor}
        ariaLabel={gt("Page color")}
        tokens={false}
        disabled={disabled}
        onPreview={(color) => preview(color)}
        onCommit={(color) => {
          const next = pageColorOf(color);
          if (next && next !== page.color) save(next);
        }}
        removeLabel={page.color ? gt("Use the theme's canvas color") : undefined}
        onRemove={page.color ? () => save(null) : undefined}
      />
      {designWorkTokens(work).length > 0 || page.tokenMode !== undefined ? (
        <TokenModeSelect
          work={work}
          value={page.tokenMode ?? null}
          inheritLabel={gt("Work mode ({mode})", {
            mode: tokenModeName(designTokenModes(work), activeTokenMode(work)),
          })}
          ariaLabel={gt("Page token mode")}
          disabled={disabled}
          onChange={(mode) => void actions.setTokenMode(page.id, mode)}
        />
      ) : null}
    </InspectorSection>
  );
}
