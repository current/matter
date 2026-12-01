import { useGT } from "gt-react";
import { CheckIcon, ChevronDownIcon, PencilIcon, PlusIcon, Trash2Icon } from "lucide-react";
import { useId, useState, type KeyboardEvent, type MouseEvent } from "react";

import { cn } from "~/lib/utils";

import { Button } from "../ui/button";
import { Menu, MenuGroup, MenuItem, MenuPopup, MenuSeparator, MenuTrigger } from "../ui/menu";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { CanvasAgentIconSlot, CanvasAgentIndicator } from "./editor/CanvasAgentActivity";
import { CanvasPageGlyph } from "./canvasPageIcons";
import { IconButton } from "./ui/icon-button";
import { TreeRowRenameInput } from "./ui/TreeRow";

const MENU_ICON_CLASS_NAME = "size-4 shrink-0 text-muted-foreground";

/** A row of the list: a page, or a divider line between groups of pages. */
export type PageListEntry =
  | { kind: "page"; id: string; title: string; icon?: string | undefined }
  | { kind: "divider"; id: string };
type PageListItem = Extract<PageListEntry, { kind: "page" }>;

/** Row actions stay clickable without selecting the page or closing the list. */
function rowAction(run: () => void) {
  return {
    tabIndex: -1,
    onPointerDown: (event: MouseEvent) => event.stopPropagation(),
    onDoubleClick: (event: MouseEvent) => event.stopPropagation(),
    onClick: (event: MouseEvent) => {
      event.preventDefault();
      event.stopPropagation();
      run();
    },
  };
}

/**
 * The page switcher: a "Page ⌄" trigger (with the agent indicator while an agent works on another
 * page) opening the pages and dividers, an add button, inline rename and per-row actions.
 */
