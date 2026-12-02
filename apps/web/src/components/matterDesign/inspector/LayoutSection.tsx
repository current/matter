import {
  DESIGN_FRAME_MAX_HEIGHT,
  DESIGN_FRAME_MAX_WIDTH,
  DESIGN_FRAME_MIN_SIZE,
  type CanvasFrameLayoutPatch,
  type DesignFrame,
} from "@t3tools/contracts";
import { useLayoutEffect, useState } from "react";
import { selectionKey } from "../canvasStores";
import { useCanvasLiveGeometry } from "../editor/canvasLiveGeometry";
import { msg, useGT, useMessages } from "gt-react";
import {
  AlignCenterHorizontalIcon,
  AlignCenterVerticalIcon,
  AlignEndHorizontalIcon,
  AlignEndVerticalIcon,
  AlignStartHorizontalIcon,
  AlignStartVerticalIcon,
  ArrowDownIcon,
  ArrowDownToLineIcon,
  ArrowLeftToLineIcon,
  ArrowRightIcon,
  ArrowRightToLineIcon,
  ArrowUpToLineIcon,
  EllipsisIcon,
  ExpandIcon,
  MinusIcon,
  MoveHorizontalIcon,
  MoveIcon,
  MoveVerticalIcon,
  RotateCwIcon,
  RotateCwSquareIcon,
  SeparatorHorizontalIcon,
  SeparatorVerticalIcon,
  ShrinkIcon,
  WrapTextIcon,
  type LucideIcon,
} from "lucide-react";
import { cn } from "~/lib/utils";
import { IconButton } from "../ui/icon-button";
import {
  Menu,
  MenuCheckboxItem,
  MenuItem,
  MenuPopup,
  MenuShortcut,
  MenuSub,
  MenuSubPopup,
  MenuSubTrigger,
  MenuTrigger,
} from "../../ui/menu";
import {
  FieldLetter,
  InspectorActionRow,
  InspectorCheckbox,
  InspectorIcon,
  InspectorNumberField,
  InspectorRow,
  InspectorSection,
  InspectorSelect,
  InspectorSubheader,
  InspectorToggle,
  InspectorToggleGroup,
} from "./InspectorControls";
import {
  alignmentPatch,
  clamp,
  formatLength,
  formatNumber,
  insetExpansion,
  isAlignmentCell,
  isMixed,
  mergeValues,
  mixedNumber,
  normalizeDegrees,
  parsePercent,
  pinPatch,
  readAlignment,
  rotateDegrees,
  rotationPatch,
  single,
  sizingPatch,
  SIDES,
  transformRotation,
  type AlignMode,
  type AlignmentState,
  type CssInput,
  type GridPosition,
  type Pin,
  type PinAxis,
  type SizingAxis,
  type SizingMode,
  type StylePatch,
} from "./inspectorValues";
import {
  previewFrameGeometry,
  restoreFrameGeometry,
  type InspectorModel,
  type InspectorTarget,
} from "./useInspectorModel";
import { canvasShortcutLabelFor } from "../editor/canvasShortcuts";
import { ShortcutTooltip } from "../editor/ShortcutTooltip";
import {
  containerSize,
  insetOf,
  pinOf,
  positionPatch,
  sizeInputPatch,
  sizingModeOf,
} from "./layoutPatches";
import {
  alignSelection,
  distributeSelection,
  isFreeformSelection,
  resizeSelectionTo,
} from "./layoutActions";

const isFlexDisplay = (display: string) => display === "flex" || display === "inline-flex";
const isGridDisplay = (display: string) => display === "grid" || display === "inline-grid";
const isColumn = (target: InspectorTarget) =>
  target.computed["flex-direction"].startsWith("column");
const isWrapping = (target: InspectorTarget) => target.computed["flex-wrap"] !== "nowrap";
const pxOf = (value: string) => parseFloat(value) || 0;

const isAbsolute = (target: InspectorTarget) =>
  target.computed.position === "absolute" || target.computed.position === "fixed";

