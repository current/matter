// A frame's breakpoints (narrower widths it also renders at, shown beside it on the canvas), and
// the overrides the selected layer or frame has at the breakpoint being edited.

import type { CanvasFrameLayoutPatch } from "@t3tools/contracts/matterDesign/canvasLibrary";
import {
  DESIGN_FRAME_MAX_BREAKPOINTS,
  DESIGN_FRAME_MIN_SIZE,
  type DesignFrame,
} from "@t3tools/contracts/matterDesign/designCanvas";
import {
  DESIGN_BREAKPOINT_PRESETS,
  designBreakpointStyleAttribute,
  designBreakpointsProblem,
} from "@t3tools/shared/matterDesign/designCanvasBreakpoints";
import { useGT, plural, part, n } from "gt-react";
import { MinusIcon, MonitorIcon, PlusIcon, SmartphoneIcon, TabletIcon } from "lucide-react";

import { Button } from "../../ui/button";
import { Menu, MenuItem, MenuItemDetail, MenuPopup, MenuTrigger } from "../../ui/menu";
import type { CanvasEditorApi } from "../editor/CanvasEditorContext";
import { RestoreIcon } from "../icons";
import { IconButton } from "../ui/icon-button";
import {
  INSPECTOR_FIELD_CLASS_NAME,
  INSPECTOR_INPUT_CLASS_NAME,
  InspectorNumberField,
  InspectorSection,
  InspectorSubheader,
} from "./InspectorControls";
import { parseInlineStyle } from "./inspectorValues";
import type { InspectorModel } from "./useInspectorModel";

type Entry = NonNullable<CanvasFrameLayoutPatch["breakpoints"]>[number];

/** The device a breakpoint's width suggests. */
export const BreakpointDeviceIcon = ({ width }: { width: number }) =>
  width < 600 ? <SmartphoneIcon /> : width < 1100 ? <TabletIcon /> : <MonitorIcon />;

/** The frame's breakpoints as patch entries, each keeping its width so its overrides stay. */
const entriesOf = (frame: DesignFrame): Entry[] =>
  (frame.breakpoints ?? []).map(({ name, width }) => ({ name, width, previousWidth: width }));

/** Layers (and the frame root) holding an override at `width`. */
function overrideCount(frame: DesignFrame, width: number) {
  const attribute = designBreakpointStyleAttribute(width);
  let count = frame.breakpoints?.some((item) => item.width === width && item.style) ? 1 : 0;
  for (const node of frame.layers.nodes)
    if (node.type === "element" && node.attributes[attribute]) count++;
  return count;
}

/** A free width for a custom breakpoint: halfway below the narrowest one. */
function customWidth(frame: DesignFrame) {
  const taken = new Set((frame.breakpoints ?? []).map((item) => item.width));
  let width = Math.round(Math.min(frame.width, ...taken) / 2);
  while (taken.has(width)) width--;
  return width >= DESIGN_FRAME_MIN_SIZE ? width : null;
}

function customName(frame: DesignFrame, base: string) {
  const names = new Set((frame.breakpoints ?? []).map((item) => item.name.trim().toLowerCase()));
  for (let index = 1; ; index++) {
    const name = index === 1 ? base : `${base} ${index}`;
    if (!names.has(name.toLowerCase())) return name;
  }
}

/** Saves `entries` when the frame can hold them; false (nothing sent) when it cannot. */
function saveBreakpoints(editor: CanvasEditorApi, frame: DesignFrame, entries: Entry[]) {
  if (designBreakpointsProblem(frame.width, entries) !== null) return false;
  void editor.run({
    kind: "layout",
    frames: [{ id: frame.id, breakpoints: entries.length ? entries : null }],
  });
  return true;
}

