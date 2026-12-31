import type { ContextMenuItem } from "@t3tools/contracts/ipc";
import type { CanvasPage, CanvasPageIcon } from "@t3tools/contracts/matterDesign/canvasLibrary";
import type { CanvasPageListItem } from "@t3tools/shared/matterDesign/designCanvasPages";
import type { useGT } from "gt-react";

import { readLocalApi } from "~/localApi";

import { CANVAS_PAGE_ICON_OPTIONS, canvasPageIconLabel } from "./canvasPageIcons";
import type { CanvasPageActions } from "./useCanvasPageActions";

type IconAction = `icon:${CanvasPageIcon}` | "icon:none";
type Action =
  | "rename"
  | "add-divider"
  | IconAction
  | "delete"
  | "duplicate-divider"
  | "delete-divider";

/**
 * The page lists' context menu (the Pages section and the page switcher): a page has Rename,
 * Add divider, Icon (a submenu) and Delete; a divider has Duplicate and Remove.
 */
export async function showCanvasPageMenu(
  gt: ReturnType<typeof useGT>,
  input: {
    pages: CanvasPageActions;
    item: CanvasPageListItem<CanvasPage>;
    position: { x: number; y: number };
    onRename: (pageId: string) => void;
  },
) {
  const { pages, item } = input;
  const api = readLocalApi();
  if (pages.readOnly || !api) return;
  const items: ContextMenuItem<Action>[] =
    item.kind === "divider"
      ? [
          ...(pages.canAddDivider
            ? [
                {
                  id: "duplicate-divider" as const,
                  label: gt({ context: "page divider" })`Duplicate`,
                },
              ]
            : []),
          {
            id: "delete-divider",
            label: gt`Remove divider`,
            destructive: true,
            separatorBefore: pages.canAddDivider,
          },
        ]
      : [
          // F2 renames the focused page row (the Pages list and the page switcher).
          { id: "rename", label: gt`Rename page`, detail: "F2" },
          ...(pages.canAddDivider
            ? [{ id: "add-divider" as const, label: gt`Add divider below` }]
            : []),
          {
            id: "icon:none",
            label: gt({ context: "page icon menu" })`Icon`,
            children: [
              ...(item.page.icon
                ? [{ id: "icon:none" as const, label: gt({ context: "page icon" })`Default` }]
                : []),
              ...CANVAS_PAGE_ICON_OPTIONS.map((icon, index) => ({
                id: `icon:${icon}` as const,
                label: canvasPageIconLabel(icon, gt),
                separatorBefore: index === 0 && item.page.icon !== undefined,
              })),
            ],
          },
          // A canvas keeps at least one page: the last one has no Delete.
          ...(pages.canDelete
            ? [
                {
                  id: "delete" as const,
                  label: gt`Delete page`,
                  destructive: true,
                  separatorBefore: true,
                },
              ]
            : []),
        ];
  const clicked = await api.contextMenu.show(items, input.position);
  if (!clicked) return;
  if (clicked.startsWith("icon:")) {
    if (item.kind !== "page") return;
    const icon = clicked.slice("icon:".length);
    return void pages.setIcon(item.id, icon === "none" ? null : (icon as CanvasPageIcon));
  }
  switch (clicked) {
    case "rename":
      return input.onRename(item.id);
    case "add-divider":
    case "duplicate-divider":
      return void pages.addDividerBelow(item.id);
    case "delete":
      return void pages.remove(item.id);
    case "delete-divider":
      return void pages.removeDivider(item.id);
    default:
      return;
  }
}