export function LayoutSection({ model }: { model: InspectorModel }) {
  const gt = useGT();
  const frames = model.targets.filter((target) => target.isFrame);
  const layers = model.targets.filter((target) => !target.isFrame);
  const containers = model.targets.filter((target) => target.container);
  const flex =
    containers.length > 0 && containers.every((target) => isFlexDisplay(target.computed.display));
  const plain = containers.filter(
    (target) => !isFlexDisplay(target.computed.display) && !isGridDisplay(target.computed.display),
  );
  const grid = containers.length > 0 && !flex && plain.length === 0;
  const onlyFrames = frames.length > 0 && layers.length === 0;
  const onlyLayers = layers.length > 0 && frames.length === 0;
  // Freeform items: frames on the page, or absolutely placed layers.
  const freeform = isFreeformSelection(model);
  const wrapsLayers = onlyLayers && layers.length > 1;
  const readOnly = model.readOnly;
  return (
    <InspectorSection
      title={gt("Layout")}
      headerAction={
        readOnly ? null : freeform ? (
          <AlignActions model={model} />
        ) : onlyLayers ? (
          <ResizeActions model={model} />
        ) : null
      }
    >
      {onlyFrames ? <FrameGeometry model={model} /> : null}
      {onlyLayers ? <LayerGeometry model={model} /> : null}
      {flex ? (
        <FlexGroup model={model} targets={containers} />
      ) : (
        <>
          {!readOnly && (plain.length > 0 || wrapsLayers) ? (
            <InspectorActionRow
              label={wrapsLayers ? gt("Wrap in flex") : gt("Add flex")}
              hint={canvasShortcutLabelFor({ id: "add-flex" }) ?? undefined}
              onClick={() => void model.editor.commands.addFlex()}
            />
          ) : null}
          {grid ? (
            <span className="text-2xs text-muted-foreground">{gt("Grid layout")}</span>
          ) : null}
          <PaddingRows model={model} targets={model.targets} />
        </>
      )}
      {onlyLayers ? <LayerOptions model={model} /> : null}
    </InspectorSection>
  );
}

/** Resize to fit and Resize to fill: both axes hug the content, or fill the parent. */
function ResizeActions({ model }: { model: InspectorModel }) {
  const gt = useGT();
  return (
    <>
      <IconButton
        label={gt("Hug the content")}
        tooltip={
          <ShortcutTooltip
            label={gt("Hug the content")}
            shortcut={canvasShortcutLabelFor({ id: "resize-to", mode: "fit" })}
          />
        }
        size="icon-xs"
        onClick={() => void resizeSelectionTo(model, "fit")}
      >
        <InspectorIcon icon={ShrinkIcon} />
      </IconButton>
      <IconButton
        label={gt("Fill the parent")}
        tooltip={
          <ShortcutTooltip
            label={gt("Fill the parent")}
            shortcut={canvasShortcutLabelFor({ id: "resize-to", mode: "fill" })}
          />
        }
        size="icon-xs"
        onClick={() => void resizeSelectionTo(model, "fill")}
      >
        <InspectorIcon icon={ExpandIcon} />
      </IconButton>
    </>
  );
}

const ALIGN_BUTTONS: ReadonlyArray<{ mode: AlignMode; icon: LucideIcon; label: string }> = [
  { mode: "left", icon: AlignStartVerticalIcon, label: msg("Align left") },
  { mode: "center", icon: AlignCenterVerticalIcon, label: msg("Align horizontal centers") },
  { mode: "right", icon: AlignEndVerticalIcon, label: msg("Align right") },
  { mode: "top", icon: AlignStartHorizontalIcon, label: msg("Align top") },
  { mode: "middle", icon: AlignCenterHorizontalIcon, label: msg("Align vertical centers") },
  { mode: "bottom", icon: AlignEndHorizontalIcon, label: msg("Align bottom") },
];

/** Six align buttons and the Distribute menu, for several freely placed items. */
function AlignActions({ model }: { model: InspectorModel }) {
  const gt = useGT();
  const m = useMessages();
  return (
    // One tight cluster, so seven 24px buttons fit the header beside the title.
    <div className="-me-1 flex items-center">
      {ALIGN_BUTTONS.map((button) => (
        <IconButton
          key={button.mode}
          label={m(button.label)}
          tooltip={
            <ShortcutTooltip
              label={m(button.label)}
              shortcut={canvasShortcutLabelFor({ id: "align", mode: button.mode })}
            />
          }
          onClick={() => void alignSelection(model, button.mode)}
        >
          <InspectorIcon icon={button.icon} />
        </IconButton>
      ))}
      <Menu>
        <MenuTrigger
          render={
            <IconButton label={gt("Distribute")} tooltip={gt("Distribute")}>
              <EllipsisIcon className="size-3.5" />
            </IconButton>
          }
        />
        <MenuPopup align="end">
          <MenuItem
            disabled={model.targets.length < 3}
            onClick={() => void distributeSelection(model, "y")}
          >
            {gt("Distribute vertically")}
            <MenuShortcut>{canvasShortcutLabelFor({ id: "distribute", axis: "y" })}</MenuShortcut>
          </MenuItem>
          <MenuItem
            disabled={model.targets.length < 3}
            onClick={() => void distributeSelection(model, "x")}
          >
            {gt("Distribute horizontally")}
            <MenuShortcut>{canvasShortcutLabelFor({ id: "distribute", axis: "x" })}</MenuShortcut>
          </MenuItem>
        </MenuPopup>
      </Menu>
    </div>
  );
}

