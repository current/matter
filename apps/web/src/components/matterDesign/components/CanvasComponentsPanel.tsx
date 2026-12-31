import type { CanvasComponent } from "@t3tools/contracts/matterDesign/canvasLibrary";
import { DESIGN_INSTANCE_OF_ATTRIBUTE } from "@t3tools/shared/matterDesign/designCanvasComponents";
import { designTokenDeclarations } from "@t3tools/shared/matterDesign/designCanvasTokens";
import { useGT, plural, part } from "gt-react";
import { useState, type DragEvent, type MouseEvent, type ReactNode } from "react";

import { cn } from "~/lib/utils";
import { ensureLocalApi } from "~/localApi";
import { useCanvasPreviewContext } from "../canvasAssets";
import { useCanvasEditor } from "../editor/CanvasEditorContext";
import { canvasShortcutLabelFor } from "../editor/canvasShortcuts";
import { MoreHorizontalIcon } from "../icons";
import { IconButton } from "../ui/icon-button";
import { TreeRowRenameInput, TreeSectionHeader } from "../ui/TreeRow";
import { CanvasComponentThumb } from "./CanvasComponentThumb";
import {
  COMPONENT_DRAG_TYPE,
  componentSets,
  selectComponentMain,
  useComponentChange,
  variantEntries,
  variantLabel,
} from "./canvasComponents";
import { MainComponentIcon } from "./ComponentIcons";

type RowMenuAction = "rename" | "delete";

/**
 * The Components tab: the work's components, a set's variants under its name, each with a live
 * thumbnail of its main and how many instances it has. A click selects the main (on its page);
 * dragging a row onto a frame places an instance there.
 */
