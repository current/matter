import { useRef, useState, type ReactNode } from "react";
import { msg, useGT, useMessages } from "gt-react";
import { DropletsIcon, EllipsisIcon, MinusIcon, MoveIcon, PlusIcon } from "lucide-react";
import { cn } from "~/lib/utils";
import { Menu, MenuPopup, MenuRadioGroup, MenuRadioItem, MenuTrigger } from "../../ui/menu";
import { INSPECTOR_POPOVER_GAP, inspectorEdgeAnchor } from "./inspectorPopoverAnchor";
import { Popover, PopoverPopup, PopoverTitle, PopoverTrigger } from "../../ui/popover";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../../ui/tooltip";
import { IconButton } from "../ui/icon-button";
import { ColorField } from "./ColorField";
import {
  INSPECTOR_FIELD_CLASS_NAME,
  FieldLetter,
  InspectorIcon,
  InspectorMixedRow,
  InspectorNumberField,
  InspectorPropertyRow,
  InspectorRow,
  InspectorSection,
  InspectorSelect,
  InspectorSortableList,
  InspectorSubheader,
} from "./InspectorControls";
import {
  DEFAULT_SHADOW,
  defaultFilter,
  FILTER_TYPES,
  FILTER_UNITS,
  formatFilterList,
  formatNumber,
  formatTextShadow,
  isDropShadowFilter,
  joinBoxShadows,
  moveItem,
  parseBoxShadow,
  parseFilterList,
  replaceFilterGroup,
  splitBoxShadows,
  toCssColor,
  type FilterEntry,
  type FilterType,
  type Shadow,
  type StylePatch,
} from "./inspectorValues";
import { frameRootOf } from "./StyleSections";
import { resolveCssColor, type InspectorModel, type InspectorTarget } from "./useInspectorModel";

/** Text-only layers take text shadows. */
const isTextLayer = (target: InspectorTarget) =>
  !target.isFrame && target.hasText && !target.container;

/** Shadow colours are written as hex, as the rest of the inspector writes colours. */
function normalizeShadow(shadow: Shadow): Shadow {
  const rgba = resolveCssColor(shadow.color);
  return { ...shadow, color: rgba ? toCssColor(rgba) : shadow.color };
}

const sameList = <T,>(lists: readonly (readonly T[])[]) =>
  lists.every((list) => JSON.stringify(list) === JSON.stringify(lists[0]));

function shadowSummary(shadow: Shadow): string {
  const alpha = resolveCssColor(shadow.color)?.a ?? 1;
  return `${formatNumber(shadow.x)} ${formatNumber(shadow.y)} ${formatNumber(shadow.blur)} · ${Math.round(alpha * 100)}%`;
}

/** A shadow: a box shadow, a drop-shadow filter, or (on text) a text shadow. */
type ShadowType = "box" | "drop" | "text";
type ShadowEntry = { shadow: Shadow; type: ShadowType };

function dropFiltersOf(target: InspectorTarget): Shadow[] {
  return parseFilterList(target.computed.filter).flatMap((entry) =>
    entry.kind === "drop-shadow" ? [normalizeShadow(entry.shadow)] : [],
  );
}

function shadowEntriesOf(target: InspectorTarget): ShadowEntry[] {
  if (isTextLayer(target))
    return parseBoxShadow(target.computed["text-shadow"]).map((shadow) => ({
      shadow: normalizeShadow({ ...shadow, spread: 0, inset: false }),
      type: "text",
    }));
  return [
    ...splitBoxShadows(target.computed["box-shadow"]).drop.map((shadow) => ({
      shadow: normalizeShadow(shadow),
      type: "box" as const,
    })),
    ...dropFiltersOf(target).map((shadow) => ({ shadow, type: "drop" as const })),
  ];
}

/** Writes `entries` to a target, as text shadows, box shadows or drop-shadow filters. */
function shadowEntriesPatch(target: InspectorTarget, entries: readonly ShadowEntry[]): StylePatch {
  if (isTextLayer(target))
    return { "text-shadow": formatTextShadow(entries.map((entry) => entry.shadow)) };
  const inner = splitBoxShadows(target.computed["box-shadow"]).inner.map(normalizeShadow);
  const box = entries.filter((entry) => entry.type !== "drop").map((entry) => entry.shadow);
  const drops: FilterEntry[] = entries
    .filter((entry) => entry.type === "drop")
    .map((entry) => ({ kind: "drop-shadow", shadow: entry.shadow }));
  const filters = parseFilterList(target.computed.filter);
  const nextFilters = replaceFilterGroup(filters, isDropShadowFilter, drops);
  return {
    "box-shadow": joinBoxShadows(inner, box),
    ...(filters.some(isDropShadowFilter) || drops.length > 0
      ? { filter: formatFilterList(nextFilters) }
      : {}),
  };
}