type GeometryKey = "x" | "y" | "width" | "height";

/** A frame stays wider than its widest breakpoint. */
const frameMinWidth = (frame: DesignFrame) =>
  Math.max(DESIGN_FRAME_MIN_SIZE, (frame.breakpoints?.[0]?.width ?? 0) + 1);

function clampGeometry(key: GeometryKey, value: number, frame: DesignFrame): number {
  if (key === "width")
    return clamp(Math.round(value), frameMinWidth(frame), DESIGN_FRAME_MAX_WIDTH);
  if (key === "height")
    return clamp(Math.round(value), DESIGN_FRAME_MIN_SIZE, DESIGN_FRAME_MAX_HEIGHT);
  return Math.round(value);
}

function FrameGeometry({ model }: { model: InspectorModel }) {
  const gt = useGT();
  const { editor, targets } = model;
  // A canvas drag or resize shows here as it happens, before it is saved.
  const live = useCanvasLiveGeometry();
  const field = (key: GeometryKey, letter: string, ariaLabel: string) => {
    const merged = mixedNumber(
      model.value((target) => live.get(selectionKey(target.item))?.[key] ?? target.frame[key]),
    );
    const sized = key === "width" || key === "height";
    return (
      <InspectorNumberField
        label={<FieldLetter>{letter}</FieldLetter>}
        ariaLabel={ariaLabel}
        {...merged}
        decimals={1}
        min={
          key === "width"
            ? Math.max(...targets.map((target) => frameMinWidth(target.frame)))
            : sized
              ? DESIGN_FRAME_MIN_SIZE
              : -1_000_000
        }
        max={
          key === "width"
            ? DESIGN_FRAME_MAX_WIDTH
            : key === "height"
              ? DESIGN_FRAME_MAX_HEIGHT
              : 1_000_000
        }
        disabled={model.readOnly}
        onPreview={(value) => {
          for (const target of targets)
            previewFrameGeometry(editor, target.frame.id, {
              [key]: clampGeometry(key, value, target.frame),
            });
        }}
        onCommit={(input) => {
          if (input.kind !== "length") return;
          const frames: CanvasFrameLayoutPatch[] = targets.map((target) => {
            const value = clampGeometry(key, input.value, target.frame);
            return {
              id: target.frame.id,
              ...(key === "x" ? { x: value } : {}),
              ...(key === "y" ? { y: value } : {}),
              ...(key === "width" ? { width: value } : {}),
              ...(key === "height" ? { height: value } : {}),
            };
          });
          void editor.run({ kind: "layout", frames }).then((result) => {
            if (!result) for (const target of targets) restoreFrameGeometry(editor, target.frame);
          });
        }}
      />
    );
  };
  return (
    <>
      <InspectorRow>
        {field("x", gt("X"), gt("X position"))}
        {field("y", gt("Y"), gt("Y position"))}
      </InspectorRow>
      <InspectorRow>
        {field("width", gt("W"), gt("Width"))}
        {field("height", gt("H"), gt("Height"))}
      </InspectorRow>
    </>
  );
}

/**
 * X/Y, W/H, rotation and constraints of layers, in this row order, on the two-column grid.
 * Rotation takes the left column and its 90° button starts the right one.
 */
function LayerGeometry({ model }: { model: InspectorModel }) {
  const gt = useGT();
  const absolute = model.value(isAbsolute) === true;
  return (
    <>
      {absolute ? (
        <InspectorRow>
          <PositionField model={model} axis="x" />
          <PositionField model={model} axis="y" />
        </InspectorRow>
      ) : null}
      <InspectorRow>
        <SizeField model={model} axis="width" />
        <SizeField model={model} axis="height" />
      </InspectorRow>
      <InspectorRow>
        <RotationField model={model} />
        {model.readOnly ? null : (
          <div className="flex min-w-0 items-center">
            <Rotate90Button model={model} />
          </div>
        )}
      </InspectorRow>
      {absolute ? (
        <InspectorRow>
          <PinSelect model={model} axis="x" ariaLabel={gt("Horizontal constraint")} />
          <PinSelect model={model} axis="y" ariaLabel={gt("Vertical constraint")} />
        </InspectorRow>
      ) : null}
    </>
  );
}

const rotationOf = (target: InspectorTarget) =>
  Number(
    formatNumber(
      rotateDegrees(target.computed.rotate) + transformRotation(target.computed.transform),
    ),
  );

const rotationTargetPatch = (target: InspectorTarget, degrees: number) =>
  rotationPatch(
    degrees,
    target.declared.get("transform"),
    transformRotation(target.computed.transform),
  );

