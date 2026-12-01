import { useRef, useState, type CSSProperties, type ReactNode } from "react";
import { msg, useGT, useMessages } from "gt-react";
import { ChevronDownIcon, PlusIcon, RotateCwIcon } from "lucide-react";
import { Button } from "../../ui/button";
import {
  Menu,
  MenuPopup,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
  MenuSub,
  MenuSubPopup,
  MenuSubTrigger,
  MenuTrigger,
} from "../../ui/menu";
import { Popover, PopoverPopup, PopoverTitle, PopoverTrigger } from "../../ui/popover";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../../ui/tooltip";
import { IconButton } from "../ui/icon-button";
import { ColorField } from "./ColorField";
import { CHECKER_STYLE } from "./ColorPicker";
import { INSPECTOR_POPOVER_GAP, inspectorEdgeAnchor } from "./inspectorPopoverAnchor";
import { parseWideColor } from "./inspectorColor";
import {
  InspectorIcon,
  InspectorMixedRow,
  InspectorNumberField,
  InspectorPropertyRow,
  InspectorRow,
  InspectorSection,
  InspectorSelect,
  InspectorSortableList,
} from "./InspectorControls";
import {
  addGradientStop,
  distributeStops,
  formatFills,
  formatGradient,
  IMAGE_FIT_LAYOUTS,
  imageFitOf,
  moveItem,
  parseCssColor,
  parseFills,
  splitTopLevel,
  toCssColor,
  DEFAULT_BACKGROUND_LAYOUT,
  type BackgroundLayout,
  type Fill,
  type Gradient,
  type GradientInterpolation,
  type GradientStop,
  type GradientType,
  type ImageFit,
  type StylePatch,
} from "./inspectorValues";
import { colorTokensOf, tokenReference } from "./inspectorTokens";
import { useCanvasEditor } from "../editor/CanvasEditorContext";
import {
  GRADIENT_HANDLES_ATTRIBUTE,
  useCanvasGradientSession,
} from "../editor/canvasGradientSession";
import { BLEND_MODES } from "./StyleSections";
import { resolveCssColor, type InspectorModel, type InspectorTarget } from "./useInspectorModel";

/** Longhands a `background` shorthand also set; kept when the shorthand is split up. */
const KEPT_LONGHANDS = [
  ["background-clip", "border-box"],
  ["background-origin", "padding-box"],
  ["background-attachment", "scroll"],
] as const;

/** sRGB colours as the inspector writes them (#RRGGBB[AA]); wider colours stay as written. */
function normalizeColorText(color: string): string {
  const rgba = parseCssColor(color);
  return rgba ? toCssColor(rgba) : color;
}

function normalizeFill(fill: Fill): Fill {
  if (fill.kind === "solid") return { ...fill, color: normalizeColorText(fill.color) };
  if (fill.kind !== "gradient") return fill;
  const stops = fill.gradient.stops.map((stop) => ({
    color: normalizeColorText(stop.color),
    position: stop.position,
  }));
  return { ...fill, gradient: { ...fill.gradient, stops } };
}

/** A target's fill stack, read from its stored style (asset URLs as authored). */
function fillsOf(target: InspectorTarget): Fill[] {
  const color = resolveCssColor(target.computed["background-color"]);
  // A colour wider than sRGB stays as written, so the picker can show it as clipped.
  const specified = target.specified("background-color");
  const wide = specified && parseWideColor(specified) ? specified : null;
  // A token binding stays a binding, even while its token resolves to nothing.
  const bound = tokenReference(specified) ? specified.trim() : null;
  return parseFills({
    image: target.specified("background-image") || "none",
    color: bound ?? (color && color.a > 0 ? (wide ?? toCssColor(color)) : null),
    blend: target.specified("background-blend-mode"),
    size: target.specified("background-size"),
    position: target.specified("background-position"),
    repeat: target.specified("background-repeat"),
  }).map(normalizeFill);
}

/** The patch that gives `target` exactly `fills`. */
function fillsPatch(target: InspectorTarget, fills: readonly Fill[]): StylePatch {
  const patch: StylePatch = formatFills(fills, { frame: target.isFrame });
  if (target.declared.has("background"))
    for (const [property, initial] of KEPT_LONGHANDS) {
      const value = target.specified(property);
      if (value && value !== initial) patch[property] = value;
    }
  return patch;
}