export function BreakpointsSection({ model }: { model: InspectorModel }) {
  const gt = useGT();
  const { editor, targets, readOnly } = model;
  const only = targets.length === 1 ? targets[0]!.item : null;
  const frame = only?.kind === "frame" ? editor.frame(only.frameId) : undefined;
  if (!frame) return null;
  const breakpoints = frame.breakpoints ?? [];
  const active = editor.breakpoint?.frameId === frame.id ? editor.breakpoint.width : null;
  const add = (name: string, width: number) => {
    if (saveBreakpoints(editor, frame, [...entriesOf(frame), { name, width }]))
      editor.setBreakpoint(frame.id, width);
  };
  const presets = DESIGN_BREAKPOINT_PRESETS.filter(
    (preset) =>
      preset.width < frame.width && !breakpoints.some((item) => item.width === preset.width),
  );
  const custom = customWidth(frame);
  const full = breakpoints.length >= DESIGN_FRAME_MAX_BREAKPOINTS;
  const addLabel = gt`Add a breakpoint`;
  const addMenu = readOnly ? null : (
    <Menu>
      <MenuTrigger
        disabled={full || (presets.length === 0 && custom === null)}
        render={
          <IconButton label={addLabel} tooltip={addLabel} className="-me-1">
            <PlusIcon />
          </IconButton>
        }
      />
      <MenuPopup align="end">
        {presets.map((preset) => (
          <MenuItem
            key={preset.width}
            onClick={() => add(customName(frame, preset.name), preset.width)}
          >
            <span className="min-w-0 flex-1 truncate">{preset.name}</span>
            <MenuItemDetail>{preset.width}</MenuItemDetail>
          </MenuItem>
        ))}
        {custom === null ? null : (
          <MenuItem onClick={() => add(customName(frame, gt`Custom`), custom)}>
            <span className="min-w-0 flex-1 truncate">{gt`Custom width`}</span>
            <MenuItemDetail>{custom}</MenuItemDetail>
          </MenuItem>
        )}
      </MenuPopup>
    </Menu>
  );

  return (
    <InspectorSection title={gt`Breakpoints`} empty={breakpoints.length === 0} headerMenu={addMenu}>
      <ul className="flex min-w-0 flex-col gap-2" aria-label={gt`Breakpoints`}>
        {breakpoints.map((breakpoint, index) => {
          const isActive = breakpoint.width === active;
          const update = (change: Partial<Entry>) => {
            const entries = entriesOf(frame);
            entries[index] = { ...entries[index]!, ...change };
            return saveBreakpoints(editor, frame, entries);
          };
          const count = overrideCount(frame, breakpoint.width);
          const removeLabel =
            count > 0
              ? gt`${plural(
                  { count },
                  {
                    one: part`Remove ${{ name: breakpoint.name }} and its override on ${n} layer`,
                    other: part`Remove ${{ name: breakpoint.name }} and its overrides on ${n} layers`,
                  },
                )}`
              : gt`Remove ${{ name: breakpoint.name }}`;
          const editLabel = isActive
            ? gt`Back to the base frame`
            : gt`Edit at ${{ name: breakpoint.name }}`;
          return (
            <li
              key={breakpoint.width}
              data-canvas-breakpoint-row={breakpoint.width}
              className="flex min-w-0 items-center gap-1"
            >
              <IconButton
                label={editLabel}
                tooltip={editLabel}
                aria-pressed={isActive}
                className={
                  isActive
                    ? "-ms-1 bg-accent text-(--canvas-accent)"
                    : "-ms-1 text-muted-foreground hover:bg-accent hover:text-foreground"
                }
                onClick={() => editor.setBreakpoint(frame.id, isActive ? null : breakpoint.width)}
              >
                <BreakpointDeviceIcon width={breakpoint.width} />
              </IconButton>
              <div className="grid min-w-0 flex-1 grid-cols-[minmax(0,1fr)_4.5rem] gap-2">
                <label
                  className={INSPECTOR_FIELD_CLASS_NAME}
                  data-disabled={readOnly ? "" : undefined}
                >
                  <input
                    // Remounts with the stored name, dropping a draft the frame refused.
                    key={breakpoint.name}
                    aria-label={gt`Breakpoint name`}
                    className={INSPECTOR_INPUT_CLASS_NAME}
                    defaultValue={breakpoint.name}
                    disabled={readOnly}
                    maxLength={40}
                    onKeyDown={(event) => {
                      if (event.key === "Enter") event.currentTarget.blur();
                      if (event.key === "Escape") {
                        event.currentTarget.value = breakpoint.name;
                        event.currentTarget.blur();
                      }
                    }}
                    onBlur={(event) => {
                      const name = event.currentTarget.value.trim();
                      if (name === breakpoint.name) return;
                      if (!name || !update({ name })) event.currentTarget.value = breakpoint.name;
                    }}
                  />
                </label>
                <InspectorNumberField
                  label={<span className="text-muted-foreground">{gt`W`}</span>}
                  ariaLabel={gt`Breakpoint width`}
                  value={breakpoint.width}
                  decimals={0}
                  min={DESIGN_FRAME_MIN_SIZE}
                  max={frame.width - 1}
                  disabled={readOnly}
                  onCommit={(input) => {
                    if (input.kind !== "length") return;
                    const width = Math.round(
                      Math.min(frame.width - 1, Math.max(DESIGN_FRAME_MIN_SIZE, input.value)),
                    );
                    if (width === breakpoint.width || !update({ width })) return;
                    if (isActive) editor.setBreakpoint(frame.id, width);
                  }}
                />
              </div>
              {readOnly ? null : (
                <IconButton
                  label={removeLabel}
                  tooltip={removeLabel}
                  className="-me-1"
                  onClick={() => {
                    if (isActive) editor.setBreakpoint(frame.id, null);
                    saveBreakpoints(
                      editor,
                      frame,
                      entriesOf(frame).filter((_, at) => at !== index),
                    );
                  }}
                >
                  <MinusIcon />
                </IconButton>
              )}
            </li>
          );
        })}
      </ul>
    </InspectorSection>
  );
}