function RotationField({ model }: { model: InspectorModel }) {
  const gt = useGT();
  return (
    <InspectorNumberField
      label={<InspectorIcon icon={RotateCwIcon} small />}
      labelTooltip={gt("Rotation")}
      suffix="°"
      ariaLabel={gt("Rotation")}
      {...mixedNumber(model.value(rotationOf))}
      unit="deg"
      min={-3600}
      max={3600}
      disabled={model.readOnly}
      onPreview={(value) => model.preview((target) => rotationTargetPatch(target, value))}
      onCommit={(input) => {
        if (input.kind === "length" && (input.unit === "deg" || input.unit === ""))
          void model.commit((target) => rotationTargetPatch(target, input.value));
      }}
    />
  );
}

/** The rotate-90° button; Alt turns the other way. */
function Rotate90Button({ model }: { model: InspectorModel }) {
  const gt = useGT();
  return (
    <IconButton
      label={gt("Rotate 90°")}
      tooltip={gt("Rotate 90° clockwise (⌥ for counterclockwise)")}
      className="text-muted-foreground"
      onClick={(event) => {
        const step = event.altKey ? -90 : 90;
        void model.commit((target) =>
          rotationTargetPatch(target, normalizeDegrees(rotationOf(target) + step)),
        );
      }}
    >
      <InspectorIcon icon={RotateCwSquareIcon} small />
    </IconButton>
  );
}

/** X and Y of absolutely positioned layers, as the distance from the containing block. */
function PositionField({ model, axis }: { model: InspectorModel; axis: PinAxis }) {
  const gt = useGT();
  const live = useCanvasLiveGeometry();
  const offset = (target: InspectorTarget) =>
    live.get(selectionKey(target.item))?.[axis] ?? insetOf(target, axis).start;
  const patch = (target: InspectorTarget, value: number) => ({
    ...insetExpansion(target.declared, target.specified),
    ...positionPatch(target, axis, value),
  });
  return (
    <InspectorNumberField
      label={<FieldLetter>{axis === "x" ? gt("X") : gt("Y")}</FieldLetter>}
      ariaLabel={axis === "x" ? gt("X position") : gt("Y position")}
      {...mixedNumber(model.value(offset))}
      decimals={1}
      disabled={model.readOnly}
      onPreview={(value) => model.preview((target) => patch(target, value))}
      onCommit={(input) => {
        if (input.kind === "length" && input.unit === "px")
          void model.commit((target) => patch(target, input.value));
        else if (input.kind === "length")
          void model.commit({
            [axis === "x" ? "left" : "top"]: formatLength(input.value, input.unit),
          });
        else if (input.keyword === "auto")
          void model.commit({ [axis === "x" ? "left" : "top"]: null });
      }}
    />
  );
}

/** Constraints: the edge (or both, or the centre) an absolute layer is pinned to. */
function PinSelect({
  model,
  axis,
  ariaLabel,
}: {
  model: InspectorModel;
  axis: PinAxis;
  ariaLabel: string;
}) {
  const gt = useGT();
  const pin = model.value((target) => pinOf(target, axis));
  const options =
    axis === "x"
      ? [
          { value: "start" as const, label: gt("Left") },
          { value: "end" as const, label: gt("Right") },
          { value: "stretch" as const, label: gt("Left and right") },
          { value: "center" as const, label: gt("Center") },
        ]
      : [
          { value: "start" as const, label: gt("Top") },
          { value: "end" as const, label: gt("Bottom") },
          { value: "stretch" as const, label: gt("Top and bottom") },
          { value: "center" as const, label: gt("Center") },
        ];
  return (
    <InspectorSelect<Pin>
      ariaLabel={ariaLabel}
      value={single(pin)}
      mixed={isMixed(pin)}
      disabled={model.readOnly}
      options={options}
      onChange={(next) =>
        void model.commit((target) => {
          const inset = insetOf(target, axis);
          return {
            ...insetExpansion(target.declared, target.specified),
            ...pinPatch({
              axis,
              pin: next,
              current: pinOf(target, axis),
              start: inset.start,
              end: inset.end,
              size: axis === "x" ? target.size.width : target.size.height,
              container: containerSize(target, axis),
            }),
          };
        })
      }
    />
  );
}

