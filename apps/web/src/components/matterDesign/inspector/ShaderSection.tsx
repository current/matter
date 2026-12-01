import {
  DESIGN_IMAGE_FILTER_TYPES,
  DESIGN_SHADER_FRAME,
  DESIGN_SHADER_SPEED,
  DESIGN_SHADER_TYPES,
  designShaderLabel,
  designShaderParamSpecs,
  normalizeDesignShaderParams,
  parseDesignShaderColor,
  readDesignShaderLayer,
  serializeDesignShaderParams,
  type DesignShaderLayer,
  type DesignShaderParamSpec,
  type DesignShaderParamValue,
  type DesignShaderType,
} from "@t3tools/shared/matterDesign/designCanvasShaders";
import { useGT } from "gt-react";
import { ImageIcon, PlusIcon, RotateCwIcon } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";

import { cn } from "~/lib/utils";
import { Popover, PopoverPopup, PopoverTitle, PopoverTrigger } from "../../ui/popover";
import { SelectButton } from "../../ui/select";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../../ui/tooltip";
import { IconButton } from "../ui/icon-button";
import { previewDesignShader, renderDesignShaderStill } from "../lib/designShaders";
import { ColorField } from "./ColorField";
import {
  InspectorCheckbox,
  InspectorIcon,
  InspectorNumberField,
  InspectorRow,
  InspectorSection,
  InspectorSelect,
  InspectorSubheader,
} from "./InspectorControls";
import {
  INSPECTOR_POPOVER_GAP,
  inspectorEdgeAnchor,
  inspectorRoomBeside,
  rowsBesideTrigger,
} from "./inspectorPopoverAnchor";
import { frameRootOf } from "./StyleSections";
import type { InspectorModel, InspectorTarget } from "./useInspectorModel";

/** Sizing params the section offers; origin and world size stay for agents and code. */
const SIZING_SHOWN = new Set(["fit", "scale", "rotation", "offsetX", "offsetY"]);
const THUMB = { width: 96, height: 64 } as const;
/** Picker tiles: whole rows scroll into view, so a row is never cut at either edge. */
const PICKER_ROW = 92;
const PICKER_GAP = 6;
/** The picker's height besides its rows: padding, title and the title's gap. */
const PICKER_CHROME = 60;
/** A caption longer than this gets the full row; shorter ones pair up two to a row. */
const HALF_CAPTION_MAX = 13;

/** "grainMixer" → "Grain mixer", "offsetX" → "Offset X": the package's param names. */
const paramLabel = (name: string) => {
  const words = name
    .replace(/([A-Z])/g, " $1")
    .toLowerCase()
    .replace(/ ([a-z])$/, (letter) => letter.toUpperCase());
  return words.charAt(0).toUpperCase() + words.slice(1);
};
const stepFor = (spec: { min: number; max: number }) => {
  const range = spec.max - spec.min;
  return range <= 2 ? 0.01 : range <= 20 ? 0.1 : 1;
};

/** A muted caption at the end of a field, as Layout's Gap field names itself. */
function FieldCaption({ children }: { children: ReactNode }) {
  return <span className="shrink-0 truncate text-muted-foreground">{children}</span>;
}

/** Filters that read an image's alpha (a logo's shape) rather than its colours. */
const SHAPE_FILTERS: ReadonlySet<DesignShaderType> = new Set(["heatmap"]);

/**
 * Neutral pictures for image filters' previews (they draw nothing without an image): a sky, a
 * sun and a hill with enough tonal range for dithering and halftones, or a solid shape on
 * transparency for filters that light up an alpha mask.
 */
