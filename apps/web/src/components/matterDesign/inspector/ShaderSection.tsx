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
import { ImageIcon, PlusIcon } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";

import { cn } from "~/lib/utils";
import { Popover, PopoverPopup, PopoverTitle, PopoverTrigger } from "../../ui/popover";
import { SelectButton } from "../../ui/select";
import { IconButton } from "../ui/icon-button";
import { previewDesignShader, renderDesignShaderStill } from "../lib/designShaders";
import { ColorField } from "./ColorField";
import {
  FieldLetter,
  InspectorCheckbox,
  InspectorNumberField,
  InspectorSection,
  InspectorSelect,
  InspectorSubheader,
} from "./InspectorControls";
import { frameRootOf } from "./StyleSections";
import type { InspectorModel, InspectorTarget } from "./useInspectorModel";

/** Sizing params the section offers; origin and world size stay for agents and code. */
const SIZING_SHOWN = new Set(["fit", "scale", "rotation", "offsetX", "offsetY"]);
const THUMB = { width: 72, height: 48 } as const;

/** "grainMixer" → "Grain mixer", "offsetX" → "Offset X": the package's param names. */
const paramLabel = (name: string) => {
  const words = name
    .replace(/([A-Z])/g, " $1")
    .toLowerCase()
    .replace(/ ([a-z])$/, (letter) => letter.toUpperCase());
  return words.charAt(0).toUpperCase() + words.slice(1);
};
/** Units the package's params carry; a suffix is also the field's scrub handle. */
const PARAM_SUFFIX: Partial<Record<string, string>> = { rotation: "°" };
const SPEED_SUFFIX = "×";
const stepFor = (spec: { min: number; max: number }) => {
  const range = spec.max - spec.min;
  return range <= 2 ? 0.01 : range <= 20 ? 0.1 : 1;
};

/**
 * A labelled row with a wider label column than `InspectorRow`: shader params carry the
 * package's names ("Grain overlay"), and the column stays aligned across the section.
 */
function ParamRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex min-w-0 items-center gap-2">
      <span className="w-24 shrink-0 truncate text-xs text-muted-foreground">{label}</span>
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}