/** The W/H field: the size, then the sizing mode as a small chip inside the field. */
function SizeField({ model, axis }: { model: InspectorModel; axis: SizingAxis }) {
  const gt = useGT();
  const live = useCanvasLiveGeometry();
  const mode = model.value((target) => sizingModeOf(target, axis));
  const relative = mode === "relative";
  const number = mixedNumber(
    model.value((target) =>
      relative
        ? (parsePercent(target.declared.get(axis)) ?? 100)
        : (live.get(selectionKey(target.item))?.[axis] ?? target.size[axis]),
    ),
  );
  const unit = relative ? "%" : "px";
  const name = isWidth(axis) ? gt("Width") : gt("Height");
  return (
    <InspectorNumberField
      label={<FieldLetter>{isWidth(axis) ? gt("W") : gt("H")}</FieldLetter>}
      ariaLabel={name}
      {...number}
      decimals={1}
      unit={unit}
      min={0}
      disabled={model.readOnly}
      onPreview={(value) =>
        model.preview((target) => sizeInputPatch(target, axis, { kind: "length", value, unit }))
      }
      onCommit={(input) => void model.commit((target) => sizeInputPatch(target, axis, input))}
      trailing={
        <InspectorSelect<SizingMode>
          chip
          ariaLabel={gt("{name} sizing", { name })}
          value={single(mode)}
          mixed={isMixed(mode)}
          disabled={model.readOnly}
          options={[
            { value: "fixed", label: gt("Fixed") },
            { value: "fit", label: gt("Fit") },
            { value: "fill", label: gt("Fill") },
            { value: "relative", label: gt("Relative") },
          ]}
          onChange={(next) =>
            void model.commit((target) =>
              sizingPatch({
                axis,
                mode: next,
                current: sizingModeOf(target, axis),
                size: target.size[axis],
                parentSize: target.parent?.[axis] ?? 0,
                parent: target.parent,
              }),
            )
          }
        />
      }
    />
  );
}

const isWidth = (axis: SizingAxis) => axis === "width";

/** Absolute position and Clip content, at the foot of Layout. */
function LayerOptions({ model }: { model: InspectorModel }) {
  const gt = useGT();
  const absolute = model.value(isAbsolute);
  const clipped = model.value((target) =>
    [target.computed["overflow-x"], target.computed["overflow-y"]].some(
      (value) => value === "hidden" || value === "clip",
    ),
  );
  return (
    <div className="flex flex-col gap-2 pt-0.5">
      <InspectorCheckbox
        label={gt("Absolute position")}
        checked={absolute === true}
        indeterminate={isMixed(absolute)}
        disabled={model.readOnly}
        onChange={(checked) =>
          void model.commit((target) =>
            checked
              ? {
                  position: "absolute",
                  left: `${target.offset.left}px`,
                  top: `${target.offset.top}px`,
                }
              : { position: null, inset: null, left: null, top: null, right: null, bottom: null },
          )
        }
      />
      <InspectorCheckbox
        label={gt("Clip content")}
        checked={clipped === true}
        indeterminate={isMixed(clipped)}
        disabled={model.readOnly}
        onChange={(checked) =>
          void model.commit(
            checked
              ? { "overflow-x": null, "overflow-y": null, overflow: "hidden" }
              : { overflow: null, "overflow-x": null, "overflow-y": null },
          )
        }
      />
    </div>
  );
}

const FLEX_RESET: StylePatch = {
  display: null,
  "flex-direction": null,
  "flex-wrap": null,
  "flex-flow": null,
  "justify-content": null,
  "align-items": null,
  "align-content": null,
  gap: null,
  "row-gap": null,
  "column-gap": null,
};

/** Direction and wrap written as longhands, so a `flex-flow` shorthand never drops one. */
function flowPatch(target: InspectorTarget, change: { column?: boolean; wrap?: boolean }) {
  const direction =
    change.column === undefined
      ? target.computed["flex-direction"]
      : change.column
        ? "column"
        : "row";
  const wrap =
    change.wrap === undefined ? target.computed["flex-wrap"] : change.wrap ? "wrap" : "nowrap";
  return {
    "flex-flow": null,
    "flex-direction": direction === "row" ? null : direction,
    "flex-wrap": wrap === "nowrap" ? null : wrap,
  };
}

function flexState(targets: readonly InspectorTarget[]) {
  const merge = <T,>(read: (target: InspectorTarget) => T) => mergeValues(targets.map(read));
  const column = merge(isColumn);
  return {
    direction: column === true ? "column" : column === false ? "row" : null,
    column: column === true,
    wrap: merge(isWrapping),
    mainSpread: merge((target) => target.computed["justify-content"] === "space-between"),
    crossSpread: merge((target) => target.computed["align-content"] === "space-between"),
    baseline: merge((target) => {
      const value = target.computed["align-items"];
      return value.includes("last baseline") ? "last" : value.includes("baseline") ? "first" : null;
    }),
  } as const;
}

/** On the document while focus is in the Flex controls: every spacing handle shows. */
const SPACING_FOCUS_ATTRIBUTE = "data-canvas-spacing-focus";