const samplePictures = new Map<"photo" | "shape", string>();
function shaderSamplePicture(kind: "photo" | "shape"): string | null {
  const cached = samplePictures.get(kind);
  if (cached) return cached;
  const canvas = document.createElement("canvas");
  canvas.width = THUMB.width * 2;
  canvas.height = THUMB.height * 2;
  const context = canvas.getContext("2d");
  if (!context) return null;
  const { width, height } = canvas;
  if (kind === "shape") {
    context.fillStyle = "#000000";
    context.beginPath();
    context.arc(width * 0.42, height * 0.5, height * 0.3, 0, Math.PI * 2);
    context.arc(width * 0.6, height * 0.42, height * 0.22, 0, Math.PI * 2);
    context.fill();
  } else {
    const sky = context.createLinearGradient(0, 0, 0, height);
    sky.addColorStop(0, "#2f5d9e");
    sky.addColorStop(0.7, "#f2b27a");
    context.fillStyle = sky;
    context.fillRect(0, 0, width, height);
    context.fillStyle = "#fff1c9";
    context.beginPath();
    context.arc(width * 0.66, height * 0.5, height * 0.2, 0, Math.PI * 2);
    context.fill();
    context.fillStyle = "#1f2a33";
    context.beginPath();
    context.moveTo(0, height);
    context.quadraticCurveTo(width * 0.3, height * 0.45, width * 0.62, height * 0.78);
    context.quadraticCurveTo(width * 0.85, height * 0.62, width, height * 0.7);
    context.lineTo(width, height);
    context.fill();
  }
  const url = canvas.toDataURL("image/png");
  samplePictures.set(kind, url);
  return url;
}

/** A still of a shader type with its default params, rendered once per session. */
function useShaderThumbnail(type: DesignShaderType): string | null {
  const [url, setUrl] = useState<string | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- renders the thumbnail through WebGL off screen, outside React
  useEffect(() => {
    let current: string | null = null;
    let live = true;
    const filter = DESIGN_IMAGE_FILTER_TYPES.has(type);
    void renderDesignShaderStill(
      {
        layer: {
          type,
          params: filter ? { image: "matter-asset:sample" } : {},
          speed: 0,
          frame: 0,
        },
        assetUrl: () =>
          filter ? shaderSamplePicture(SHAPE_FILTERS.has(type) ? "shape" : "photo") : null,
      },
      THUMB.width,
      THUMB.height,
      Math.min(2, Math.max(1, window.devicePixelRatio)),
    ).then((blob) => {
      if (!live || !blob) return;
      current = URL.createObjectURL(blob);
      setUrl(current);
    });
    return () => {
      live = false;
      if (current) URL.revokeObjectURL(current);
    };
  }, [type]);
  return url;
}

function ShaderThumbnail({ type, className }: { type: DesignShaderType; className?: string }) {
  const url = useShaderThumbnail(type);
  return (
    <span
      aria-hidden
      className={cn(
        "block shrink-0 rounded-sm bg-muted bg-cover bg-center ring-1 ring-foreground/8 ring-inset",
        className,
      )}
      style={url ? { backgroundImage: `url("${url}")` } : undefined}
    />
  );
}