export function CanvasComponentsPanel({ className }: { className?: string }) {
  const gt = useGT();
  const editor = useCanvasEditor();
  const { work, readOnly } = editor;
  const change = useComponentChange(work.id);
  const context = useCanvasPreviewContext(
    work.id,
    work.assets,
    designTokenDeclarations(work.tokens, work.tokenTheme),
  );
  const [renaming, setRenaming] = useState<string | null>(null);
  const components = work.components ?? [];
  const counts = new Map<string, number>();
  for (const page of work.pages)
    for (const frame of page.frames)
      for (const node of frame.layers.nodes) {
        const of = node.type === "element" ? node.attributes[DESIGN_INSTANCE_OF_ATTRIBUTE] : null;
        if (of) counts.set(of, (counts.get(of) ?? 0) + 1);
      }
  const only = editor.selection.length === 1 ? editor.selection[0] : undefined;
  const selectedMain =
    only?.kind === "layer"
      ? components.find(
          (component) =>
            component.pageId === editor.page.id &&
            component.frameId === only.frameId &&
            component.layerId === only.layerId,
        )?.id
      : undefined;
  const frameOf = (component: CanvasComponent) =>
    work.pages
      .find((page) => page.id === component.pageId)
      ?.frames.find((frame) => frame.id === component.frameId);

  const rename = (members: readonly CanvasComponent[], value: string) => {
    setRenaming(null);
    const name = value.trim().slice(0, 80);
    if (!name) return;
    void (async () => {
      for (const member of members)
        if (member.name !== name && !(await change({ type: "update", id: member.id, name })))
          return;
    })();
  };
  const remove = async (component: CanvasComponent) => {
    const confirmed = await ensureLocalApi().dialogs.confirm(
      gt`Delete the component “${{ name: component.name }}”? Its instances stay as plain layers.`,
      { variant: "destructive" },
    );
    if (confirmed) await change({ type: "delete", id: component.id });
  };
  const openMenu = (
    event: MouseEvent<HTMLElement>,
    key: string,
    component: CanvasComponent | null,
  ) => {
    event.preventDefault();
    if (readOnly) return;
    // A keyboard press has no pointer position: the menu opens under the button instead.
    const anchor = event.currentTarget.getBoundingClientRect();
    const position =
      event.detail === 0 && event.type === "click"
        ? { x: anchor.left, y: anchor.bottom }
        : { x: event.clientX, y: event.clientY };
    void ensureLocalApi()
      .contextMenu.show<RowMenuAction>(
        [
          { id: "rename", label: gt`Rename` },
          ...(component
            ? [
                {
                  id: "delete" as const,
                  label: gt`Delete`,
                  destructive: true,
                  separatorBefore: true,
                },
              ]
            : []),
        ],
        position,
      )
      .then((clicked) => {
        if (clicked === "rename") setRenaming(key);
        else if (clicked === "delete" && component) void remove(component);
      });
  };

  const row = (component: CanvasComponent, label: string, shown: ReactNode = label) => {
    const key = `component:${component.id}`;
    const count = counts.get(component.id) ?? 0;
    const selected = selectedMain === component.id;
    return (
      <li
        key={component.id}
        data-component-row={component.id}
        draggable={!readOnly && renaming !== key}
        data-selected={selected || undefined}
        className={cn(
          "group/component-row relative mx-2 flex shrink-0 items-center gap-1 rounded-md pe-1 text-xs",
          selected ? "bg-accent text-foreground" : "text-foreground/85 hover:bg-accent/60",
        )}
        onContextMenu={(event) => openMenu(event, key, component)}
        onDragStart={(event: DragEvent<HTMLLIElement>) => {
          event.dataTransfer.effectAllowed = "copy";
          event.dataTransfer.setData(COMPONENT_DRAG_TYPE, component.id);
        }}
      >
        {renaming === key ? (
          <div className="flex min-w-0 flex-1 items-center gap-2 py-1 ps-1">
            <CanvasComponentThumb
              frame={frameOf(component)}
              component={component}
              context={context}
            />
            <TreeRowRenameInput
              defaultValue={component.name}
              label={gt`Rename`}
              maxLength={80}
              onCancel={() => setRenaming(null)}
              onCommit={(value) => rename([component], value)}
            />
          </div>
        ) : (
          <button
            type="button"
            className="flex min-w-0 flex-1 items-center gap-2 rounded-md py-1 ps-1 text-start outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
            onClick={() => selectComponentMain(editor, component)}
            onDoubleClick={() => {
              if (!readOnly) setRenaming(key);
            }}
          >
            <CanvasComponentThumb
              frame={frameOf(component)}
              component={component}
              context={context}
            />
            <span className="flex min-w-0 flex-1 flex-col">
              <span className="truncate">{shown}</span>
              <span className="truncate text-2xs text-muted-foreground tabular-nums">
                {gt`${plural(
                  { count },
                  { one: part`${{ count }} instance`, other: part`${{ count }} instances` },
                )}`}
              </span>
            </span>
          </button>
        )}
        {readOnly || renaming === key ? null : (
          <IconButton
            label={gt`More actions for ${{ name: label }}`}
            className="opacity-0 group-hover/component-row:opacity-100 focus-visible:opacity-100"
            onClick={(event) => openMenu(event, key, component)}
          >
            <MoreHorizontalIcon className="size-3.5" />
          </IconButton>
        )}
      </li>
    );
  };

  const shortcut = canvasShortcutLabelFor({ id: "create-component" });
  return (
    <div
      role="region"
      aria-label={gt`Components`}
      data-canvas-components-panel=""
      className={cn("flex min-h-0 flex-col", className)}
    >
      <TreeSectionHeader title={gt`Components`} className="mt-1.5" />
      {components.length === 0 ? (
        <p className="px-4 py-6 text-center text-xs text-muted-foreground">
          {shortcut
            ? gt`No components yet. Select a layer and press ${{ shortcut }} to make one.`
            : gt`No components yet. Select a layer and choose Create component.`}
        </p>
      ) : (
        <ul className="flex min-h-0 flex-1 flex-col gap-px overflow-y-auto pb-2">
          {componentSets(components).map(({ name, members }) => {
            const isSet = members.length > 1 || members.some((member) => member.variant);
            if (!isSet) return row(members[0]!, name);
            const key = `set:${name}`;
            return (
              <li key={key} className="flex flex-col gap-px">
                <div
                  data-component-set={name}
                  className="mx-2 flex h-7 items-center gap-2 ps-1 text-xs text-muted-foreground"
                  onContextMenu={(event) => openMenu(event, key, null)}
                >
                  {/* The thumbnail's slot, so set and component names start at one x. */}
                  <span className="flex w-16 shrink-0 justify-center">
                    <MainComponentIcon aria-hidden className="size-3.5" />
                  </span>
                  {renaming === key ? (
                    <TreeRowRenameInput
                      defaultValue={name}
                      label={gt`Rename`}
                      maxLength={80}
                      onCancel={() => setRenaming(null)}
                      onCommit={(value) => rename(members, value)}
                    />
                  ) : (
                    <span className="min-w-0 flex-1 truncate font-medium text-foreground/85">
                      {name}
                    </span>
                  )}
                  <span className="shrink-0 pe-2 text-2xs tabular-nums">
                    {gt`${plural(
                      { count: members.length },
                      {
                        one: part`${{ count: members.length }} variant`,
                        other: part`${{ count: members.length }} variants`,
                      },
                    )}`}
                  </span>
                </div>
                {/* Variants hang off a guide one step in, so a standalone component below
                    (flush left) never reads as one of them. */}
                <ul className="ms-4.75 flex flex-col gap-px border-s border-border/70">
                  {members.map((member) =>
                    row(
                      member,
                      variantLabel(member) || member.name,
                      member.variant ? <VariantName component={member} /> : member.name,
                    ),
                  )}
                </ul>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

/** A variant's props as "Kind: Primary, Size: Sm", the prop names muted. */
function VariantName({ component }: { component: Pick<CanvasComponent, "variant"> }) {
  return variantEntries(component).map(([key, value], index) => (
    <span key={key}>
      {index > 0 ? ", " : null}
      <span className="text-muted-foreground">{key}:</span> {value}
    </span>
  ));
}