/** The Flex group inside Layout: its label row, then the alignment pad and spacing. */
function FlexGroup({
  model,
  targets,
}: {
  model: InspectorModel;
  targets: readonly InspectorTarget[];
}) {
  const gt = useGT();
  const disabled = model.readOnly;
  const state = flexState(targets);
  const commit = (source: StylePatch | ((target: InspectorTarget) => StylePatch)) =>
    void model.commit(source, targets);
  // "Horizontally" is the main axis of a row and the cross axis (between lines) of a column.
  const horizontal = state.column ? state.crossSpread : state.mainSpread;
  const vertical = state.column ? state.mainSpread : state.crossSpread;
  const spread = (axis: "horizontal" | "vertical", on: boolean) =>
    commit((target) =>
      (axis === "horizontal") === !isColumn(target)
        ? { "justify-content": on ? "space-between" : null }
        : { "align-content": on ? "space-between" : null },
    );
  const crossDisabled = state.wrap !== true;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- clears the document's mark when the controls go while they have focus
  useLayoutEffect(
    () => () => document.documentElement.removeAttribute(SPACING_FOCUS_ATTRIBUTE),
    [],
  );
  return (
    // While focus is in here, the canvas shows the selection's padding and gap handles. A mark on
    // the document, not `:has()`: that would restyle the whole page on every DOM change.
    <div
      className="flex min-w-0 flex-col gap-1.5"
      onFocus={() => document.documentElement.setAttribute(SPACING_FOCUS_ATTRIBUTE, "")}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null))
          document.documentElement.removeAttribute(SPACING_FOCUS_ATTRIBUTE);
      }}
    >
      <InspectorSubheader title={gt("Flex")}>
        <InspectorToggleGroup<"row" | "column">
          compact
          ariaLabel={gt("Direction")}
          value={state.direction}
          disabled={disabled}
          options={[
            {
              value: "row",
              label: gt("Row"),
              icon: <InspectorIcon icon={ArrowRightIcon} small />,
            },
            {
              value: "column",
              label: gt("Column"),
              icon: <InspectorIcon icon={ArrowDownIcon} small />,
            },
          ]}
          onChange={(next) => commit((target) => flowPatch(target, { column: next === "column" }))}
        />
        <InspectorToggle
          label={gt("Wrap")}
          pressed={state.wrap === true}
          disabled={disabled}
          onPressedChange={(pressed) => commit((target) => flowPatch(target, { wrap: pressed }))}
        >
          <InspectorIcon icon={WrapTextIcon} small />
        </InspectorToggle>
        {disabled ? null : (
          <>
            <Menu>
              <MenuTrigger
                render={
                  <IconButton
                    label={gt("More flex options")}
                    tooltip={gt("More flex options")}
                    size="icon-xs"
                  >
                    <EllipsisIcon className="size-3.5" />
                  </IconButton>
                }
              />
              <MenuPopup align="end">
                <MenuCheckboxItem
                  checked={horizontal === true}
                  disabled={state.column && crossDisabled}
                  onCheckedChange={(checked) => spread("horizontal", checked)}
                >
                  {gt("Space between horizontally")}
                </MenuCheckboxItem>
                <MenuCheckboxItem
                  checked={vertical === true}
                  disabled={!state.column && crossDisabled}
                  onCheckedChange={(checked) => spread("vertical", checked)}
                >
                  {gt("Space between vertically")}
                </MenuCheckboxItem>
                <MenuSub>
                  <MenuSubTrigger>{gt("Align to baseline")}</MenuSubTrigger>
                  <MenuSubPopup>
                    <MenuCheckboxItem
                      checked={state.baseline === "first"}
                      onCheckedChange={(checked) =>
                        commit({ "align-items": checked ? "baseline" : null })
                      }
                    >
                      {gt("First line")}
                    </MenuCheckboxItem>
                    <MenuCheckboxItem
                      checked={state.baseline === "last"}
                      onCheckedChange={(checked) =>
                        commit({ "align-items": checked ? "last baseline" : null })
                      }
                    >
                      {gt("Last line")}
                    </MenuCheckboxItem>
                  </MenuSubPopup>
                </MenuSub>
              </MenuPopup>
            </Menu>
            <IconButton
              label={gt("Remove flex")}
              tooltip={
                <ShortcutTooltip
                  label={gt("Remove flex")}
                  shortcut={canvasShortcutLabelFor({ id: "remove-flex" })}
                />
              }
              size="icon-xs"
              onClick={() => commit(FLEX_RESET)}
            >
              <MinusIcon className="size-3.5" />
            </IconButton>
          </>
        )}
      </InspectorSubheader>
      <FlexBody model={model} targets={targets} />
    </div>
  );
}