/**
 * While a breakpoint is being edited: what the selected layer or frame sets at that width,
 * each with a reset back to the wider value, and the way back to the base frame.
 */
export function BreakpointOverridesSection({ model }: { model: InspectorModel }) {
  const gt = useGT();
  const { editor, targets, readOnly } = model;
  const target = targets.length === 1 ? targets[0]! : null;
  const width = target ? editor.breakpointOf(target.item) : null;
  const breakpoint =
    width === null ? undefined : target?.frame.breakpoints?.find((item) => item.width === width);
  if (!target || width === null || !breakpoint) return null;
  const { item, frame } = target;
  const node =
    item.kind === "layer" ? editor.layers(item.frameId)?.nodes.get(item.layerId) : undefined;
  const style =
    item.kind === "frame"
      ? breakpoint.style
      : node?.type === "element"
        ? node.attributes[designBreakpointStyleAttribute(width)]
        : undefined;
  const overrides = parseInlineStyle(style);
  const reset = (properties: readonly string[]) => {
    const styles = Object.fromEntries(properties.map((property) => [property, null]));
    void editor.run({
      kind: "edit",
      frameId: frame.id,
      operations: [
        item.kind === "frame"
          ? { type: "set_frame_styles", styles, breakpoint: width }
          : { type: "set_styles", nodeId: item.layerId, styles, breakpoint: width },
      ],
    });
  };
  // Not an InspectorSection: a tinted block with the view's device and the canvas label's
  // accent, so editing at a width reads as a mode, with Done as the way out.
  return (
    <section
      data-canvas-section=""
      data-canvas-breakpoint-overrides={width}
      className="border-b border-border bg-(--canvas-accent)/7 text-foreground"
    >
      <header className="flex h-8 items-center gap-1.5 px-3">
        <span className="flex shrink-0 text-(--canvas-accent) [&_svg]:size-3.5">
          <BreakpointDeviceIcon width={width} />
        </span>
        <h3 className="min-w-0 flex-1 truncate pb-px text-xs font-medium text-(--canvas-accent)">
          {breakpoint.name} · {width}
        </h3>
        <Button
          variant="ghost"
          size="xs"
          className="-me-1.5"
          onClick={() => editor.setBreakpoint(frame.id, null)}
        >
          {gt`Done`}
        </Button>
      </header>
      <div className="flex flex-col gap-2 px-3 pt-1 pb-4">
        <p className="text-2xs text-muted-foreground">
          {gt`Changes here apply at ${{ width }}px and below. Text edits apply to every width.`}
        </p>
        <InspectorSubheader title={gt`Overrides`} dimmed={overrides.length === 0}>
          {overrides.length > 0 && !readOnly ? (
            <Button
              variant="ghost-muted"
              size="xs"
              className="-me-1.5"
              onClick={() => reset(overrides.map((declaration) => declaration.property))}
            >
              {gt`Reset all`}
            </Button>
          ) : (
            <span className="text-2xs text-muted-foreground tabular-nums">{overrides.length}</span>
          )}
        </InspectorSubheader>
        {overrides.length === 0 ? (
          <p className="text-2xs text-muted-foreground">{gt`Same as the wider layout.`}</p>
        ) : (
          <ul className="flex min-w-0 flex-col gap-1" aria-label={gt`Overrides`}>
            {overrides.map((declaration) => (
              <li
                key={declaration.property}
                data-breakpoint-override={declaration.property}
                className="flex min-w-0 items-center gap-1"
              >
                <span className="flex min-w-0 flex-1 items-baseline gap-2">
                  <span className="shrink-0 font-mono text-2xs">{declaration.property}</span>
                  <span className="min-w-0 flex-1 truncate font-mono text-2xs text-muted-foreground">
                    {declaration.value}
                  </span>
                </span>
                {readOnly ? null : (
                  <IconButton
                    label={gt`Reset ${{ name: declaration.property }}`}
                    tooltip={gt`Reset`}
                    className="-me-1"
                    onClick={() => reset([declaration.property])}
                  >
                    <RestoreIcon />
                  </IconButton>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}
