import { Combobox as ComboboxPrimitive } from "@base-ui/react/combobox";
import type { CanvasFontCatalog, CanvasFontFamily, CanvasWork } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { useGT } from "gt-react";
import { CheckIcon, SearchIcon, StarIcon } from "lucide-react";
import { useRef, useState, type SyntheticEvent } from "react";

import { useLocalStorage } from "~/hooks/useLocalStorage";
import { cn, isMacPlatform } from "~/lib/utils";
import {
  Combobox,
  ComboboxEmpty,
  ComboboxInput,
  ComboboxItem,
  ComboboxList,
  ComboboxPopup,
  ComboboxTrigger,
} from "../../ui/combobox";
import { SelectButton } from "../../ui/select";
import { Spinner } from "../../ui/spinner";
import { toastManager } from "../../ui/toast";
import { runCanvasWrite, useCanvasCache, useCanvasQuery } from "../canvasWorkCache";
import { designFontFamily, designFontMap } from "../lib/designCanvas";
import { SegmentedPicker } from "../ui/SegmentedPicker";
import { INSPECTOR_POPOVER_GAP, inspectorEdgeAnchor } from "./inspectorPopoverAnchor";
import { fontFamilyValue, isMixed, searchFamilies, type MaybeMixed } from "./inspectorValues";
import { loadedLocalFontFamilies, loadLocalFonts, localFontsSupported } from "./localFonts";

/** Catalog results shown per search; typing narrows the rest. */
const CATALOG_LIMIT = 60;
const FAVORITES_STORAGE_KEY = "mattr:design:font-favorites:v1";
const FavoritesSchema = Schema.Array(Schema.String);

/** CSS generic families: always on this machine, so they work with no font catalog. */
const SYSTEM_FONTS = ["system-ui", "sans-serif", "serif", "monospace", "ui-rounded"] as const;
const isSystemFont = (family: string) => SYSTEM_FONTS.some((item) => item === family.toLowerCase());

const GROUP_LABEL_CLASS_NAME = "px-2 pt-2 pb-1 text-xs font-medium text-muted-foreground";

/** Keeps a press on the star from also picking the row it sits in. */
const stopRowEvent = (event: SyntheticEvent) => {
  event.preventDefault();
  event.stopPropagation();
};

const canvasFontCatalogQueryKey = ["canvas-font-catalog"] as const;

/**
 * The optional Google Fonts catalog, read through the server (which caches it locally).
 * Offline it comes back `available: false` or errors; callers treat both as "no catalog".
 */
export function useCanvasFontCatalog(enabled = true) {
  return useCanvasQuery(canvasFontCatalogQueryKey, (api) => api.fontCatalog({}), {
    live: false,
    enabled,
  });
}

/** Families whose files are already stored in the work. */
function installedFontFamilies(work: CanvasWork): string[] {
  const families = new Set<string>();
  for (const asset of work.assets ?? [])
    if (asset.mimeType === "font/woff2") families.add(designFontFamily(asset));
  return [...families].toSorted((a, b) => a.localeCompare(b));
}