/** The spacing block: the alignment pad beside the gaps and the padding pair. */
function FlexBody({
  model,
  targets,
}: {
  model: InspectorModel;
  targets: readonly InspectorTarget[];
}) {
  const gt = useGT();
  const disabled = model.readOnly;
  const { column, wrap } = flexState(targets);
  const alignment = single(
    mergeValues(
      targets.map((target) =>
        readAlignment({
          direction: target.computed["flex-direction"],
          justifyContent: target.computed["justify-content"],
          alignItems: target.computed["align-items"],
        }),
      ),
      (a, b) => a.x === b.x && a.y === b.y,
    ),
  );
  const mainGapOf = (target: InspectorTarget) =>
    pxOf(target.computed[isColumn(target) ? "row-gap" : "column-gap"]);
  const crossGapOf = (target: InspectorTarget) =>
    pxOf(target.computed[isColumn(target) ? "column-gap" : "row-gap"]);
  /** One gap for a single line; with wrapping, the main and cross axes are separate longhands. */
  const gapPatch = (target: InspectorTarget, axis: "main" | "cross", value: string | null) => {
    if (!isWrapping(target)) return { gap: value, "row-gap": null, "column-gap": null };
    const mainProperty = isColumn(target) ? "row-gap" : "column-gap";
    const crossProperty = isColumn(target) ? "column-gap" : "row-gap";
    return { [axis === "main" ? mainProperty : crossProperty]: value };
  };
  const gapField = (axis: "main" | "cross") => (
    <InspectorNumberField
      label={
        <InspectorIcon
          icon={(axis === "main") === column ? SeparatorHorizontalIcon : SeparatorVerticalIcon}
        />
      }
      labelTooltip={axis === "main" ? gt("Gap") : gt("Line gap")}
      suffix={axis === "main" ? gt("Gap") : gt("Line gap")}
      ariaLabel={axis === "main" ? gt("Gap") : gt("Line gap")}
      {...mixedNumber(mergeValues(targets.map(axis === "main" ? mainGapOf : crossGapOf)))}
      min={0}
      disabled={disabled}
      onPreview={(value) =>
        model.preview((target) => gapPatch(target, axis, formatLength(value, "px")), targets)
      }
      onCommit={(input) => {
        const value =
          input.kind === "length"
            ? formatLength(Math.max(0, input.value), input.unit)
            : input.keyword === "normal" || input.keyword === "none"
              ? null
              : undefined;
        if (value !== undefined)
          void model.commit((target) => gapPatch(target, axis, value), targets);
      }}
    />
  );
  return (
    <div className="flex min-w-0 gap-2">
      <AlignmentGrid
        state={alignment}
        column={column}
        disabled={disabled}
        onPick={(cell) =>
          void model.commit(
            (target) =>
              alignmentPatch(
                target.computed["flex-direction"],
                cell,
                readAlignment({
                  direction: target.computed["flex-direction"],
                  justifyContent: target.computed["justify-content"],
                  alignItems: target.computed["align-items"],
                }),
              ),
            targets,
          )
        }
      />
      <div className="flex min-w-0 flex-1 flex-col gap-1.5">
        <InspectorRow dense columns={1} trailing={<TrailingSlot />}>
          {gapField("main")}
        </InspectorRow>
        {wrap === true ? (
          <InspectorRow dense columns={1} trailing={<TrailingSlot />}>
            {gapField("cross")}
          </InspectorRow>
        ) : null}
        <PaddingRows model={model} targets={targets} dense />
      </div>
    </div>
  );
}

const GRID_POSITIONS: readonly GridPosition[] = ["start", "center", "end"];
const VERTICAL_KEYS = {
  start: msg("Top"),
  center: msg("Middle"),
  end: msg("Bottom"),
} as const;
const HORIZONTAL_KEYS = {
  start: msg("Left"),
  center: msg("Center"),
  end: msg("Right"),
} as const;

/**
 * The 3×3 alignment pad. Active cells show a bar along the cross axis; with space-between
 * the bars span the main axis, and with baseline alignment they sit on a shared baseline.
 */