function ShaderTypePicker({
  value,
  disabled,
  onChange,
}: {
  value: DesignShaderType;
  disabled: boolean;
  onChange: (type: DesignShaderType) => void;
}) {
  const gt = useGT();
  const [open, setOpen] = useState(false);
  const [placement, setPlacement] = useState({ align: "start" as "start" | "end", rows: 4 });
  // Opening focuses the current type, which also scrolls it into the grid's view.
  const current = useRef<HTMLButtonElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        // Sized to the room beside the trigger, so a low trigger never pushes it over the title bar.
        if (next)
          setPlacement(
            rowsBesideTrigger(inspectorRoomBeside(triggerRef.current), {
              row: PICKER_ROW,
              gap: PICKER_GAP,
              chrome: PICKER_CHROME,
              min: 2,
              max: 4,
            }),
          );
        setOpen(next);
      }}
    >
      <PopoverTrigger
        ref={triggerRef}
        disabled={disabled}
        render={
          <SelectButton size="xs" className="w-full min-w-0" aria-label={gt("Shader type")} />
        }
      >
        <span className="flex min-w-0 items-center gap-1.5">
          <ShaderThumbnail type={value} className="h-3.5 w-5" />
          <span className="min-w-0 truncate">{designShaderLabel(value)}</span>
        </span>
      </PopoverTrigger>
      <PopoverPopup
        side="left"
        align={placement.align}
        sideOffset={INSPECTOR_POPOVER_GAP}
        anchor={() => inspectorEdgeAnchor(triggerRef.current)}
        initialFocus={current}
        variant="solid"
      >
        <div className="flex w-80 flex-col gap-2">
          <PopoverTitle>{gt("Shader type")}</PopoverTitle>
          <div
            role="listbox"
            aria-label={gt("Shader type")}
            // The scrollbar runs in the popup's end padding, clear of the last column's tiles.
            className="-me-3 grid snap-y snap-mandatory grid-cols-3 overflow-y-auto pe-3"
            style={{
              gap: PICKER_GAP,
              gridAutoRows: PICKER_ROW,
              maxHeight: placement.rows * PICKER_ROW + (placement.rows - 1) * PICKER_GAP,
            }}
          >
            {DESIGN_SHADER_TYPES.map((type) => {
              const needsImage = DESIGN_IMAGE_FILTER_TYPES.has(type);
              return (
                <button
                  key={type}
                  type="button"
                  role="option"
                  aria-selected={type === value}
                  data-shader-type={type}
                  ref={type === value ? current : undefined}
                  className={cn(
                    "relative flex min-w-0 snap-start flex-col gap-1.5 rounded-md p-1 text-start text-2xs text-muted-foreground outline-none transition-colors hover:bg-accent hover:text-foreground focus-visible:ring-1 focus-visible:ring-ring focus-visible:ring-inset",
                    type === value && "bg-accent text-foreground",
                  )}
                  onClick={() => {
                    setOpen(false);
                    if (type !== value) onChange(type);
                  }}
                >
                  <span className="relative block">
                    <ShaderThumbnail type={type} className="h-16 w-full" />
                    {needsImage ? (
                      <Tooltip>
                        <TooltipTrigger
                          render={
                            <span className="absolute end-1 bottom-1 flex size-4 items-center justify-center rounded-sm bg-background/88 text-foreground shadow-xs/5" />
                          }
                        >
                          <ImageIcon aria-hidden className="size-2.5" strokeWidth={2} />
                        </TooltipTrigger>
                        <TooltipPopup>{gt("Filters an image")}</TooltipPopup>
                      </Tooltip>
                    ) : null}
                  </span>
                  <span className="min-w-0 truncate px-0.5">
                    {designShaderLabel(type)}
                    {needsImage ? <span className="sr-only">{gt(", needs an image")}</span> : null}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      </PopoverPopup>
    </Popover>
  );
}

type ParamPatch = Record<string, DesignShaderParamValue | null>;

/** One param's control: a cell of the two-column grid (half or full width) or a block of rows. */
type ParamControl =
  | { key: string; kind: "cell"; wide: boolean; node: ReactNode }
  | { key: string; kind: "block"; node: ReactNode };

const ROTATION_PARAM = "rotation";

function paramControl({
  name,
  spec,
  value,
  model,
  images,
  gt,
  onPreview,
  onCommit,
}: {
  name: string;
  spec: DesignShaderParamSpec;
  value: DesignShaderParamValue | undefined;
  model: InspectorModel;
  images: ReadonlyArray<{ id: string; name: string }>;
  gt: ReturnType<typeof useGT>;
  onPreview: (patch: ParamPatch) => void;
  onCommit: (patch: ParamPatch) => void;
}): ParamControl {
  const label = paramLabel(name);
  const disabled = model.readOnly;
  const wide = label.length > HALF_CAPTION_MAX;
  switch (spec.kind) {
    case "number": {
      const rotation = name === ROTATION_PARAM;
      return {
        key: name,
        kind: "cell",
        wide: !rotation && wide,
        node: (
          <InspectorNumberField
            // Rotation reads as Layout's own rotation field; the rest name themselves at the end.
            {...(rotation
              ? { label: <InspectorIcon icon={RotateCwIcon} small />, labelTooltip: label }
              : {})}
            suffix={rotation ? "°" : <FieldCaption>{label}</FieldCaption>}
            ariaLabel={label}
            value={typeof value === "number" ? value : spec.default}
            unit=""
            min={spec.min}
            max={spec.max}
            step={stepFor(spec)}
            disabled={disabled}
            onPreview={(next) => onPreview({ [name]: next })}
            onCommit={(input) => {
              if (input.kind === "length") onCommit({ [name]: input.value });
            }}
          />
        ),
      };
    }
    case "color":
    case "colors": {
      const colors =
        spec.kind === "colors"
          ? Array.isArray(value)
            ? value
            : spec.default
          : [typeof value === "string" ? value : spec.default];
      const write = (next: readonly string[]) =>
        spec.kind === "colors" ? { [name]: [...next] } : { [name]: next[0] ?? spec.default };
      const at = (index: number, color: string) =>
        colors.map((item, position) => (position === index ? color : item));
      return {
        key: name,
        kind: "block",
        node: (
          <div className="flex flex-col gap-1.5">
            <InspectorSubheader title={label}>
              {spec.kind === "colors" && colors.length < spec.max && !disabled ? (
                <IconButton
                  label={gt("Add color")}
                  tooltip={gt("Add color")}
                  className="-me-1"
                  onClick={() => onCommit(write([...colors, colors.at(-1) ?? "#ffffff"]))}
                >
                  <PlusIcon />
                </IconButton>
              ) : null}
            </InspectorSubheader>
            {colors.map((color, index) => (
              <ColorField
                // oxlint-disable-next-line react/no-array-index-key -- stops are positional; equal colours may repeat
                key={index}
                value={color}
                ariaLabel={
                  spec.kind === "colors"
                    ? gt("{name} {index}", { name: label, index: index + 1 })
                    : label
                }
                tokens={false}
                disabled={disabled}
                frameRoot={frameRootOf(model)}
                onPreview={(next) => {
                  const parsed = parseDesignShaderColor(next);
                  if (parsed) onPreview(write(at(index, parsed)));
                }}
                onCommit={(next) => {
                  const parsed = parseDesignShaderColor(next);
                  if (parsed) onCommit(write(at(index, parsed)));
                }}
                removeLabel={spec.kind === "colors" ? gt("Remove color") : undefined}
                onRemove={
                  spec.kind === "colors" && colors.length > 1
                    ? () => onCommit(write(colors.filter((_, position) => position !== index)))
                    : undefined
                }
              />
            ))}
          </div>
        ),
      };
    }
    case "enum":
      return {
        key: name,
        kind: "cell",
        wide,
        node: (
          <InspectorSelect
            ariaLabel={label}
            caption={label}
            value={typeof value === "string" ? value : spec.default}
            options={spec.options.map((option) => ({ value: option, label: paramLabel(option) }))}
            disabled={disabled}
            onChange={(next) => onCommit({ [name]: next })}
          />
        ),
      };
    case "boolean":
      return {
        key: name,
        kind: "block",
        node: (
          <InspectorCheckbox
            label={label}
            checked={typeof value === "boolean" ? value : spec.default}
            disabled={disabled}
            onChange={(next) => onCommit({ [name]: next })}
          />
        ),
      };
    case "image":
      return {
        key: name,
        kind: "cell",
        wide: true,
        node: (
          <InspectorSelect
            ariaLabel={label}
            caption={label}
            value={typeof value === "string" ? value : ""}
            options={[
              { value: "", label: gt("None", { $context: "no image chosen" }) },
              ...images.map((image) => ({ value: `matter-asset:${image.id}`, label: image.name })),
            ]}
            disabled={disabled}
            onChange={(next) => onCommit({ [name]: next || null })}
          />
        ),
      };
  }
}

/**
 * Params in catalog order: cells share a two-column grid (a short one fills the hole a wide one
 * would leave), and colour groups and checkboxes break it.
 */
function ParamControls({ controls }: { controls: readonly ParamControl[] }) {
  const runs: Array<ParamControl | ParamControl[]> = [];
  for (const control of controls) {
    const last = runs.at(-1);
    if (control.kind === "cell" && Array.isArray(last)) last.push(control);
    else runs.push(control.kind === "cell" ? [control] : control);
  }
  return runs.map((run) =>
    Array.isArray(run) ? (
      <div key={run[0]!.key} className="grid grid-flow-row-dense grid-cols-2 gap-2">
        {run.map((control) => (
          <div
            key={control.key}
            className={cn(
              "flex min-w-0 flex-col",
              control.kind === "cell" && control.wide && "col-span-2",
            )}
          >
            {control.node}
          </div>
        ))}
      </div>
    ) : (
      <div key={run.key} className="min-w-0">
        {run.node}
      </div>
    ),
  );
}

function shaderTarget(model: InspectorModel): InspectorTarget | null {
  const [first] = model.targets;
  if (!first || model.targets.length > 1 || first.item.kind !== "layer") return null;
  return first.element.localName === "matter-shader" ? first : null;
}

/** Sizing in reading order: how it fits, then where it sits, then its turn. */
const SIZING_ORDER = ["fit", "scale", "offsetX", "offsetY", "rotation"];

/**
 * The selected shader layer: its type (picked from still previews), speed, still frame and
 * every param the package takes, previewed live while scrubbing and saved as one edit.
 */
export function ShaderSection({ model }: { model: InspectorModel }) {
  const gt = useGT();
  const target = shaderTarget(model);
  if (!target || target.item.kind !== "layer") return null;
  const { frameId, layerId } = target.item;
  const node = model.editor.layers(frameId)?.nodes.get(layerId);
  const layer = node?.type === "element" ? readDesignShaderLayer(node.attributes) : null;
  if (!layer) return null;
  const element = target.element as HTMLElement;
  const images = (model.editor.work.assets ?? []).filter((asset) =>
    asset.mimeType.startsWith("image/"),
  );
  const write = (attributes: Record<string, string | null>) =>
    void model.editor.run({
      kind: "edit",
      frameId,
      operations: [{ type: "set_attributes", nodeId: layerId, attributes }],
    });
  const merged = (patch: ParamPatch) => {
    const next: Record<string, DesignShaderParamValue> = { ...layer.params };
    for (const [key, value] of Object.entries(patch))
      if (value === null) delete next[key];
      else next[key] = value;
    return normalizeDesignShaderParams(layer.type, next).params;
  };
  const preview = (next: Partial<DesignShaderLayer>) =>
    previewDesignShader(element, { ...layer, ...next });
  const commitParams = (patch: ParamPatch) => {
    const params = merged(patch);
    write({ params: Object.keys(params).length > 0 ? serializeDesignShaderParams(params) : null });
  };
  const changeType = (type: DesignShaderType) => {
    // Params the new type shares (colours, sizing) carry over; the rest are dropped.
    const params = normalizeDesignShaderParams(type, layer.params).params;
    write({
      type,
      params: Object.keys(params).length > 0 ? serializeDesignShaderParams(params) : null,
    });
  };
  const specs = designShaderParamSpecs(layer.type);
  const own = specs.filter(([name]) => !SIZING_SHOWN.has(name) && !/^(?:origin|world)/.test(name));
  const sizing = specs
    .filter(([name]) => SIZING_SHOWN.has(name))
    .toSorted(([a], [b]) => SIZING_ORDER.indexOf(a) - SIZING_ORDER.indexOf(b));
  const control = ([name, spec]: readonly [string, DesignShaderParamSpec]) =>
    paramControl({
      name,
      spec,
      value: layer.params[name],
      model,
      images,
      gt,
      onPreview: (patch) => preview({ params: merged(patch) }),
      onCommit: commitParams,
    });
  return (
    <InspectorSection title={gt("Shader")} disabled={model.readOnly}>
      <ShaderTypePicker value={layer.type} disabled={model.readOnly} onChange={changeType} />
      <InspectorRow>
        <InspectorNumberField
          suffix={<FieldCaption>{gt("Speed")}</FieldCaption>}
          ariaLabel={gt("Speed")}
          value={layer.speed}
          unit=""
          min={DESIGN_SHADER_SPEED.min}
          max={DESIGN_SHADER_SPEED.max}
          step={0.05}
          disabled={model.readOnly}
          onPreview={(speed) => preview({ speed })}
          onCommit={(input) => {
            if (input.kind === "length") write({ speed: String(input.value) });
          }}
        />
        <InspectorNumberField
          suffix={
            <FieldCaption>
              {gt("Frame", { $context: "the animation moment a shader still shows" })}
            </FieldCaption>
          }
          ariaLabel={gt("Still frame")}
          value={layer.frame}
          text={gt("{ms} ms", { ms: layer.frame })}
          unit=""
          min={DESIGN_SHADER_FRAME.min}
          max={DESIGN_SHADER_FRAME.max}
          step={100}
          disabled={model.readOnly}
          onPreview={(frame) => preview({ frame })}
          onCommit={(input) => {
            if (input.kind === "length") write({ frame: String(Math.round(input.value)) });
          }}
        />
      </InspectorRow>
      <ParamControls controls={own.map(control)} />
      {sizing.length > 0 ? (
        <div className="flex flex-col gap-1.5 pt-1">
          <InspectorSubheader title={gt("Sizing")} />
          <ParamControls controls={sizing.map(control)} />
        </div>
      ) : null}
    </InspectorSection>
  );
}
