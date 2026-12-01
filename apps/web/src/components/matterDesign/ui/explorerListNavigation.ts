import type { KeyboardEvent } from "react";

/** Rows tag themselves so the navigator collects them in DOM (visual) order. */
export const EXPLORER_ROW_PROPS = { "data-explorer-row": "" } as const;
const EXPLORER_ROW_SELECTOR = "[data-explorer-row]";

/** A list's `onKeyDown`: arrow keys, Home and End move focus between its rows. */
export function navigateExplorerList(event: KeyboardEvent<HTMLElement>) {
  if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey) return;
  const { key } = event;
  if (key !== "ArrowDown" && key !== "ArrowUp" && key !== "Home" && key !== "End") return;
  const rows = Array.from(event.currentTarget.querySelectorAll<HTMLElement>(EXPLORER_ROW_SELECTOR));
  if (rows.length === 0) return;
  const active = document.activeElement;
  if (active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement) return;
  const at = active instanceof HTMLElement ? rows.indexOf(active) : -1;
  const index =
    key === "Home"
      ? 0
      : key === "End"
        ? rows.length - 1
        : key === "ArrowDown"
          ? at < 0
            ? 0
            : Math.min(at + 1, rows.length - 1)
          : at < 0
            ? rows.length - 1
            : Math.max(at - 1, 0);
  const target = rows[index];
  if (!target) return;
  event.preventDefault();
  target.focus();
  target.scrollIntoView?.({ block: "nearest" });
}