function AlignmentGrid({
  state,
  column,
  disabled,
  onPick,
}: {
  state: AlignmentState | null;
  column: boolean;
  disabled: boolean;
  onPick: (cell: { x: GridPosition; y: GridPosition }) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const baseline = state !== null && (column ? state.x : state.y) === "baseline";
  return (
    <div
      role="group"
      aria-label={gt("Alignment")}
      data-variant={baseline ? "baseline" : undefined}
      // The segmented controls' track, so the pad reads as one of the inspector's controls.
      className="grid h-15.5 w-16 shrink-0 grid-cols-3 grid-rows-3 rounded-md bg-input/40 p-0.5"
    >
      {GRID_POSITIONS.map((y) =>
        GRID_POSITIONS.map((x) => {
          const active = state !== null && isAlignmentCell(state, x, y);
          return (
            <button
              key={`${x}-${y}`}
              type="button"
              disabled={disabled}
              aria-pressed={active}
              aria-label={gt("Align {vertical} {horizontal}", {
                vertical: m(VERTICAL_KEYS[y]),
                horizontal: m(HORIZONTAL_KEYS[x]),
              })}
              className={cn(
                "flex justify-center rounded-sm outline-none transition-colors hover:bg-background/55 focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring disabled:pointer-events-none dark:hover:bg-input/32",
                active && baseline ? "items-end pb-1" : "items-center",
              )}
              onClick={() => onPick({ x, y })}
            >
              <span
                className={cn(
                  "rounded-full transition-[width,height,background-color] duration-150 motion-reduce:transition-none",
                  active
                    ? cn(
                        "bg-foreground",
                        baseline ? "h-0.5 w-2.5" : column ? "h-1 w-2.5" : "h-2.5 w-1",
                      )
                    : "size-1 bg-muted-foreground/45",
                )}
              />
            </button>
          );
        }),
      )}
    </div>
  );
}

/** The width of a row's trailing toggle, so rows without one keep the same right edge. */
function TrailingSlot() {
  return <span aria-hidden className="w-7 shrink-0 sm:w-6" />;
}

function PaddingRows({
  model,
  targets,
  dense = false,
}: {
  model: InspectorModel;
  targets: readonly InspectorTarget[];
  dense?: boolean;
}) {
  const gt = useGT();
  const sides = (target: InspectorTarget) =>
    Object.fromEntries(
      SIDES.map((side) => [side, pxOf(target.computed[`padding-${side}`])]),
    ) as Record<(typeof SIDES)[number], number>;
  const asymmetric = targets.some((target) => {
    const value = sides(target);
    return value.left !== value.right || value.top !== value.bottom;
  });
  const [individual, setIndividual] = useState(asymmetric);
  const merge = (read: (target: InspectorTarget) => number) =>
    mixedNumber(mergeValues(targets.map(read)));
  const pair = (a: "left" | "top", b: "right" | "bottom") =>
    merge((target) => {
      const value = sides(target);
      return value[a] === value[b] ? value[a] : Number.NaN;
    });
  const write = (properties: readonly string[], input: CssInput) => {
    const value =
      input.kind === "length" ? formatLength(Math.max(0, input.value), input.unit) : null;
    if (input.kind === "keyword" && input.keyword !== "none" && input.keyword !== "auto") return;
    void model.commit(Object.fromEntries(properties.map((property) => [property, value])), targets);
  };
  const field = (
    properties: readonly string[],
    icon: LucideIcon,
    ariaLabel: string,
    number: { value: number | null; mixed: boolean },
  ) => (
    <InspectorNumberField
      label={<InspectorIcon icon={icon} />}
      labelTooltip={ariaLabel}
      ariaLabel={ariaLabel}
      {...number}
      min={0}
      disabled={model.readOnly}
      onPreview={(value) =>
        model.preview(
          Object.fromEntries(properties.map((property) => [property, `${value}px`])),
          targets,
        )
      }
      onCommit={(input) => write(properties, input)}
    />
  );
  const side = (name: (typeof SIDES)[number]) => merge((target) => sides(target)[name]);
  const toggle = (
    <InspectorToggle
      label={gt("Individual padding")}
      pressed={individual}
      onPressedChange={setIndividual}
    >
      <InspectorIcon icon={MoveIcon} />
    </InspectorToggle>
  );
  // One way to set padding at a time: the horizontal and vertical pair, or each side.
  return individual ? (
    <div className={cn("flex min-w-0 flex-col", dense ? "gap-1.5" : "gap-2")}>
      <InspectorRow dense={dense} trailing={toggle}>
        {field(["padding-left"], ArrowLeftToLineIcon, gt("Left padding"), side("left"))}
        {field(["padding-top"], ArrowUpToLineIcon, gt("Top padding"), side("top"))}
      </InspectorRow>
      <InspectorRow dense={dense} trailing={<TrailingSlot />}>
        {field(["padding-right"], ArrowRightToLineIcon, gt("Right padding"), side("right"))}
        {field(["padding-bottom"], ArrowDownToLineIcon, gt("Bottom padding"), side("bottom"))}
      </InspectorRow>
    </div>
  ) : (
    <InspectorRow dense={dense} trailing={toggle}>
      {field(
        ["padding-left", "padding-right"],
        MoveHorizontalIcon,
        gt("Horizontal padding"),
        pair("left", "right"),
      )}
      {field(
        ["padding-top", "padding-bottom"],
        MoveVerticalIcon,
        gt("Vertical padding"),
        pair("top", "bottom"),
      )}
    </InspectorRow>
  );
}