export function FontPicker({
  work,
  value,
  disabled = false,
  onApply,
}: {
  work: CanvasWork;
  /** The family as designs name it ("Inter"), or MIXED. */
  value: MaybeMixed<string> | undefined;
  disabled?: boolean;
  /** Writes the `font-family` value; called after a catalog font is installed. */
  onApply: (fontFamily: string) => void;
}) {
  const gt = useGT();
  const cache = useCanvasCache();
  const catalog = useCanvasFontCatalog();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [adding, setAdding] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<"fonts" | "favorites">("fonts");
  const triggerRef = useRef<HTMLButtonElement>(null);
  const [localFamilies, setLocalFamilies] = useState(loadedLocalFontFamilies);
  const [favorites, setFavorites] = useLocalStorage<readonly string[], readonly string[]>(
    FAVORITES_STORAGE_KEY,
    [],
    FavoritesSchema,
  );
  const favorite = (family: string) =>
    favorites.some((item) => item.toLowerCase() === family.toLowerCase());
  const toggleFavorite = (family: string) =>
    setFavorites((current) =>
      current.some((item) => item.toLowerCase() === family.toLowerCase())
        ? current.filter((item) => item.toLowerCase() !== family.toLowerCase())
        : [...current, family].toSorted((a, b) => a.localeCompare(b)),
    );

  const installed = installedFontFamilies(work);
  const current = value === undefined || isMixed(value) ? null : value;
  // The layer's own family leads "In this canvas" even when no file of it is stored (a catalog
  // font named before it was added, or one this computer has), so the list shows what is in use.
  const inUse =
    current &&
    !isSystemFont(current) &&
    !installed.some((family) => family.toLowerCase() === current.toLowerCase())
      ? current
      : null;
  const canvasFamilies = inUse ? [inUse, ...installed] : installed;
  const installedPreviews = designFontMap(work.assets ?? []);
  // `inherit` is not valid inside a family list, so the interface font is named instead.
  const previewFamily = (name: string) => {
    if (isSystemFont(name)) return `${name}, var(--font-sans)`;
    const registered = installedPreviews.get(name.toLowerCase());
    return registered
      ? `"${registered}", "${name}", var(--font-sans)`
      : `"${name}", var(--font-sans)`;
  };
  const catalogData: CanvasFontCatalog | undefined = catalog.data;
  const offline = catalog.isError || catalogData?.available === false;
  const families = offline ? [] : (catalogData?.families ?? []);
  const byName = new Map(families.map((family) => [family.family.toLowerCase(), family]));
  const installedMatches = searchFamilies(
    canvasFamilies.map((family) => ({ family })),
    query,
    canvasFamilies.length,
  );
  const systemMatches = searchFamilies(
    SYSTEM_FONTS.map((family) => ({ family })),
    query,
    SYSTEM_FONTS.length,
  );
  const local = new Set([...canvasFamilies, ...SYSTEM_FONTS].map((family) => family.toLowerCase()));
  const catalogMatches = searchFamilies(
    families.filter((family) => !local.has(family.family.toLowerCase())),
    query,
    CATALOG_LIMIT,
  );
  // A family Google Fonts also has is offered there: installed into the canvas, it renders the
  // same on every device, where a computer's own copy would not.
  const computerMatches = searchFamilies(
    localFamilies
      .filter((family) => !local.has(family.toLowerCase()) && !byName.has(family.toLowerCase()))
      .map((family) => ({ family })),
    query,
    CATALOG_LIMIT,
  );
  const favoriteMatches = searchFamilies(
    favorites.map((family) => byName.get(family.toLowerCase()) ?? { family, category: "" }),
    query,
    favorites.length,
  );
  // A typed name no list holds may still be a font installed on this machine.
  const typed = query.trim();
  const listed = [
    ...installedMatches,
    ...systemMatches,
    ...computerMatches,
    ...catalogMatches,
  ].some((item) => item.family.toLowerCase() === typed.toLowerCase());
  const custom = typed !== "" && !listed ? typed : null;
  const showFavorites = tab === "favorites";
  const items = showFavorites
    ? favoriteMatches.map((item) => item.family)
    : [
        ...installedMatches.map((item) => item.family),
        ...systemMatches.map((item) => item.family),
        ...computerMatches.map((item) => item.family),
        ...catalogMatches.map((item) => item.family),
        ...(custom === null ? [] : [custom]),
      ];
  const star = (family: string) => {
    const on = favorite(family);
    return (
      <span
        role="button"
        tabIndex={-1}
        aria-pressed={on}
        aria-label={
          on
            ? gt("Remove {name} from favorites", { name: family })
            : gt("Add {name} to favorites", { name: family })
        }
        className={cn(
          "ms-auto flex size-5 shrink-0 items-center justify-center rounded-sm transition-colors hover:text-foreground",
          // Icon packs draw the star solid either way, so an unstarred one stays faint.
          on
            ? "text-foreground"
            : "text-muted-foreground/45 opacity-0 group-hover/font:opacity-100 group-data-highlighted/font:opacity-100",
        )}
        onPointerDown={stopRowEvent}
        onMouseDown={stopRowEvent}
        onMouseUp={stopRowEvent}
        onClick={(event) => {
          stopRowEvent(event);
          toggleFavorite(family);
        }}
      >
        <StarIcon className="size-3" strokeWidth={2} fill={on ? "currentColor" : "none"} />
      </span>
    );
  };

  /** The listed spelling of the current family, so its row shows as picked. */
  const selected = current
    ? (items.find((family) => family.toLowerCase() === current.toLowerCase()) ?? current)
    : null;

  const pick = async (family: string) => {
    setOpen(false);
    setQuery("");
    setError(null);
    const entry: CanvasFontFamily | undefined = byName.get(family.toLowerCase());
    if (installed.includes(family) || !entry) {
      onApply(fontFamilyValue(family, entry?.category));
      return;
    }
    setAdding(family);
    const added = await runCanvasWrite(cache, work.id, () =>
      cache.api.addFont({ workId: work.id, family }),
    ).then(
      () => null,
      (cause: unknown) => (cause instanceof Error ? cause : new Error(String(cause))),
    );
    setAdding(null);
    if (added === null) {
      onApply(fontFamilyValue(family, entry.category));
      return;
    }
    setError(gt("Could not add {name}", { name: family }));
    toastManager.add({
      type: "error",
      title: gt("Could not add {name}", { name: family }),
      description: added.message,
    });
  };

  const row = (family: string, index: number, detail?: string) => (
    <ComboboxItem key={family} index={index} value={family} className="group/font">
      <span className="min-w-0 flex-1 truncate" style={{ fontFamily: previewFamily(family) }}>
        {family}
      </span>
      {detail ? <span className="shrink-0 text-2xs text-muted-foreground">{detail}</span> : null}
      {family === selected ? (
        <CheckIcon aria-hidden className="size-3.5 shrink-0" strokeWidth={2} />
      ) : null}
      {star(family)}
    </ComboboxItem>
  );
  const group = (label: string, rows: readonly string[], offset: number) =>
    rows.length === 0 ? null : (
      <ComboboxPrimitive.Group>
        <ComboboxPrimitive.GroupLabel className={GROUP_LABEL_CLASS_NAME}>
          {label}
        </ComboboxPrimitive.GroupLabel>
        {rows.map((family, index) => row(family, offset + index))}
      </ComboboxPrimitive.Group>
    );

  const busy = adding !== null;
  const systemOffset = installedMatches.length;
  const computerOffset = systemOffset + systemMatches.length;
  const catalogOffset = computerOffset + computerMatches.length;
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <Combobox
        items={items}
        filteredItems={items}
        filter={null}
        value={selected}
        open={open}
        onOpenChange={(next) => {
          setOpen(next);
          // Asked on open, from the user's click: the first read may show a permission prompt.
          if (next && localFontsSupported())
            void loadLocalFonts().then(() => setLocalFamilies(loadedLocalFontFamilies()));
          if (!next) {
            setQuery("");
            setTab("fonts");
          }
        }}
        inputValue={query}
        onInputValueChange={setQuery}
        onValueChange={(next) => {
          if (typeof next === "string" && next !== selected) void pick(next);
        }}
        autoHighlight
        disabled={disabled || busy}
      >
        <ComboboxTrigger
          ref={triggerRef}
          aria-label={gt("Font family")}
          render={<SelectButton size="xs" className="w-full min-w-0" />}
        >
          <span className="flex min-w-0 items-center gap-1.5">
            {busy ? <Spinner size="xs" tone="muted" /> : null}
            <span
              className="min-w-0 truncate"
              style={current && !adding ? { fontFamily: previewFamily(current) } : undefined}
            >
              {adding ?? (isMixed(value) ? "–" : (current ?? ""))}
            </span>
          </span>
        </ComboboxTrigger>
        {/* Beside the inspector, as its other popovers open, so it never covers the panel's tabs. */}
        <ComboboxPopup
          side="left"
          align="start"
          anchor={() => inspectorEdgeAnchor(triggerRef.current)}
          variant="solid"
          sideOffset={INSPECTOR_POPOVER_GAP}
          className="w-64"
        >
          {/* Boxed, as the inspector's other search fields (tokens, layers) are. */}
          <div className="px-2 pt-2">
            <ComboboxInput
              size="sm"
              showTrigger={false}
              startAddon={<SearchIcon className="size-3.5" />}
              placeholder={showFavorites ? gt("Search your favorites") : gt("Search fonts")}
            />
          </div>
          <div className="px-2 pt-1.5">
            <SegmentedPicker<"fonts" | "favorites">
              ariaLabel={gt("Font lists")}
              value={tab}
              options={[
                { value: "fonts", label: gt("All fonts") },
                { value: "favorites", label: gt("Favorites") },
              ]}
              onValueChange={setTab}
            />
          </div>
          <ComboboxEmpty>
            {showFavorites && favorites.length === 0
              ? gt("Star a font to keep it here")
              : catalog.isPending && !offline
                ? gt("Loading fonts…")
                : gt("No matches found")}
          </ComboboxEmpty>
          <ComboboxList scrollAreaClassName="max-h-72">
            {showFavorites ? (
              favoriteMatches.map(({ family }, index) => row(family, index))
            ) : (
              <>
                {group(
                  gt("In this canvas"),
                  installedMatches.map((item) => item.family),
                  0,
                )}
                {group(
                  gt("System"),
                  systemMatches.map((item) => item.family),
                  systemOffset,
                )}
                {group(
                  isMacPlatform(navigator.platform) ? gt("On this Mac") : gt("On this computer"),
                  computerMatches.map((item) => item.family),
                  computerOffset,
                )}
                {catalogMatches.length > 0 ? (
                  <ComboboxPrimitive.Group>
                    <ComboboxPrimitive.GroupLabel className={GROUP_LABEL_CLASS_NAME}>
                      {gt("Google Fonts")}
                    </ComboboxPrimitive.GroupLabel>
                    {catalogMatches.map(({ family, category }, index) =>
                      row(family, catalogOffset + index, category),
                    )}
                  </ComboboxPrimitive.Group>
                ) : null}
                {custom === null ? null : (
                  <ComboboxItem
                    index={catalogOffset + catalogMatches.length}
                    value={custom}
                    className="group/font"
                  >
                    <span className="min-w-0 flex-1 truncate">
                      {gt("Use “{name}”", { name: custom })}
                    </span>
                  </ComboboxItem>
                )}
              </>
            )}
          </ComboboxList>
          {offline && !showFavorites ? (
            <p className="border-t border-border/70 px-3 py-2 text-2xs text-muted-foreground">
              {gt(
                "Google Fonts unavailable offline. Fonts in this canvas and on this computer still work.",
              )}
            </p>
          ) : null}
        </ComboboxPopup>
      </Combobox>
      {error ? <p className="text-2xs text-destructive-foreground">{error}</p> : null}
    </div>
  );
}