const SHADOW_LABEL_KEYS: Record<ShadowType, string> = {
  box: msg("Box shadow"),
  drop: msg("Drop shadow"),
  text: msg("Text shadow"),
};

export function ShadowSection({ model }: { model: InspectorModel }) {
  const gt = useGT();
  const m = useMessages();
  const { targets, readOnly } = model;
  const lists = targets.map(shadowEntriesOf);
  const mixed = !sameList(lists);
  const shared = mixed ? [] : (lists[0] ?? []);
  const empty = lists.every((list) => list.length === 0);
  const textOnly = targets.length > 0 && targets.every(isTextLayer);
  const type: ShadowType | null = textOnly
    ? "text"
    : shared.length > 0 && shared.every((entry) => entry.type === "drop")
      ? "drop"
      : shared.length > 0 && shared.every((entry) => entry.type === "box")
        ? "box"
        : null;
  const commit = (next: readonly ShadowEntry[]) =>
    void model.commit((target) => shadowEntriesPatch(target, next));
  const preview = (next: readonly ShadowEntry[]) =>
    model.preview((target) => shadowEntriesPatch(target, next));
  const add = () => {
    if (mixed) return commit(lists[0] ?? []);
    commit([{ shadow: DEFAULT_SHADOW, type: type ?? "box" }, ...shared]);
  };
  const replace = (index: number, change: Partial<Shadow>) =>
    shared.map((entry, at) =>
      at === index ? { ...entry, shadow: { ...entry.shadow, ...change } } : entry,
    );
  return (
    <InspectorSection
      title={gt("Shadow")}
      empty={empty}
      disabled={readOnly}
      onAdd={add}
      headerAction={
        <>
          {textOnly ? null : (
            <Menu>
              <MenuTrigger
                render={
                  <IconButton label={gt("Shadow type")} tooltip={gt("Shadow type")}>
                    <EllipsisIcon className="size-3.5" />
                  </IconButton>
                }
              />
              <MenuPopup align="end">
                <MenuRadioGroup
                  value={type ?? ""}
                  onValueChange={(next) => {
                    if (next === "box" || next === "drop")
                      commit(shared.map((entry) => ({ ...entry, type: next })));
                  }}
                >
                  <MenuRadioItem closeOnClick value="box">
                    {gt("Box shadow")}
                  </MenuRadioItem>
                  <MenuRadioItem closeOnClick value="drop">
                    {gt("Drop shadow")}
                  </MenuRadioItem>
                </MenuRadioGroup>
              </MenuPopup>
            </Menu>
          )}
          <IconButton label={gt("Add shadow")} tooltip={gt("Add shadow")} onClick={add}>
            <PlusIcon className="size-3.5" />
          </IconButton>
        </>
      }
    >
      {mixed ? (
        <InspectorMixedRow
          label={gt("Mixed shadows · click to unify")}
          disabled={readOnly}
          onReplace={() => commit(lists[0] ?? [])}
        />
      ) : (
        <div className="flex flex-col gap-1.5">
          {shared.map((entry, index) => (
            <ShadowRow
              // Shadows are positional, like the CSS list they come from.
              // oxlint-disable-next-line no-array-index-key
              key={index}
              model={model}
              shadow={entry.shadow}
              title={m(SHADOW_LABEL_KEYS[entry.type])}
              spread={entry.type === "box"}
              onPreview={(change) => preview(replace(index, change))}
              onCommit={(change) => commit(replace(index, change))}
              onRemove={() => commit(shared.filter((_, at) => at !== index))}
            />
          ))}
        </div>
      )}
    </InspectorSection>
  );
}

/** Inner shadow is shown for everything but text-only layers. */
const innerShadowTargets = (model: InspectorModel) =>
  model.targets.filter((target) => !isTextLayer(target));

const innerShadowsOf = (target: InspectorTarget) =>
  splitBoxShadows(target.computed["box-shadow"]).inner.map(normalizeShadow);