const sameFills = (a: readonly Fill[], b: readonly Fill[]) =>
  JSON.stringify(formatFills(a)) === JSON.stringify(formatFills(b));

/** A colour with its alpha set, for the second stop of a new gradient. */
function withAlpha(color: string, alpha: number): string {
  const rgba = resolveCssColor(color);
  return rgba ? toCssColor({ ...rgba, a: alpha }) : color;
}

function firstColorOf(fill: Fill): string {
  if (fill.kind === "solid") return fill.color;
  if (fill.kind === "gradient") return fill.gradient.stops[0]?.color ?? "#FFFFFF";
  return "#FFFFFF";
}

/** Switches a fill to a solid colour or a gradient, keeping its colour and blend mode. */
function convertFill(fill: Fill, kind: "solid" | "gradient"): Fill {
  const color = firstColorOf(fill);
  if (kind === "solid")
    return { kind: "solid", color, blend: fill.blend, layout: DEFAULT_BACKGROUND_LAYOUT };
  // The default gradient: the colour fading out downward.
  return {
    kind: "gradient",
    blend: fill.blend,
    layout: DEFAULT_BACKGROUND_LAYOUT,
    gradient: {
      type: "linear",
      angle: 180,
      direction: null,
      interpolation: "oklab",
      shape: "",
      stops: [
        { color, position: 0 },
        { color: withAlpha(color, 0), position: 100 },
      ],
    },
  };
}

/** A paint over the checkerboard, so a gradient that fades to clear still shows in its swatch. */
const overChecker = (paint: string): CSSProperties => ({
  backgroundImage: `${paint}, ${String(CHECKER_STYLE.backgroundImage)}`,
  backgroundSize: `100% 100%, ${String(CHECKER_STYLE.backgroundSize)}`,
});

/** The CSS a swatch paints for a fill (images use the rendered layer, which has its blob URL). */
function swatchStyle(fill: Fill, rendered: string | undefined): CSSProperties {
  switch (fill.kind) {
    case "solid":
      return { background: fill.color };
    case "gradient":
      return overChecker(formatGradient(fill.gradient));
    case "image":
      return rendered ? { backgroundImage: rendered, backgroundSize: "cover" } : {};
    case "other":
      return overChecker(fill.value);
  }
}

const IMAGE_TYPES = "image/png,image/jpeg,image/webp,image/gif";

export function FillSection({ model }: { model: InspectorModel }) {
  const gt = useGT();
  const { targets, readOnly } = model;
  const fileInput = useRef<HTMLInputElement>(null);
  const pendingImage = useRef<((url: string) => void) | null>(null);
  const stacks = targets.map(fillsOf);
  const first = stacks[0] ?? [];
  const mixed = stacks.some((stack) => !sameFills(stack, first));
  const empty = stacks.every((stack) => stack.length === 0);
  const shared = mixed ? [] : first;
  const renderedLayers = splitTopLevel(targets[0]?.computed["background-image"] ?? "none", ",").map(
    (layer) => layer.trim(),
  );

  const commit = (next: readonly Fill[]) => void model.commit((target) => fillsPatch(target, next));
  const preview = (next: readonly Fill[]) => model.preview((target) => fillsPatch(target, next));
  const replace = (index: number, fill: Fill) =>
    shared.map((item, at) => (at === index ? fill : item));
  const add = () => {
    if (mixed) return commit(first);
    // A new fill goes on top of the stack (fills show top first).
    commit([
      { kind: "solid", color: "#FFFFFF", blend: "normal", layout: DEFAULT_BACKGROUND_LAYOUT },
      ...shared,
    ]);
  };

  /** Opens the file picker; the chosen image becomes a work asset, then `apply` gets its URL. */
  const pickImage = (apply: (url: string) => void) => {
    pendingImage.current = apply;
    fileInput.current?.click();
  };

  // An SVG layer's own fill is its box's background; "Fill" would read as its shapes' paint,
  // which Shape fill sets.
  const boxOfSvg = targets.length > 0 && targets.every((target) => target.svg !== null);
  return (
    <InspectorSection
      title={
        boxOfSvg
          ? gt("Background", { $context: "an SVG layer's box fill, apart from its shapes" })
          : gt("Fill")
      }
      empty={empty}
      disabled={readOnly}
      onAdd={add}
      headerAction={
        <IconButton label={gt("Add fill")} tooltip={gt("Add fill")} onClick={add}>
          <PlusIcon className="size-3.5" />
        </IconButton>
      }
    >
      <input
        ref={fileInput}
        type="file"
        accept={IMAGE_TYPES}
        hidden
        aria-hidden
        tabIndex={-1}
        onChange={(event) => {
          const file = event.currentTarget.files?.[0];
          const apply = pendingImage.current;
          event.currentTarget.value = "";
          pendingImage.current = null;
          if (!file || !apply) return;
          void model.editor.commands.importImageAsset(file).then((assetId: string | null) => {
            if (assetId) apply(`matter-asset:${assetId}`);
          });
        }}
      />
      {mixed ? (
        <InspectorMixedRow
          label={gt("Mixed fills · click to unify")}
          disabled={readOnly}
          onReplace={() => commit(first)}
        />
      ) : (
        <InspectorSortableList
          ids={shared.map((_, index) => `fill-${index}`)}
          reorderLabel={(index) => gt("Reorder fill {number}", { number: index + 1 })}
          disabled={readOnly}
          onReorder={(from, to) => commit(moveItem(shared, from, to))}
        >
          {(index) => (
            <FillRow
              model={model}
              fill={shared[index]!}
              rendered={renderedLayers[index]}
              bottom={index === shared.length - 1}
              onPreview={(fill) => preview(replace(index, fill))}
              onCommit={(fill) => commit(replace(index, fill))}
              onRemove={() => commit(shared.filter((_, at) => at !== index))}
              onPickImage={() =>
                pickImage((url) =>
                  commit(
                    replace(index, {
                      kind: "image",
                      url,
                      blend: shared[index]!.blend,
                      layout: IMAGE_FIT_LAYOUTS.cover,
                    }),
                  ),
                )
              }
            />
          )}
        </InspectorSortableList>
      )}
    </InspectorSection>
  );
}

