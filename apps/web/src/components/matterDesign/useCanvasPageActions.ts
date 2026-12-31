import {
  CANVAS_MAX_PAGE_DIVIDERS,
  CANVAS_MAX_PAGES,
  type CanvasPage,
  type CanvasPageChangeInput,
  type CanvasPageIcon,
  type CanvasWork,
} from "@t3tools/contracts/matterDesign/canvasLibrary";
import {
  canvasPageList,
  type CanvasPageListItem,
} from "@t3tools/shared/matterDesign/designCanvasPages";
import { useGT } from "gt-react";
import { matterErrorText } from "../../addons/matterErrorText";

import { ensureLocalApi } from "~/localApi";
import { randomUUID } from "~/lib/utils";

import { toastManager } from "../ui/toast";
import { runCanvasWrite, useCanvasCache } from "./canvasWorkCache";

export const CANVAS_PAGE_TITLE_MAX_LENGTH = 120;

export type CanvasPageActions = ReturnType<typeof useCanvasPageActions>;

/** Page list operations (pages, dividers, icons, order), each saved work written to the cache. */
export function useCanvasPageActions(
  work: CanvasWork,
  currentPageId: string,
  onSelect: (pageId: string) => void,
) {
  const gt = useGT();
  const cache = useCanvasCache();
  const readOnly = work.readOnly === true || work.archivedAt !== null;
  const items: CanvasPageListItem<CanvasPage>[] = canvasPageList(work);
  const change = (operation: CanvasPageChangeInput["operation"]) =>
    runCanvasWrite(cache, work.id, () => cache.api.changePages({ workId: work.id, operation }));
  const report = (cause: unknown) =>
    toastManager.add({
      type: "error",
      title: gt`Could not save the change. Retry before leaving.`,
      description: matterErrorText(cause),
    });
  const attempt = async (operation: CanvasPageChangeInput["operation"]) => {
    try {
      await change(operation);
    } catch (cause) {
      report(cause);
    }
  };
  /** The item listed right after `id`, where something "below" it goes (null: last). */
  const after = (id: string) => items[items.findIndex((item) => item.id === id) + 1]?.id ?? null;
  return {
    readOnly,
    /** Pages and dividers in list order. */
    items,
    canCreate: !readOnly && work.pages.length < CANVAS_MAX_PAGES,
    canDelete: !readOnly && work.pages.length > 1,
    canAddDivider: !readOnly && (work.dividers?.length ?? 0) < CANVAS_MAX_PAGE_DIVIDERS,
    /** Adds a page named "Page N", opens it and returns its ID (null when saving failed). */
    create: async (): Promise<string | null> => {
      const id = randomUUID();
      try {
        await change({
          type: "create",
          id,
          title: gt`Page ${{ count: work.pages.length + 1 }}`,
        });
      } catch (cause) {
        report(cause);
        return null;
      }
      onSelect(id);
      return id;
    },
    rename: (id: string, title: string) => attempt({ type: "rename", id, title }),
    setIcon: (id: string, icon: CanvasPageIcon | null) => attempt({ type: "set_icon", id, icon }),
    /** The page's canvas colour (`#rrggbb` or `#rrggbbaa`); null goes back to the theme's. */
    setColor: (id: string, color: string | null) => attempt({ type: "set_color", id, color }),
    /** The token mode the page's frames render in; null follows the work's. */
    setTokenMode: (id: string, mode: string | null) =>
      attempt({ type: "set_token_mode", id, mode }),
    /** A divider right below the page or divider `id` (Add divider, Duplicate divider). */
    addDividerBelow: (id: string) =>
      attempt({ type: "add_divider", id: randomUUID(), beforeId: after(id) }),
    removeDivider: (id: string) => attempt({ type: "delete_divider", id }),
    /** Puts a page or divider right before `beforeId` (null: last). */
    move: (id: string, beforeId: string | null) => {
      if (id === beforeId || after(id) === beforeId) return Promise.resolve();
      return attempt({ type: "move", id, beforeId });
    },
    /** Asks first; deleting the open page opens the next one, or the previous. */
    remove: async (id: string) => {
      const at = work.pages.findIndex((item) => item.id === id);
      const page = work.pages[at];
      if (
        !page ||
        !(await ensureLocalApi().dialogs.confirm(
          gt`Delete “${{ title: page.title }}” and all its views and notes? This cannot be undone.`,
          { variant: "destructive" },
        ))
      )
        return;
      try {
        const saved = await change({ type: "delete", id });
        if (id !== currentPageId) return;
        const neighbour = work.pages[at + 1] ?? work.pages[at - 1];
        const next = saved.pages.find((item) => item.id === neighbour?.id) ?? saved.pages[0]!;
        onSelect(next.id);
      } catch (cause) {
        report(cause);
      }
    },
  };
}