export function PageListPopover({
  entries,
  currentId,
  readOnly,
  canAdd,
  canDelete,
  maxTitleLength,
  onSelect,
  onAdd,
  onRename,
  onDelete,
  onEntryContextMenu,
  activePageIds,
}: {
  /** Pages an agent is working on (the activity indicator in place of the page icon). */
  activePageIds?: ReadonlySet<string> | undefined;
  entries: readonly PageListEntry[];
  currentId: string;
  readOnly: boolean;
  canAdd: boolean;
  canDelete: boolean;
  maxTitleLength: number;
  onSelect: (id: string) => void;
  /** Creates a page and resolves with its id (null on failure); the new page opens for renaming. */
  onAdd: () => Promise<string | null>;
  onRename: (id: string, title: string) => void;
  onDelete: (id: string) => void;
  /** Right-click on a page or divider; `rename` starts renaming a page in this list. */
  onEntryContextMenu?:
    | ((id: string, position: { x: number; y: number }, rename: (id: string) => void) => void)
    | undefined;
}) {
  const gt = useGT();
  const headingId = useId();
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const current = entries.find(
    (entry): entry is PageListItem => entry.kind === "page" && entry.id === currentId,
  );
  // The open page shows an agent's work on the canvas; another page's shows on the trigger.
  const agentElsewhere = entries.some(
    (entry) => entry.kind === "page" && entry.id !== currentId && activePageIds?.has(entry.id),
  );
  const startRename = (id: string) => {
    if (!readOnly) setRenamingId(id);
  };
  const contextMenu = (id: string) => (event: MouseEvent) => {
    if (!onEntryContextMenu) return;
    event.preventDefault();
    onEntryContextMenu(id, { x: event.clientX, y: event.clientY }, startRename);
  };
  const onRowKeyDown = (event: KeyboardEvent, page: PageListItem) => {
    if (readOnly) return;
    if (event.key === "F2") {
      event.preventDefault();
      startRename(page.id);
    } else if ((event.key === "Delete" || event.key === "Backspace") && canDelete) {
      event.preventDefault();
      onDelete(page.id);
    }
  };

  return (
    // Pointer moves would otherwise move focus out of the rename field.
    <Menu highlightItemOnHover={renamingId === null}>
      <MenuTrigger render={<Button variant="ghost" size="compact" className="min-w-0 shrink-0" />}>
        <span className="truncate">{current?.title}</span>
        <CanvasAgentIndicator active={agentElsewhere} scope="otherPage" />
        <ChevronDownIcon className="size-3 text-muted-foreground" />
      </MenuTrigger>
      <MenuPopup align="start" className="w-56">
        <div className="flex h-7 items-center justify-between ps-2">
          <span id={headingId} className="text-xs font-medium text-muted-foreground">
            {gt("Pages")}
          </span>
          {!readOnly && (
            <Tooltip>
              <TooltipTrigger
                render={
                  <MenuItem
                    aria-label={gt("Add page")}
                    closeOnClick={false}
                    disabled={!canAdd}
                    onClick={() =>
                      void onAdd().then((id) => {
                        if (id) startRename(id);
                      })
                    }
                  />
                }
              >
                <PlusIcon className="size-3.5" />
              </TooltipTrigger>
              <TooltipPopup side="top">{gt("Add page")}</TooltipPopup>
            </Tooltip>
          )}
        </div>
        <MenuGroup aria-labelledby={headingId}>
          {entries.map((page) => {
            if (page.kind === "divider")
              return (
                // The padding gives the line a target for its menu.
                <div
                  key={page.id}
                  data-page-divider=""
                  className="py-1"
                  onContextMenu={readOnly ? undefined : contextMenu(page.id)}
                >
                  <MenuSeparator className="my-0" />
                </div>
              );
            const selected = page.id === currentId;
            if (renamingId === page.id)
              return (
                <div key={page.id} className="flex h-7 items-center gap-2 ps-2 pe-1">
                  <CanvasPageGlyph icon={page.icon} className={MENU_ICON_CLASS_NAME} />
                  <TreeRowRenameInput
                    defaultValue={page.title}
                    label={gt("Rename page")}
                    maxLength={maxTitleLength}
                    onCancel={() => setRenamingId(null)}
                    onCommit={(value) => {
                      setRenamingId(null);
                      const title = value.trim();
                      if (title && title !== page.title) onRename(page.id, title);
                    }}
                  />
                </div>
              );
            return (
              <MenuItem
                key={page.id}
                aria-current={selected ? "page" : undefined}
                aria-keyshortcuts={readOnly ? undefined : "F2 Delete"}
                // The list stays open while switching, so a double-click can rename.
                closeOnClick={false}
                className="group/page-row"
                onClick={() => onSelect(page.id)}
                onDoubleClick={() => startRename(page.id)}
                onKeyDown={(event) => onRowKeyDown(event, page)}
                onContextMenu={readOnly ? undefined : contextMenu(page.id)}
              >
                <CanvasAgentIconSlot
                  active={activePageIds?.has(page.id) === true}
                  scope="page"
                  // Inset like the menu's own icons, so the title stays put.
                  className="-mx-0.5"
                  icon={
                    <CanvasPageGlyph
                      icon={page.icon}
                      className={cn(MENU_ICON_CLASS_NAME, selected && "text-foreground")}
                    />
                  }
                />
                <span className="min-w-0 flex-1 truncate">{page.title}</span>
                {selected ? (
                  <CheckIcon
                    aria-hidden
                    className="size-3.5 shrink-0 text-foreground group-hover/page-row:hidden group-data-highlighted/page-row:hidden"
                  />
                ) : null}
                {!readOnly && (
                  <span className="hidden shrink-0 items-center group-hover/page-row:flex group-data-highlighted/page-row:flex">
                    <IconButton
                      size="icon-micro"
                      label={gt("Rename page")}
                      tooltip={gt("Rename page")}
                      {...rowAction(() => startRename(page.id))}
                    >
                      <PencilIcon className="size-3" />
                    </IconButton>
                    <IconButton
                      size="icon-micro"
                      label={gt("Delete page")}
                      tooltip={gt("Delete page")}
                      disabled={!canDelete}
                      {...rowAction(() => onDelete(page.id))}
                    >
                      <Trash2Icon className="size-3" />
                    </IconButton>
                  </span>
                )}
              </MenuItem>
            );
          })}
        </MenuGroup>
        {!readOnly && (
          <p className="px-2 pt-1.5 pb-0.5 text-2xs text-muted-foreground">
            {gt("Double-click a page to rename")}
          </p>
        )}
      </MenuPopup>
    </Menu>
  );
}