type FillKind = "solid" | "gradient" | "image";

/** One fill of the stack: its own row, a type menu and, for gradients and images, a popover. */
function FillRow({
  model,
  fill,
  rendered,
  bottom,
  onPreview,
  onCommit,
  onRemove,
  onPickImage,
}: {
  model: InspectorModel;
  fill: Fill;
  /** The computed layer (blob URL for images), for the swatch. */
  rendered: string | undefined;
  /** The bottom fill blends with nothing below it, so it has no blend mode. */
  bottom: boolean;
  onPreview: (fill: Fill) => void;
  onCommit: (fill: Fill) => void;
  onRemove: () => void;
  onPickImage: () => void;
}) {
  const gt = useGT();
  const disabled = model.readOnly;
  const removeLabel = gt("Remove {name}", {
    name: gt("Fill"),
  });
  const menu = disabled ? null : (
    <FillMenu
      fill={fill}
      bottom={bottom}
      onType={(kind) => {
        if (kind === "image") onPickImage();
        else onCommit(convertFill(fill, kind));
      }}
      onBlend={(blend) => onCommit({ ...fill, blend })}
    />
  );
  if (fill.kind === "solid")
    return (
      <ColorField
        value={fill.color}
        ariaLabel={gt("Fill")}
        disabled={disabled}
        frameRoot={() =>
          model.targets[0]
            ? model.editor.elementFor({ kind: "frame", frameId: model.targets[0].frame.id })
            : null
        }
        onPreview={(color) => onPreview({ ...fill, color })}
        onCommit={(color) => onCommit({ ...fill, color })}
        removeLabel={removeLabel}
        onRemove={onRemove}
        trailing={menu}
      />
    );
  return (
    <FillPopoverRow
      fill={fill}
      rendered={rendered}
      disabled={disabled}
      removeLabel={removeLabel}
      onRemove={onRemove}
      menu={menu}
    >
      {fill.kind === "gradient" ? (
        <GradientEditor
          model={model}
          gradient={fill.gradient}
          layout={fill.layout}
          onPreview={(gradient) => onPreview({ ...fill, gradient })}
          onCommit={(gradient) => onCommit({ ...fill, gradient })}
        />
      ) : fill.kind === "image" ? (
        <ImageEditor
          fill={fill}
          disabled={disabled}
          onFit={(fit) => onCommit({ ...fill, layout: IMAGE_FIT_LAYOUTS[fit] })}
          onReplace={onPickImage}
        />
      ) : null}
    </FillPopoverRow>
  );
}

