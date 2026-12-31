import type { DesktopUpdateState } from "@t3tools/contracts/ipc";

/** The page opens its update dialog for this menu action (MatterUpdateHost.tsx). */
export const MATTER_UPDATE_ACTION = "matter-update";

/** Whatever can be updated is told in the window; the menu's own alerts say the rest. */
export const opensInMatterDialog = ({ status }: Pick<DesktopUpdateState, "status">) =>
  status === "available" || status === "downloading" || status === "downloaded";
