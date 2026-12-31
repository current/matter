import type { DesktopDockIcon } from "@t3tools/contracts/ipc";

/** Names the icon for matter/app-icon.css. Pop-out windows copy the root's attributes. */
export function showMatterAppIcon(icon: DesktopDockIcon): void {
  document.documentElement.dataset.matterAppIcon = icon;
}

/**
 * @public Called from the line `matter/shell.ts` adds to `main.tsx`. Only a Mac has a choice;
 * everywhere else the stylesheet's Dark stays.
 */
export function startMatterAppIcon(): void {
  void window.desktopBridge?.dockIcon?.().then(showMatterAppIcon, () => undefined);
}