/** A still of a shader type with its default params, rendered once per session. */
function useShaderThumbnail(type: DesignShaderType): string | null {
  const [url, setUrl] = useState<string | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- renders the thumbnail through WebGL off screen, outside React
  useEffect(() => {
    let current: string | null = null;
    let live = true;
    void renderDesignShaderStill(
      { layer: { type, params: {}, speed: 0, frame: 0 }, assetUrl: () => null },
      THUMB.width,
      THUMB.height,
      1,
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
      className={cn("block shrink-0 rounded-sm bg-muted bg-cover bg-center", className)}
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
  // Opening focuses the current type, which also scrolls it into the grid's view.
  const current = useRef<HTMLButtonElement>(null);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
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
      <PopoverPopup side="left" align="start" sideOffset={12} initialFocus={current}>
        <div className="flex w-72 flex-col gap-2">
          <PopoverTitle>{gt("Shader type")}</PopoverTitle>
          <div
            role="listbox"
            aria-label={gt("Shader type")}
            className="grid max-h-80 grid-cols-3 gap-1.5 overflow-y-auto"
          >
            {DESIGN_SHADER_TYPES.map((type) => (
              <button
                key={type}
                type="button"
                role="option"
                aria-selected={type === value}
                data-shader-type={type}
                ref={type === value ? current : undefined}
                className={cn(
                  "flex min-w-0 flex-col gap-1 rounded-md p-1 text-start text-2xs text-muted-foreground outline-none transition-colors hover:bg-accent hover:text-foreground focus-visible:ring-1 focus-visible:ring-ring focus-visible:ring-inset",
                  type === value && "bg-accent text-foreground",
                )}
                onClick={() => {
                  setOpen(false);
                  if (type !== value) onChange(type);
                }}
              >
                <ShaderThumbnail type={type} className="aspect-3/2 w-full" />
                <span className="flex min-w-0 items-center gap-1">
                  <span className="min-w-0 truncate">{designShaderLabel(type)}</span>
                  {DESIGN_IMAGE_FILTER_TYPES.has(type) ? (
                    <ImageIcon
                      role="img"
                      aria-label={gt("Needs an image")}
                      className="size-3 shrink-0 opacity-70"
                    />
                  ) : null}
                </span>
              </button>
            ))}
          </div>
        </div>
      </PopoverPopup>
    </Popover>
  );
}

type ParamPatch = Record<string, DesignShaderParamValue | null>;

function NumberParam({
  name,
  spec,
  value,
  label,
  disabled,
  onPreview,
  onCommit,
}: {
  name: string;
  spec: Extract<DesignShaderParamSpec, { kind: "number" }>;
  value: DesignShaderParamValue | undefined;
  /** A letter inside the field ("X"), which scrubs. */
  label?: ReactNode;
  disabled: boolean;
  onPreview: (patch: ParamPatch) => void;
  onCommit: (patch: ParamPatch) => void;
}) {
  return (
    <InspectorNumberField
      label={label}
      ariaLabel={paramLabel(name)}
      value={typeof value === "number" ? value : spec.default}
      unit=""
      suffix={PARAM_SUFFIX[name]}
      min={spec.min}
      max={spec.max}
      step={stepFor(spec)}
      disabled={disabled}
      onPreview={(next) => onPreview({ [name]: next })}
      onCommit={(input) => {
        if (input.kind === "length") onCommit({ [name]: input.value });
      }}
    />
  );
}

function ParamField({
  name,
  spec,
  value,
  model,
  images,
  onPreview,
  onCommit,
}: {
  name: string;
  spec: DesignShaderParamSpec;
  value: DesignShaderParamValue | undefined;
  model: InspectorModel;
  images: ReadonlyArray<{ id: string; name: string }>;
  onPreview: (patch: ParamPatch) => void;
  onCommit: (patch: ParamPatch) => void;
}) {
  const gt = useGT();
  const label = paramLabel(name);
  const disabled = model.readOnly;
  switch (spec.kind) {
    case "number":
      return (
        <ParamRow label={label}>
          <NumberParam
            name={name}
            spec={spec}
            value={value}
            disabled={disabled}
            onPreview={onPreview}
            onCommit={onCommit}
          />
        </ParamRow>
      );
    case "color": {
      const color = typeof value === "string" ? value : spec.default;
      return (
        <ParamRow label={label}>
          <ColorField
            value={color}
            ariaLabel={label}
            tokens={false}
            disabled={disabled}
            frameRoot={frameRootOf(model)}
            onPreview={(next) => {
              const parsed = parseDesignShaderColor(next);
              if (parsed) onPreview({ [name]: parsed });
            }}
            onCommit={(next) => {
              const parsed = parseDesignShaderColor(next);
              if (parsed) onCommit({ [name]: parsed });
            }}
          />
        </ParamRow>
      );
    }
    case "colors": {
      const colors = Array.isArray(value) ? value : spec.default;
      const at = (index: number, color: string) =>
        colors.map((item, position) => (position === index ? color : item));
      return (
        <div className="flex flex-col gap-1.5">
          <InspectorSubheader title={label}>
            {colors.length < spec.max && !disabled ? (
              <IconButton
                label={gt("Add color")}
                tooltip={gt("Add color")}
                className="-me-1"
                onClick={() => onCommit({ [name]: [...colors, colors.at(-1) ?? "#ffffff"] })}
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
              ariaLabel={gt("{name} {index}", { name: label, index: index + 1 })}
              tokens={false}
              disabled={disabled}
              frameRoot={frameRootOf(model)}
              onPreview={(next) => {
                const parsed = parseDesignShaderColor(next);
                if (parsed) onPreview({ [name]: at(index, parsed) });
              }}
              onCommit={(next) => {
                const parsed = parseDesignShaderColor(next);
                if (parsed) onCommit({ [name]: at(index, parsed) });
              }}
              removeLabel={gt("Remove color")}
              onRemove={
                colors.length > 1
                  ? () => onCommit({ [name]: colors.filter((_, position) => position !== index) })
                  : undefined
              }
            />
          ))}
        </div>
      );
    }
    case "enum":
      return (
        <ParamRow label={label}>
          <InspectorSelect
            ariaLabel={label}
            value={typeof value === "string" ? value : spec.default}
            options={spec.options.map((option) => ({ value: option, label: paramLabel(option) }))}
            disabled={disabled}
            onChange={(next) => onCommit({ [name]: next })}
          />
        </ParamRow>
      );
    case "boolean":
      return (
        <InspectorCheckbox
          label={label}
          checked={typeof value === "boolean" ? value : spec.default}
          disabled={disabled}
          onChange={(next) => onCommit({ [name]: next })}
        />
      );
    case "image":
      return (
        <ParamRow label={label}>
          <InspectorSelect
            ariaLabel={label}
            value={typeof value === "string" ? value : ""}
            options={[
              { value: "", label: gt("None", { $context: "no image chosen" }) },
              ...images.map((image) => ({ value: `matter-asset:${image.id}`, label: image.name })),
            ]}
            disabled={disabled}
            onChange={(next) => onCommit({ [name]: next || null })}
          />
        </ParamRow>
      );
  }
}

function shaderTarget(model: InspectorModel): InspectorTarget | null {
  const [first] = model.targets;
  if (!first || model.targets.length > 1 || first.item.kind !== "layer") return null;
  return first.element.localName === "matter-shader" ? first : null;
}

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
  const sizing = specs.filter(([name]) => SIZING_SHOWN.has(name));
  const offsets = (["offsetX", "offsetY"] as const).flatMap((name) => {
    const spec = sizing.find(([candidate]) => candidate === name)?.[1];
    return spec?.kind === "number" ? [{ name, spec }] : [];
  });
  const field = ([name, spec]: readonly [string, DesignShaderParamSpec]) => (
    <ParamField
      key={name}
      name={name}
      spec={spec}
      value={layer.params[name]}
      model={model}
      images={images}
      onPreview={(patch) => preview({ params: merged(patch) })}
      onCommit={commitParams}
    />
  );
  return (
    <InspectorSection title={gt("Shader")} disabled={model.readOnly}>
      <ParamRow label={gt("Type", { $context: "the kind of shader a layer draws" })}>
        <ShaderTypePicker value={layer.type} disabled={model.readOnly} onChange={changeType} />
      </ParamRow>
      <ParamRow label={gt("Speed")}>
        <InspectorNumberField
          ariaLabel={gt("Speed")}
          value={layer.speed}
          unit=""
          suffix={SPEED_SUFFIX}
          min={DESIGN_SHADER_SPEED.min}
          max={DESIGN_SHADER_SPEED.max}
          step={0.05}
          disabled={model.readOnly}
          onPreview={(speed) => preview({ speed })}
          onCommit={(input) => {
            if (input.kind === "length") write({ speed: String(input.value) });
          }}
        />
      </ParamRow>
      <ParamRow label={gt("Frame", { $context: "the animation moment a shader still shows" })}>
        <InspectorNumberField
          ariaLabel={gt("Still frame")}
          value={layer.frame}
          unit=""
          suffix={gt("ms")}
          min={DESIGN_SHADER_FRAME.min}
          max={DESIGN_SHADER_FRAME.max}
          step={100}
          disabled={model.readOnly}
          onPreview={(frame) => preview({ frame })}
          onCommit={(input) => {
            if (input.kind === "length") write({ frame: String(Math.round(input.value)) });
          }}
        />
      </ParamRow>
      {own.map(field)}
      <InspectorSubheader title={gt("Sizing")} />
      {sizing.filter(([name]) => offsets.length < 2 || !name.startsWith("offset")).map(field)}
      {offsets.length === 2 ? (
        <ParamRow label={gt("Offset", { $context: "a shader's shift inside its layer" })}>
          <div className="grid grid-cols-2 gap-2">
            {offsets.map(({ name, spec }) => (
              <NumberParam
                key={name}
                name={name}
                spec={spec}
                value={layer.params[name]}
                label={<FieldLetter>{name === "offsetX" ? gt("X") : gt("Y")}</FieldLetter>}
                disabled={model.readOnly}
                onPreview={(patch) => preview({ params: merged(patch) })}
                onCommit={commitParams}
              />
            ))}
          </div>
        </ParamRow>
      ) : null}
    </InspectorSection>
  );
}