function fillLabel(m: ReturnType<typeof useMessages>, fill: Fill): string {
  if (fill.kind === "gradient") return m(GRADIENT_TYPE_KEYS[fill.gradient.type]);
  if (fill.kind === "image") return m(msg("Image"));
  return m(msg("Custom"));
}

function fillDetail(fill: Fill): string {
  if (fill.kind === "gradient" && fill.gradient.type !== "radial")
    return `${Math.round(fill.gradient.angle)}°`;
  return "";
}

/** A gradient, image or unparsed fill: swatch and name open its editor. */
function FillPopoverRow({
  fill,
  rendered,
  disabled,
  removeLabel,
  onRemove,
  menu,
  children,
}: {
  fill: Fill;
  rendered: string | undefined;
  disabled: boolean;
  removeLabel: string;
  onRemove: () => void;
  menu: ReactNode;
  children: ReactNode;
}) {
  const gt = useGT();
  const m = useMessages();
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const label = fillLabel(m, fill);
  // The row names the gradient's type; its editor, which also picks the type, names the fill.
  const title = fill.kind === "other" ? label : m(FILL_KIND_KEYS[fill.kind]);
  const editable = fill.kind !== "other" && !disabled;
  return (
    <Popover
      open={open && editable}
      onOpenChange={(next, details) => {
        // Dragging the gradient's handles on the canvas keeps its editor open.
        const target =
          details.reason === "outside-press"
            ? details.event.target
            : details.reason === "focus-out"
              ? (details.event as FocusEvent).relatedTarget
              : null;
        if (!next && target instanceof Element && target.closest(`[${GRADIENT_HANDLES_ATTRIBUTE}]`))
          return details.cancel();
        setOpen(next);
      }}
    >
      <InspectorPropertyRow
        active={open}
        disabled={disabled}
        removeLabel={removeLabel}
        onRemove={onRemove}
      >
        <PopoverTrigger
          ref={triggerRef}
          disabled={!editable}
          aria-label={gt("Edit {name} fill", { name: label })}
          render={
            <button
              type="button"
              className="flex h-full min-w-0 flex-1 items-center gap-2 text-start outline-none"
            />
          }
        >
          <span
            aria-hidden
            className="size-4 shrink-0 rounded-sm bg-center inset-ring inset-ring-foreground/16"
            style={swatchStyle(fill, rendered)}
          />
          {fill.kind === "other" ? (
            <Tooltip>
              <TooltipTrigger render={<span className="min-w-0 flex-1 truncate" />}>
                {label}
              </TooltipTrigger>
              <TooltipPopup variant="code">{fill.value}</TooltipPopup>
            </Tooltip>
          ) : (
            <span className="min-w-0 flex-1 truncate">{label}</span>
          )}
          <span className="shrink-0 text-2xs text-muted-foreground tabular-nums">
            {fillDetail(fill)}
          </span>
        </PopoverTrigger>
        {menu}
      </InspectorPropertyRow>
      <PopoverPopup
        side="left"
        align="start"
        sideOffset={INSPECTOR_POPOVER_GAP}
        anchor={() => inspectorEdgeAnchor(triggerRef.current)}
        variant="solid"
      >
        <div className="flex w-64 flex-col gap-1.5">
          <PopoverTitle className="mb-0.5">{title}</PopoverTitle>
          {children}
        </div>
      </PopoverPopup>
    </Popover>
  );
}

const FILL_KIND_KEYS: Record<FillKind, string> = {
  solid: msg("Solid"),
  gradient: msg("Gradient"),
  image: msg("Image"),
};