export function InnerShadowSection({ model }: { model: InspectorModel }) {
  const gt = useGT();
  const targets = innerShadowTargets(model);
  if (targets.length === 0) return null;
  const lists = targets.map(innerShadowsOf);
  const mixed = !sameList(lists);
  const shared = mixed ? [] : (lists[0] ?? []);
  const empty = lists.every((list) => list.length === 0);
  const patch = (target: InspectorTarget, inner: readonly Shadow[]): StylePatch => ({
    "box-shadow": joinBoxShadows(
      inner,
      splitBoxShadows(target.computed["box-shadow"]).drop.map(normalizeShadow),
    ),
  });
  const commit = (next: readonly Shadow[]) =>
    void model.commit((target) => patch(target, next), targets);
  const preview = (next: readonly Shadow[]) =>
    model.preview((target) => patch(target, next), targets);
  const add = () => {
    if (mixed) return commit(lists[0] ?? []);
    commit([{ ...DEFAULT_SHADOW, inset: true }, ...shared]);
  };
  const replace = (index: number, change: Partial<Shadow>) =>
    shared.map((shadow, at) => (at === index ? { ...shadow, ...change } : shadow));
  return (
    <InspectorSection
      title={gt("Inner shadow")}
      empty={empty}
      disabled={model.readOnly}
      onAdd={add}
      headerAction={
        <IconButton label={gt("Add inner shadow")} tooltip={gt("Add inner shadow")} onClick={add}>
          <PlusIcon className="size-3.5" />
        </IconButton>
      }
    >
      {mixed ? (
        <InspectorMixedRow
          label={gt("Mixed inner shadows · click to unify")}
          disabled={model.readOnly}
          onReplace={() => commit(lists[0] ?? [])}
        />
      ) : (
        <div className="flex flex-col gap-1.5">
          {shared.map((shadow, index) => (
            <ShadowRow
              // oxlint-disable-next-line no-array-index-key -- inner shadows are positional, like their CSS list
              key={index}
              model={model}
              shadow={shadow}
              title={gt("Inner shadow")}
              spread
              onPreview={(change) => preview(replace(index, change))}
              onCommit={(change) => commit(replace(index, change))}
              onRemove={() => commit(shared.filter((_, at) => at !== index))}
            />
          ))}
        </div>
      )}
    </InspectorSection>
  );
}

/** One shadow: a summary row that opens X, Y, blur, spread and colour. */
function ShadowRow({
  model,
  shadow,
  title,
  spread,
  onPreview,
  onCommit,
  onRemove,
}: {
  model: InspectorModel;
  shadow: Shadow;
  title: string;
  /** Box shadows spread; drop-shadow filters and text shadows cannot. */
  spread: boolean;
  onPreview: (change: Partial<Shadow>) => void;
  onCommit: (change: Partial<Shadow>) => void;
  onRemove: () => void;
}) {
  const popoverAnchorRef = useRef<HTMLButtonElement>(null);
  const gt = useGT();
  const [open, setOpen] = useState(false);
  const field = (
    key: "x" | "y" | "blur" | "spread",
    label: ReactNode,
    ariaLabel: string,
    min?: number,
  ) => (
    <InspectorNumberField
      label={label}
      ariaLabel={ariaLabel}
      value={shadow[key]}
      {...(min === undefined ? {} : { min })}
      disabled={model.readOnly}
      onPreview={(value) => onPreview({ [key]: value })}
      onCommit={(input) => {
        if (input.kind === "length")
          onCommit({ [key]: min === undefined ? input.value : Math.max(min, input.value) });
      }}
    />
  );
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <InspectorPropertyRow
        active={open}
        disabled={model.readOnly}
        removeLabel={gt("Remove {name}", { name: title })}
        onRemove={onRemove}
      >
        <PopoverTrigger
          ref={popoverAnchorRef}
          render={
            <button
              type="button"
              className="flex h-full min-w-0 flex-1 items-center gap-2 text-start outline-none"
            />
          }
        >
          <span
            aria-hidden
            className="size-4 shrink-0 rounded-sm bg-background"
            style={{
              boxShadow: `inset 0 0 0 1px rgb(0 0 0 / 0.08), ${shadow.inset ? "inset " : ""}0 1px 2px ${shadow.color}`,
            }}
          />
          <span className="min-w-0 flex-1 truncate">{title}</span>
          <span className="shrink-0 text-2xs text-muted-foreground tabular-nums">
            {shadowSummary(shadow)}
          </span>
        </PopoverTrigger>
      </InspectorPropertyRow>
      <PopoverPopup
        side="left"
        align="start"
        sideOffset={INSPECTOR_POPOVER_GAP}
        anchor={() => inspectorEdgeAnchor(popoverAnchorRef.current)}
        variant="solid"
      >
        <div className="flex w-56 flex-col gap-1.5">
          <PopoverTitle className="mb-0.5">{title}</PopoverTitle>
          <InspectorRow label={gt("Offset")}>
            {field("x", <FieldLetter>{gt("X")}</FieldLetter>, gt("Shadow X offset"))}
            {field("y", <FieldLetter>{gt("Y")}</FieldLetter>, gt("Shadow Y offset"))}
          </InspectorRow>
          <InspectorRow label={gt("Blur")}>
            {field("blur", <InspectorIcon icon={DropletsIcon} />, gt("Blur"), 0)}
            {spread ? field("spread", <InspectorIcon icon={MoveIcon} />, gt("Spread")) : null}
          </InspectorRow>
          <InspectorRow label={gt("Color")} columns={1}>
            <ColorField
              value={shadow.color}
              ariaLabel={gt("Shadow color")}
              tokens={false}
              disabled={model.readOnly}
              frameRoot={frameRootOf(model)}
              onPreview={(color) => onPreview({ color })}
              onCommit={(color) => onCommit({ color })}
            />
          </InspectorRow>
        </div>
      </PopoverPopup>
    </Popover>
  );
}

