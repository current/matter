import { Slider as SliderPrimitive } from "@base-ui/react/slider";
import type { CanvasAsset, CanvasWork } from "@t3tools/contracts";
import { designFontFamily } from "@t3tools/shared/matterDesign/designCanvasLayers";
import {
  bytesSource,
  mergeFontFileInfo,
  readFontFileInfo,
  type FontAxis,
  type FontFileInfo,
} from "@t3tools/shared/matterDesign/fontFileInfo";
import { msg, useGT, useMessages } from "gt-react";
import { useState, type ReactNode } from "react";

import { Checkbox } from "../../ui/checkbox";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../../ui/tooltip";
import { loadCanvasAssets } from "../canvasAssets";
import { useCanvasQuery } from "../canvasWorkCache";
import { DisclosureChevron } from "../ui/DisclosureRegion";
import {
  availableFeatures,
  featureOn,
  formatFeatureSettings,
  formatVariationSettings,
  parseFeatureSettings,
  parseVariationSettings,
  withFeature,
} from "./fontFeatures";
import { InspectorExpand, InspectorNumberField } from "./InspectorControls";
import {
  clamp,
  formatNumber,
  isMixed,
  mergeValues,
  single,
  type MaybeMixed,
  type StylePatch,
} from "./inspectorValues";
import { localFontFileInfo, localFontsLoaded } from "./localFonts";
import type { InspectorModel, InspectorTarget } from "./useInspectorModel";

type SettingsProperty = "font-feature-settings" | "font-variation-settings";

const FEATURE_KEYS: Readonly<Record<string, { short: string; full: string }>> = {
  kern: { short: msg("Kerning"), full: msg("Kerning") },
  liga: { short: msg("Ligatures"), full: msg("Standard ligatures") },
  dlig: { short: msg("Rare ligatures"), full: msg("Discretionary ligatures") },
  tnum: { short: msg("Tabular"), full: msg("Tabular figures") },
  onum: { short: msg("Oldstyle"), full: msg("Oldstyle figures") },
  lnum: { short: msg("Lining"), full: msg("Lining figures") },
  smcp: { short: msg("Small caps"), full: msg("Small capitals") },
  c2sc: { short: msg("Caps to small"), full: msg("Capitals to small capitals") },
  frac: { short: msg("Fractions"), full: msg("Fractions") },
  zero: { short: msg("Slashed zero"), full: msg("Slashed zero") },
  case: { short: msg("Case forms"), full: msg("Case-sensitive forms") },
};

const AXIS_KEYS: Readonly<Record<string, string>> = {
  wdth: msg("Width"),
  slnt: msg("Slant"),
  ital: msg("Italic"),
  opsz: msg("Optical size"),
};

/** The family's canvas faces, upright Latin first. */
function familyFaces(work: CanvasWork, family: string): CanvasAsset[] {
  const wanted = family.toLowerCase();
  const rank = (asset: CanvasAsset) =>
    (asset.font?.style === "italic" ? 2 : 0) +
    (asset.font?.unicodeRange && !/U\+0+-/i.test(asset.font.unicodeRange) ? 1 : 0);
  return (work.assets ?? [])
    .filter(
      (asset) =>
        asset.mimeType === "font/woff2" && designFontFamily(asset).toLowerCase() === wanted,
    )
    .toSorted((a, b) => rank(a) - rank(b));
}

/** What the server read from each face when it installed it; null if any face predates that. */
function recordedInfo(faces: readonly CanvasAsset[]): FontFileInfo | null {
  const infos: FontFileInfo[] = [];
  for (const { font } of faces) {
    if (!font?.features || !font.axes) return null;
    infos.push({
      features: new Set(font.features),
      axes: font.axes.map((axis) => ({ ...axis, name: axis.name ?? null })),
    });
  }
  return mergeFontFileInfo(infos);
}

const base64Bytes = (data: string) => Uint8Array.from(atob(data), (char) => char.charCodeAt(0));

/**
 * The font's features and axes: as recorded on its canvas files, else read from them (at most
 * two faces; they rarely differ), else from this computer's copy; null when unknown.
 */
function useFontFileInfo(work: CanvasWork, family: string | null): FontFileInfo | null {
  const faces = family ? familyFaces(work, family) : [];
  const recorded = faces.length > 0 ? recordedInfo(faces) : null;
  const read = faces.slice(0, 2);
  const query = useCanvasQuery(
    [
      "font-file-info",
      work.id,
      family?.toLowerCase(),
      read.map((face) => face.sha256),
      localFontsLoaded(),
    ],
    async (api) => {
      if (!family) return null;
      if (read.length === 0) return localFontFileInfo(family);
      const loaded = await loadCanvasAssets(work.id, read, api);
      const infos = await Promise.all(
        loaded.map((asset) => readFontFileInfo(bytesSource(base64Bytes(asset.data)))),
      );
      return mergeFontFileInfo(infos.filter((info) => info !== null));
    },
    { live: false, enabled: family !== null && recorded === null },
  );
  return recorded ?? query.data ?? null;
}

