import type { SettingsPath } from "./settingsSearch";

/** The Settings sidebar. Every other page opens from a row inside one of these. */
export const MATTER_SETTINGS_SECTIONS: ReadonlyArray<SettingsPath> = [
  "/settings/general",
  "/settings/appearance",
  "/settings/providers",
  "/settings/chat",
  "/settings/addons",
  "/settings/connections",
  "/settings/advanced",
];

/** The page whose row opens each page that isn't a section: where its back button leads. */
const PAGE_PARENTS: Readonly<Record<string, SettingsPath>> = {
  "/settings/about": "/settings/general",
  "/settings/notifications": "/settings/general",
  "/settings/voice": "/settings/general",
  "/settings/keybindings": "/settings/general",
  "/settings/confirmations": "/settings/general",
  "/settings/snap-shot": "/settings/general",
  "/settings/open-source-licenses": "/settings/about",
  "/settings/sidebar": "/settings/appearance",
  "/settings/usage-limits": "/settings/providers",
  "/settings/tools": "/settings/providers",
  "/settings/threads": "/settings/chat",
  "/settings/archived": "/settings/threads",
  "/settings/scheduled-tasks": "/settings/addons",
  "/settings/access": "/settings/connections",
  "/settings/devices": "/settings/connections",
  "/settings/browser": "/settings/connections",
  "/settings/projects": "/settings/advanced",
  "/settings/worktrees": "/settings/advanced",
  "/settings/source-control": "/settings/advanced",
  "/settings/diffs": "/settings/source-control",
  "/settings/secrets": "/settings/advanced",
  "/settings/maintenance": "/settings/advanced",
  "/settings/diagnostics": "/settings/maintenance",
  "/settings/labs": "/settings/advanced",
};

export function settingsPageParent(pathname: string): SettingsPath | undefined {
  return PAGE_PARENTS[pathname];
}

/** From the sidebar section down to the page itself. */
export function settingsPageTrail(pathname: SettingsPath): ReadonlyArray<SettingsPath> {
  const parent = PAGE_PARENTS[pathname];
  return parent ? [...settingsPageTrail(parent), pathname] : [pathname];
}

/** The sidebar section a page belongs to, or the path itself when it has none. */
export function settingsPageSection(pathname: string): string {
  const parent = PAGE_PARENTS[pathname];
  return parent ? settingsPageSection(parent) : pathname;
}