const FILTER_KEYS: Record<FilterType, string> = {
  blur: msg("Blur"),
  brightness: msg("Brightness"),
  contrast: msg("Contrast"),
  grayscale: msg("Grayscale"),
  "hue-rotate": msg("Hue rotate"),
  invert: msg("Invert"),
  saturate: msg("Saturate"),
  sepia: msg("Sepia"),
};

type FilterGroup = "layer" | "backdrop";

/** A group's entries: layer filters leave drop shadows to the Shadow section. */
function filterGroupOf(target: InspectorTarget, group: FilterGroup): FilterEntry[] {
  return group === "layer"
    ? parseFilterList(target.computed.filter).filter((entry) => !isDropShadowFilter(entry))
    : parseFilterList(target.computed["backdrop-filter"]);
}

function filterGroupPatch(
  target: InspectorTarget,
  group: FilterGroup,
  next: readonly FilterEntry[],
): StylePatch {
  if (group === "backdrop")
    return { "-webkit-backdrop-filter": null, "backdrop-filter": formatFilterList(next) };
  const current = parseFilterList(target.computed.filter);
  return {
    filter: formatFilterList(
      replaceFilterGroup(current, (entry) => !isDropShadowFilter(entry), next),
    ),
  };
}

export function FiltersSection({ model }: { model: InspectorModel }) {
  const gt = useGT();
  const layerLists = model.targets.map((target) => filterGroupOf(target, "layer"));
  const backdropLists = model.targets.map((target) => filterGroupOf(target, "backdrop"));
  const empty = [...layerLists, ...backdropLists].every((list) => list.length === 0);
  const addLayer = () =>
    void model.commit((target) =>
      filterGroupPatch(target, "layer", [defaultFilter("blur"), ...filterGroupOf(target, "layer")]),
    );
  return (
    <InspectorSection
      title={gt("Filters")}
      empty={empty}
      disabled={model.readOnly}
      onAdd={addLayer}
    >
      <FilterGroupRows model={model} group="layer" lists={layerLists} />
      <FilterGroupRows model={model} group="backdrop" lists={backdropLists} />
    </InspectorSection>
  );
}