const computedOf = (target: InspectorTarget, property: SettingsProperty) =>
  getComputedStyle(target.element).getPropertyValue(property);

/**
 * The declaration for new settings. Empty settings remove it, unless the layer would then
 * inherit settings of its parent's; `normal` stops that.
 */
function settingsPatch(
  target: InspectorTarget,
  property: SettingsProperty,
  value: string | null,
): StylePatch {
  if (value !== null) return { [property]: value };
  const parent = target.element.parentElement;
  const inherited = parent ? getComputedStyle(parent).getPropertyValue(property).trim() : "";
  return { [property]: inherited === "" || inherited === "normal" ? null : "normal" };
}

/** Variable axes and OpenType features of the text's font, below the Text section's fields. */
export function FontDetails({
  model,
  targets,
  work,
  family,
}: {
  model: InspectorModel;
  targets: readonly InspectorTarget[];
  work: CanvasWork;
  /** The one family the targets share; null when mixed or unknown. */
  family: string | null;
}) {
  const info = useFontFileInfo(work, family);
  const axes = info?.axes.filter((axis) => axis.tag !== "wght") ?? [];
  return (
    <>
      {axes.length > 0 ? <AxesGroup model={model} targets={targets} axes={axes} /> : null}
      <FeaturesGroup model={model} targets={targets} features={info?.features ?? null} />
    </>
  );
}

function DetailsGroup({
  title,
  detail,
  defaultOpen,
  children,
}: {
  title: string;
  detail?: string | undefined;
  defaultOpen: boolean;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <div className="flex flex-col">
      <button
        type="button"
        aria-expanded={open}
        className="flex h-6 min-w-0 items-center gap-1 text-start text-2xs text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:underline"
        onClick={() => setOpen((value) => !value)}
      >
        <DisclosureChevron open={open} />
        <span className="min-w-0 flex-1 truncate">{title}</span>
        {detail ? <span className="shrink-0 tabular-nums">{detail}</span> : null}
      </button>
      <InspectorExpand open={open} dense>
        {children}
      </InspectorExpand>
    </div>
  );
}

function FeaturesGroup({
  model,
  targets,
  features,
}: {
  model: InspectorModel;
  targets: readonly InspectorTarget[];
  features: ReadonlySet<string> | null;
}) {
  const gt = useGT();
  const m = useMessages();
  const disabled = model.readOnly;
  const settingsOf = (target: InspectorTarget) =>
    parseFeatureSettings(computedOf(target, "font-feature-settings"));
  const { named, sets, variants } = availableFeatures(features);
  const current = targets.map(settingsOf);
  const stateOf = (tag: string) => mergeValues(current.map((settings) => featureOn(settings, tag)));
  const changed = [...named, ...sets, ...variants].filter((tag) => {
    const state = stateOf(tag);
    return isMixed(state) || state !== featureOn(new Map(), tag);
  }).length;
  const toggle = (tag: string, on: boolean) =>
    void model.commit(
      (target) =>
        settingsPatch(
          target,
          "font-feature-settings",
          formatFeatureSettings(withFeature(settingsOf(target), tag, on)),
        ),
      targets,
    );
  const check = (tag: string, label: string, tooltip: string) => {
    const state = stateOf(tag);
    return (
      <Tooltip key={tag}>
        <TooltipTrigger
          render={
            <label className="flex h-6 min-w-0 cursor-default items-center gap-2 text-xs text-foreground" />
          }
        >
          <Checkbox
            checked={state === true}
            indeterminate={isMixed(state)}
            disabled={disabled}
            aria-label={tooltip}
            onCheckedChange={(checked) => toggle(tag, checked === true)}
          />
          <span className="truncate">{label}</span>
        </TooltipTrigger>
        <TooltipPopup>
          {tooltip} · <span className="font-mono">{tag}</span>
        </TooltipPopup>
      </Tooltip>
    );
  };
  const numberedChecks = (
    title: string,
    tags: readonly string[],
    short: (n: number) => string,
    name: (n: number) => string,
  ) =>
    tags.length === 0 ? null : (
      <div className="flex flex-col">
        <span className="flex h-6 items-center text-2xs text-muted-foreground">{title}</span>
        <div className="grid grid-cols-3 gap-x-2">
          {tags.map((tag) => {
            const number = Number(tag.slice(2));
            return check(tag, short(number), name(number));
          })}
        </div>
      </div>
    );
  return (
    <DetailsGroup
      title={gt("OpenType features")}
      detail={changed > 0 ? gt("{count} changed", { count: changed }) : undefined}
      defaultOpen={false}
    >
      {named.length > 0 ? (
        <div className="grid grid-cols-2 gap-x-2">
          {named.map((tag) => {
            const keys = FEATURE_KEYS[tag]!;
            return check(tag, m(keys.short), m(keys.full));
          })}
        </div>
      ) : null}
      {numberedChecks(
        gt("Stylistic sets"),
        sets,
        (n) => gt("Set {n}", { n }),
        (n) => gt("Stylistic set {n}", { n }),
      )}
      {numberedChecks(
        gt("Character variants"),
        variants,
        (n) => gt("Variant {n}", { n }),
        (n) => gt("Character variant {n}", { n }),
      )}
    </DetailsGroup>
  );
}