/** The fill's type switch and, above the bottom fill, its blend mode. */
function FillMenu({
  fill,
  bottom,
  onType,
  onBlend,
}: {
  fill: Fill;
  bottom: boolean;
  onType: (kind: FillKind) => void;
  onBlend: (blend: string) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const kind = fill.kind === "other" ? "" : fill.kind;
  return (
    <Menu>
      <MenuTrigger
        render={
          <IconButton
            label={gt("Fill type and blending")}
            tooltip={gt("Fill type and blending")}
            size="icon-micro"
            variant="ghost-muted"
            className="shrink-0"
          >
            <ChevronDownIcon />
          </IconButton>
        }
      />
      <MenuPopup align="end">
        <MenuRadioGroup
          value={kind}
          onValueChange={(next) => {
            if (next === "solid" || next === "gradient" || next === "image") onType(next);
          }}
        >
          {(Object.keys(FILL_KIND_KEYS) as FillKind[]).map((option) => (
            <MenuRadioItem closeOnClick key={option} value={option}>
              {m(FILL_KIND_KEYS[option])}
            </MenuRadioItem>
          ))}
        </MenuRadioGroup>
        {bottom ? null : (
          <>
            <MenuSeparator />
            <MenuSub>
              <MenuSubTrigger>{gt("Blend mode")}</MenuSubTrigger>
              <MenuSubPopup>
                <MenuRadioGroup
                  value={fill.blend}
                  onValueChange={(next) => {
                    if (typeof next === "string") onBlend(next);
                  }}
                >
                  {BLEND_MODES.map(([value, key]) => (
                    <MenuRadioItem closeOnClick key={value} value={value}>
                      {m(key)}
                    </MenuRadioItem>
                  ))}
                </MenuRadioGroup>
              </MenuSubPopup>
            </MenuSub>
          </>
        )}
      </MenuPopup>
    </Menu>
  );
}

const sorted = (stops: readonly GradientStop[]) =>
  stops.toSorted((a, b) => a.position - b.position);

const GRADIENT_TYPE_KEYS: Record<GradientType, string> = {
  linear: msg("Linear"),
  radial: msg("Radial"),
  conic: msg("Conic"),
};

/** Background layouts that paint a gradient over the layer's whole box, as its handles assume. */
const isWholeBox = (layout: BackgroundLayout) =>
  /^auto( auto)?$/.test(layout.size.trim()) &&
  /^(0(%|px)? 0(%|px)?|left top)$/.test(layout.position.trim());

/**
 * The space after a stop's opacity, so the header's "Opacity" ends where the value does: the
 * colour field's end padding and border, its token button, and the row's remove button.
 */
const opacityHeaderEnd = (tokens: boolean, removable: boolean) =>
  7 + (tokens ? 28 : 0) + (removable ? 24 : 0);

function GradientEditor({
  model,
  gradient,
  layout,
  onPreview,
  onCommit,
}: {
  model: InspectorModel;
  gradient: Gradient;
  layout: BackgroundLayout;
  onPreview: (gradient: Gradient) => void;
  onCommit: (gradient: Gradient) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const disabled = model.readOnly;
  // While this editor is open, the canvas draws the gradient's handles on its one layer.
  const only = model.targets.length === 1 && !disabled ? model.targets[0]! : null;
  useCanvasGradientSession({
    item: only && isWholeBox(layout) ? only.item : null,
    gradient,
    preview: onPreview,
    commit: onCommit,
  });
  const { work } = useCanvasEditor();
  const removable = gradient.stops.length > 2;
  const withStop = (index: number, stop: GradientStop) =>
    gradient.stops.map((item, at) => (at === index ? stop : item));
  const frameRoot = () =>
    model.targets[0]
      ? model.editor.elementFor({ kind: "frame", frameId: model.targets[0].frame.id })
      : null;
  return (
    <>
      <InspectorRow label={gt("Type")}>
        <InspectorSelect<GradientType>
          ariaLabel={gt("Type")}
          value={gradient.type}
          disabled={disabled}
          options={(Object.keys(GRADIENT_TYPE_KEYS) as GradientType[]).map((value) => ({
            value,
            label: m(GRADIENT_TYPE_KEYS[value]),
          }))}
          onChange={(type) =>
            onCommit({
              ...gradient,
              type,
              shape: "",
              direction: null,
              angle: type === "radial" ? 0 : gradient.angle,
            })
          }
        />
        {gradient.type === "radial" ? null : (
          <InspectorNumberField
            label={<InspectorIcon icon={RotateCwIcon} small />}
            suffix="°"
            ariaLabel={gt("Angle")}
            value={gradient.angle}
            // Canvas handle drags land between whole degrees and percents; show them rounded.
            text={String(Math.round(gradient.angle))}
            unit="deg"
            disabled={disabled}
            onPreview={(angle) => onPreview({ ...gradient, angle, direction: null })}
            onCommit={(input) => {
              if (input.kind === "length")
                onCommit({ ...gradient, angle: input.value, direction: null });
            }}
          />
        )}
      </InspectorRow>
      <InspectorRow label={gt("Blend in")} columns={1}>
        <InspectorSelect<GradientInterpolation>
          ariaLabel={gt("Blend in")}
          value={gradient.interpolation}
          disabled={disabled}
          options={[
            // oxlint-disable-next-line t3code/no-untranslated-copy -- color space names stay English
            { value: "oklab", label: "OKLab" },
            { value: "oklch", label: "OKLCH" },
            { value: "srgb", label: "sRGB" },
          ]}
          onChange={(interpolation) => onCommit({ ...gradient, interpolation })}
        />
      </InspectorRow>
      <div className="flex flex-col gap-1.5 pt-1">
        {/* Each stop has two percentages; the header says which is which. */}
        <div
          aria-hidden
          className="flex h-4 min-w-0 items-end gap-1.5 text-2xs text-muted-foreground"
        >
          <span className="w-14 shrink-0 ps-1.5">{gt("Position")}</span>
          <span className="flex min-w-0 flex-1 items-center gap-2">
            <span className="min-w-0 flex-1 truncate ps-1.5">{gt("Color")}</span>
            <span
              className="shrink-0 text-end"
              style={{
                paddingInlineEnd: opacityHeaderEnd(colorTokensOf(work).length > 0, removable),
              }}
            >
              {gt("Opacity")}
            </span>
          </span>
        </div>
        {gradient.stops.map((stop, index) => (
          // Stops are positional, like the CSS list they come from.
          // oxlint-disable-next-line no-array-index-key
          <div key={index} className="flex min-w-0 items-center gap-1.5">
            <InspectorNumberField
              ariaLabel={gt("Color stop {number} position", { number: index + 1 })}
              suffix="%"
              unit="%"
              value={stop.position}
              text={String(Math.round(stop.position))}
              min={0}
              max={100}
              disabled={disabled}
              className="w-14 shrink-0"
              onPreview={(position) =>
                onPreview({ ...gradient, stops: withStop(index, { ...stop, position }) })
              }
              onCommit={(input) => {
                if (input.kind !== "length") return;
                const position = Math.min(100, Math.max(0, input.value));
                onCommit({
                  ...gradient,
                  stops: sorted(withStop(index, { ...stop, position })),
                });
              }}
            />
            <div className="min-w-0 flex-1">
              <ColorField
                value={stop.color}
                ariaLabel={gt("Color stop {number}", { number: index + 1 })}
                disabled={disabled}
                frameRoot={frameRoot}
                onPreview={(color) =>
                  onPreview({ ...gradient, stops: withStop(index, { ...stop, color }) })
                }
                onCommit={(color) =>
                  onCommit({ ...gradient, stops: withStop(index, { ...stop, color }) })
                }
                removeLabel={
                  removable ? gt("Remove color stop {number}", { number: index + 1 }) : undefined
                }
                onRemove={
                  removable
                    ? () =>
                        onCommit({
                          ...gradient,
                          stops: gradient.stops.filter((_, at) => at !== index),
                        })
                    : undefined
                }
              />
            </div>
          </div>
        ))}
      </div>
      {disabled ? null : (
        <div className="flex gap-1.5 pt-1">
          <Button
            variant="ghost"
            size="xs"
            className="flex-1"
            onClick={() => onCommit({ ...gradient, stops: addGradientStop(gradient.stops) })}
          >
            {gt("Add color")}
          </Button>
          <Button
            variant="ghost"
            size="xs"
            className="flex-1"
            disabled={gradient.stops.length < 3}
            onClick={() => onCommit({ ...gradient, stops: distributeStops(gradient.stops) })}
          >
            {gt("Spread evenly")}
          </Button>
        </div>
      )}
    </>
  );
}

function ImageEditor({
  fill,
  disabled,
  onFit,
  onReplace,
}: {
  fill: Extract<Fill, { kind: "image" }>;
  disabled: boolean;
  onFit: (fit: ImageFit) => void;
  onReplace: () => void;
}) {
  const gt = useGT();
  const fit = imageFitOf(fill.layout);
  return (
    <>
      <InspectorRow label={gt("Fit")} columns={1}>
        <InspectorSelect<ImageFit>
          ariaLabel={gt("Fit")}
          value={fit}
          mixed={fit === null}
          disabled={disabled}
          options={[
            { value: "cover", label: gt("Cover") },
            { value: "contain", label: gt("Contain") },
            { value: "tile", label: gt("Tile") },
          ]}
          onChange={onFit}
        />
      </InspectorRow>
      {disabled ? null : (
        <Button variant="ghost" size="xs" className="w-full" onClick={onReplace}>
          {gt("Choose another image…")}
        </Button>
      )}
    </>
  );
}