function FilterGroupRows({
  model,
  group,
  lists,
}: {
  model: InspectorModel;
  group: FilterGroup;
  lists: readonly FilterEntry[][];
}) {
  const gt = useGT();
  const disabled = model.readOnly;
  const mixed = !sameList(lists);
  const shared = mixed ? [] : (lists[0] ?? []);
  const title = group === "layer" ? gt("Layer") : gt("Backdrop");
  const commit = (next: readonly FilterEntry[]) =>
    void model.commit((target) => filterGroupPatch(target, group, next));
  const preview = (next: readonly FilterEntry[]) =>
    model.preview((target) => filterGroupPatch(target, group, next));
  const add = () => commit(mixed ? (lists[0] ?? []) : [defaultFilter("blur"), ...shared]);
  const replace = (index: number, entry: FilterEntry) =>
    shared.map((item, at) => (at === index ? entry : item));
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <InspectorSubheader title={title} dimmed={!mixed && shared.length === 0}>
        {disabled ? null : (
          <IconButton
            label={gt("Add {name}", { name: title })}
            tooltip={gt("Add {name}", { name: title })}
            onClick={add}
          >
            <PlusIcon />
          </IconButton>
        )}
      </InspectorSubheader>
      {mixed ? (
        <InspectorMixedRow
          label={
            group === "layer"
              ? gt("Mixed layer filters · click to unify")
              : gt("Mixed backdrop filters · click to unify")
          }
          disabled={disabled}
          onReplace={() => commit(lists[0] ?? [])}
        />
      ) : shared.length > 0 ? (
        <InspectorSortableList
          ids={shared.map((_, index) => `${group}-${index}`)}
          reorderLabel={(index) => gt("Reorder filter {number}", { number: index + 1 })}
          disabled={disabled}
          onReorder={(from, to) => commit(moveItem(shared, from, to))}
        >
          {(index) => (
            <FilterRow
              entry={shared[index]!}
              disabled={disabled}
              onPreview={(entry) => preview(replace(index, entry))}
              onCommit={(entry) => commit(replace(index, entry))}
              onRemove={() => commit(shared.filter((_, at) => at !== index))}
            />
          )}
        </InspectorSortableList>
      ) : null}
    </div>
  );
}

function FilterRow({
  entry,
  disabled,
  onPreview,
  onCommit,
  onRemove,
}: {
  entry: FilterEntry;
  disabled: boolean;
  onPreview: (entry: FilterEntry) => void;
  onCommit: (entry: FilterEntry) => void;
  onRemove: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const remove = disabled ? null : (
    <IconButton label={gt("Remove filter")} tooltip={gt("Remove filter")} onClick={onRemove}>
      <MinusIcon className="size-3.5" />
    </IconButton>
  );
  if (entry.kind !== "filter") {
    const chip = (
      <span
        className={cn(
          INSPECTOR_FIELD_CLASS_NAME,
          "flex-1 truncate font-mono text-2xs text-muted-foreground",
        )}
      />
    );
    return (
      <div className="flex min-w-0 items-center gap-0.5">
        {entry.kind === "other" ? (
          <Tooltip>
            <TooltipTrigger render={chip}>{entry.value}</TooltipTrigger>
            <TooltipPopup variant="code">{entry.value}</TooltipPopup>
          </Tooltip>
        ) : (
          <span
            className={cn(
              INSPECTOR_FIELD_CLASS_NAME,
              "flex-1 truncate font-mono text-2xs text-muted-foreground",
            )}
          >
            {gt("Drop shadow")}
          </span>
        )}
        {remove}
      </div>
    );
  }
  const unit = entry.unit;
  return (
    <div className="flex min-w-0 items-center gap-0.5">
      <div className="grid min-w-0 flex-1 grid-cols-2 gap-1.5">
        <InspectorSelect<FilterType>
          ariaLabel={gt("Filter type")}
          value={entry.type}
          disabled={disabled}
          options={FILTER_TYPES.map((type) => ({ value: type, label: m(FILTER_KEYS[type]) }))}
          onChange={(type) => onCommit(defaultFilter(type))}
        />
        <InspectorNumberField
          ariaLabel={gt("{name} amount", { name: m(FILTER_KEYS[entry.type]) })}
          suffix={unit === "deg" ? "°" : unit}
          value={entry.amount}
          unit={unit}
          min={entry.type === "hue-rotate" ? -3600 : 0}
          max={entry.type === "blur" ? 1000 : entry.type === "hue-rotate" ? 3600 : 1000}
          disabled={disabled}
          onPreview={(amount) => onPreview({ ...entry, amount })}
          onCommit={(input) => {
            if (input.kind !== "length") return;
            const allowed = entry.type === "blur" ? ["px", "em"] : [FILTER_UNITS[entry.type]];
            if (!allowed.includes(input.unit)) return;
            const amount = entry.type === "hue-rotate" ? input.value : Math.max(0, input.value);
            onCommit({ ...entry, amount, unit: input.unit });
          }}
        />
      </div>
      {remove}
    </div>
  );
}