const axisStep = (axis: FontAxis) => {
  const span = axis.max - axis.min;
  return span <= 2 ? 0.01 : span <= 20 ? 0.1 : 1;
};

function AxesGroup({
  model,
  targets,
  axes,
}: {
  model: InspectorModel;
  targets: readonly InspectorTarget[];
  axes: readonly FontAxis[];
}) {
  const gt = useGT();
  const m = useMessages();
  const settingsOf = (target: InspectorTarget) =>
    parseVariationSettings(computedOf(target, "font-variation-settings"));
  /** null clears the axis (the font's default; for opsz, sized by the browser). */
  const patchFor = (axis: FontAxis, value: number | null) => (target: InspectorTarget) => {
    const settings = settingsOf(target);
    const next = value === null ? null : clamp(value, axis.min, axis.max);
    if (next === null || (axis.tag !== "opsz" && next === axis.default)) settings.delete(axis.tag);
    else settings.set(axis.tag, next);
    return settingsPatch(target, "font-variation-settings", formatVariationSettings(settings));
  };
  return (
    <DetailsGroup title={gt("Variable axes")} defaultOpen>
      {axes.map((axis) => {
        const key = AXIS_KEYS[axis.tag];
        const name = key ? m(key) : (axis.name ?? axis.tag);
        return (
          <AxisRow
            key={axis.tag}
            axis={axis}
            label={name}
            ariaLabel={gt("{axis} axis", { axis: name })}
            value={mergeValues(targets.map((target) => settingsOf(target).get(axis.tag) ?? null))}
            disabled={model.readOnly}
            onPreview={(value) => model.preview(patchFor(axis, value), targets)}
            onCommit={(value) => void model.commit(patchFor(axis, value), targets)}
          />
        );
      })}
    </DetailsGroup>
  );
}

function AxisRow({
  axis,
  label,
  ariaLabel,
  value,
  disabled,
  onPreview,
  onCommit,
}: {
  axis: FontAxis;
  label: string;
  /** Names the slider and field apart from the layer's own Width and Height. */
  ariaLabel: string;
  value: MaybeMixed<number | null> | undefined;
  disabled: boolean;
  onPreview: (value: number) => void;
  onCommit: (value: number | null) => void;
}) {
  const gt = useGT();
  const [dragging, setDragging] = useState<number | null>(null);
  const mixed = isMixed(value);
  const stored = single(value) ?? null;
  const auto = axis.tag === "opsz" && stored === null && !mixed;
  const shown = dragging ?? stored ?? axis.default;
  const step = axisStep(axis);
  // Two columns as Layout's fields: the value named at its end, then the slider.
  return (
    <div className="grid min-w-0 grid-cols-2 items-center gap-2">
      <InspectorNumberField
        ariaLabel={ariaLabel}
        suffix={<span className="block max-w-20 truncate text-muted-foreground">{label}</span>}
        value={dragging ?? stored ?? (auto ? null : axis.default)}
        text={auto && dragging === null ? gt("Auto") : undefined}
        mixed={mixed}
        unit=""
        min={axis.min}
        max={axis.max}
        step={step}
        disabled={disabled}
        onPreview={onPreview}
        onCommit={(input) => {
          if (input.kind === "length") onCommit(Number(formatNumber(input.value, 3)));
          else if (input.keyword === "auto") onCommit(null);
        }}
      />
      <SliderPrimitive.Root
        value={shown}
        min={axis.min}
        max={axis.max}
        step={step}
        disabled={disabled}
        onValueChange={(next) => {
          if (typeof next !== "number") return;
          setDragging(next);
          onPreview(next);
        }}
        onValueCommitted={(next) => {
          setDragging(null);
          if (typeof next === "number") onCommit(next);
        }}
        className="flex min-w-0 flex-1 touch-none select-none items-center data-disabled:opacity-64"
      >
        <SliderPrimitive.Control className="relative flex h-6 w-full cursor-pointer items-center">
          <SliderPrimitive.Track className="relative h-1 w-full rounded-full bg-input">
            <SliderPrimitive.Indicator className="rounded-full bg-muted-foreground/50" />
            <SliderPrimitive.Thumb
              aria-label={ariaLabel}
              className="size-3 rounded-full bg-white shadow-sm ring-1 ring-black/12 outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
            />
          </SliderPrimitive.Track>
        </SliderPrimitive.Control>
      </SliderPrimitive.Root>
    </div>
  );
}
