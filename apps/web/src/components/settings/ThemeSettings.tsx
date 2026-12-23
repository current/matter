import {
  CheckIcon,
  CopyIcon,
  MoreHorizontalIcon,
  PaintbrushIcon,
  PenLineIcon,
  PlusIcon,
  Trash2Icon,
  UploadIcon,
} from "lucide-react";
import { type ReactNode, useState } from "react";
import { useEnvironmentThemeDefinitions } from "../../hooks/useEnvironmentTheme";
import { readThemeHalvesRaw } from "../../hooks/useTheme";
import { cn } from "../../lib/utils";
import { textDirection } from "../../textDirection";
import {
  getThemeDefinition,
  singleAppearanceOf,
  getThemeModes,
  removeCustomThemes,
  serializeThemeFile,
  type ThemeAppearance,
  type ThemeDefinition,
  type ThemeHalves,
  T3_CHAT_THEME,
  EMBER_THEME,
  GROVE_THEME,
  IRIS_THEME,
  OCEAN_THEME,
} from "../../themePalette";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "../ui/alert-dialog";
import { Button } from "../ui/button";
import {
  Menu,
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuPopup,
  MenuSeparator,
  MenuTrigger,
} from "../ui/menu";
import { stackedThreadToast, toastManager } from "../ui/toast";
import { SettingsModePicker } from "./SettingsDestinations";
import { MatterThemeFold } from "./MatterAppearanceFolds";
import { SettingsGroup } from "./SettingsGroup";
import { SettingsSearchTarget } from "./settingsLayout";
import { ThemeImportDialog } from "./ThemeImportDialog";
import { useSearchableSetting } from "./settingsSearch";
import { useThemeEditorStore } from "./themeEditorStore";
import {
  STANDARD_THEME_CARDS,
  getThemeCardDefinition,
  ThemePreviewCircles,
  ThemePreviewCircle,
  type ThemeCardDefinition,
  type ThemeMode,
} from "./ThemePreviewCircles";
import { T, useGT, plural, part } from "gt-react";

const MAINTAINER_THEMES: ReadonlyArray<ThemeDefinition> = [
  T3_CHAT_THEME,
  GROVE_THEME,
  OCEAN_THEME,
  EMBER_THEME,
  IRIS_THEME,
];

function collectionVariantLabels(themes: ReadonlyArray<ThemeDefinition>): ReadonlyArray<string> {
  if (themes.length === 0) return [];
  const words = themes.map((theme) => theme.label.trim().split(/\s+/));
  const firstWords = words[0]!;
  const sharedWordCount = firstWords.findIndex((word, index) =>
    words.some((labelWords) => labelWords[index]?.toLocaleLowerCase() !== word.toLocaleLowerCase()),
  );
  const prefixLength = sharedWordCount === -1 ? firstWords.length - 1 : sharedWordCount;

  return themes.map((theme, index) => {
    const shortLabel = words[index]?.slice(Math.max(0, prefixLength)).join(" ").trim();
    return shortLabel || theme.label;
  });
}

function downloadThemeFile(filename: string, contents: string): void {
  const url = URL.createObjectURL(new Blob([contents], { type: "application/json" }));
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  // Delay revocation so browsers can open the download stream.
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

function ThemeLibraryCard({
  theme,
  isActive,
  onUse,
  onUseMode,
  activeModes,
  onEdit,
  onDuplicate,
  onDownload,
  onRemove,
  variantNavigation,
}: {
  theme: ThemeCardDefinition;
  isActive: boolean;
  onUse: () => void;
  onUseMode: (mode: ThemeMode) => void;
  activeModes: ReadonlyArray<ThemeMode>;
  onEdit?: () => void;
  onDuplicate?: () => void;
  onDownload?: () => void;
  onRemove?: () => void;
  variantNavigation?: {
    collectionLabel: string;
    options: ReadonlyArray<{
      themeIndex: number;
      label: string;
      activeModes: ReadonlyArray<ThemeMode>;
      preview: ThemeCardDefinition["previews"][number];
    }>;
    onSelectAndUse: (themeIndex: number, mode: ThemeAppearance) => void;
  };
}) {
  const gt = useGT();
  const displayLabel = variantNavigation?.collectionLabel ?? theme.label;
  const variantGroups = (["light", "dark"] as const).map((mode) => {
    const options =
      variantNavigation?.options.filter((option) => option.preview.mode === mode) ?? [];
    const selected = options.find((option) => option.activeModes.includes(mode)) ?? options[0];
    return { mode, options, selected };
  });
  const effectivePreviews = variantNavigation
    ? variantGroups.flatMap(({ selected }) => (selected ? [selected.preview] : []))
    : theme.previews;
  const effectiveActiveModes: ThemeMode[] = variantNavigation
    ? variantGroups.flatMap(({ mode, selected }) =>
        selected?.activeModes.includes(mode) ? [mode] : [],
      )
    : [...activeModes];
  const extraVariantCounts: Partial<Record<ThemeAppearance, number>> | undefined = variantNavigation
    ? {
        light: Math.max(0, (variantGroups[0]?.options.length ?? 0) - 1),
        dark: Math.max(0, (variantGroups[1]?.options.length ?? 0) - 1),
      }
    : undefined;
  const hasMultipleVariants =
    variantNavigation !== undefined && variantGroups.some((group) => group.options.length > 1);
  const hasActiveMode = isActive || effectiveActiveModes.length > 0;
  const hasActions = Boolean(
    hasMultipleVariants || onEdit || onDuplicate || onDownload || onRemove,
  );

  const handleSelectMode = (mode: ThemeMode) => {
    if (!variantNavigation || mode === "system") {
      onUseMode(mode);
      return;
    }
    const group = variantGroups.find((candidate) => candidate.mode === mode);
    if (!group || !group.selected) return;
    if (group.options.length > 1 && group.selected.activeModes.includes(mode)) {
      const currentIdx = group.options.indexOf(group.selected);
      const nextOption = group.options[(currentIdx + 1) % group.options.length];
      if (nextOption) {
        variantNavigation.onSelectAndUse(nextOption.themeIndex, mode);
        return;
      }
    }
    variantNavigation.onSelectAndUse(group.selected.themeIndex, mode);
  };

  return (
    <div
      className={cn(
        "group/theme-card flex min-w-0 cursor-pointer flex-col rounded-xl border border-border/70 bg-card/70 p-2.5 transition-[border-color,background-color,transform] duration-150 ease-out hover:border-foreground/15 hover:bg-card",
        hasActiveMode && "ring-2 ring-primary ring-offset-2 ring-offset-background",
      )}
      data-theme-active={hasActiveMode ? "" : undefined}
      data-theme-library-card={theme.id}
      onClick={onUse}
    >
      <div className="relative w-full" data-theme-card-preview="">
        <ThemePreviewCircles
          activeModes={effectiveActiveModes}
          {...(extraVariantCounts ? { extraVariantCounts } : {})}
          label={displayLabel}
          onSelectMode={handleSelectMode}
          previews={effectivePreviews}
        />
      </div>
      <div
        className="mt-2 flex min-h-5 min-w-0 items-center justify-between gap-1.5"
        data-theme-card-label=""
      >
        <div className="flex min-w-0 flex-1 items-center gap-1.5" data-theme-card-name="">
          <button
            aria-label={
              variantNavigation
                ? hasActiveMode
                  ? gt`Use ${{ collection: variantNavigation.collectionLabel }}, ${{ label: theme.label }} variant, currently active`
                  : gt`Use ${{ collection: variantNavigation.collectionLabel }}, ${{ label: theme.label }} variant`
                : hasActiveMode
                  ? gt`Use ${{ label: theme.label }} theme, currently active`
                  : gt`Use ${{ label: theme.label }} theme`
            }
            aria-pressed={hasActiveMode}
            className="min-w-0 cursor-pointer truncate rounded-sm text-left text-sm leading-4.5 font-medium text-foreground outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-card"
            dir={textDirection(displayLabel)}
            type="button"
            onClick={(event) => {
              event.stopPropagation();
              onUse();
            }}
          >
            {displayLabel}
          </button>
          {hasActiveMode ? (
            <CheckIcon aria-hidden className="size-3.5 shrink-0 text-primary" />
          ) : null}
        </div>
        {hasActions ? (
          <div className="flex shrink-0 items-center" data-theme-card-actions="">
            <Menu>
              <MenuTrigger
                render={
                  <Button
                    aria-label={gt`More actions`}
                    size="icon-xs"
                    variant="ghost"
                    onClick={(event) => event.stopPropagation()}
                  >
                    <MoreHorizontalIcon />
                  </Button>
                }
              />
              <MenuPopup
                align="end"
                side="bottom"
                sideOffset={6}
                onClick={(event) => event.stopPropagation()}
              >
                {hasMultipleVariants
                  ? variantGroups
                      .filter((group) => group.options.length > 1)
                      .map((group) => (
                        <MenuGroup key={group.mode}>
                          <MenuGroupLabel>
                            {group.mode === "light" ? gt`Light` : gt`Dark`}
                          </MenuGroupLabel>
                          {group.options.map((option) => {
                            const optionIsActive = option.activeModes.includes(group.mode);
                            return (
                              <MenuItem
                                key={`${group.mode}:${option.themeIndex}:${option.label}`}
                                onClick={() =>
                                  variantNavigation?.onSelectAndUse(option.themeIndex, group.mode)
                                }
                              >
                                <span dir="auto" className="min-w-0 flex-1 truncate">
                                  {option.label}
                                </span>
                                {optionIsActive ? (
                                  <CheckIcon aria-hidden className="size-3.5 shrink-0" />
                                ) : null}
                              </MenuItem>
                            );
                          })}
                        </MenuGroup>
                      ))
                  : null}
                {hasMultipleVariants && (onDuplicate || onEdit || onDownload || onRemove) ? (
                  <MenuSeparator />
                ) : null}
                {onDuplicate ? (
                  <MenuItem onClick={onDuplicate}>
                    <CopyIcon />
                    <T>Duplicate theme</T>
                  </MenuItem>
                ) : null}
                {onEdit ? (
                  <MenuItem onClick={onEdit}>
                    <PenLineIcon />
                    <T>Edit theme</T>
                  </MenuItem>
                ) : null}
                {onDownload ? (
                  <MenuItem onClick={onDownload}>
                    <UploadIcon />
                    <T>Export theme file</T>
                  </MenuItem>
                ) : null}
                {onRemove ? (
                  <>
                    {onDuplicate || onEdit || onDownload ? <MenuSeparator /> : null}
                    <MenuItem variant="destructive" onClick={onRemove}>
                      <Trash2Icon />
                      {variantNavigation ? gt`Remove themes` : gt`Remove theme`}
                    </MenuItem>
                  </>
                ) : null}
              </MenuPopup>
            </Menu>
          </div>
        ) : null}
      </div>
    </div>
  );
}

function CustomThemeCollectionCard({
  themes,
  activeModesFor,
  onUse,
  onUseMode,
  onDuplicate,
  onEdit,
  onDownload,
  onRemove,
}: {
  themes: ReadonlyArray<ThemeDefinition>;
  activeModesFor: (themeId: string) => ReadonlyArray<ThemeMode>;
  onUse: (theme: ThemeDefinition) => void;
  onUseMode: (theme: ThemeDefinition, mode: ThemeMode) => void;
  onDuplicate: (theme: ThemeDefinition) => void;
  onEdit: (theme: ThemeDefinition) => void;
  onDownload: (theme: ThemeDefinition) => void;
  onRemove: (theme: ThemeDefinition) => void;
}) {
  const [variantIndex, setVariantIndex] = useState(() => {
    const activeIndex = themes.findIndex((theme) => activeModesFor(theme.id).length > 0);
    return activeIndex < 0 ? 0 : activeIndex;
  });
  const safeIndex = Math.min(variantIndex, themes.length - 1);
  const theme = themes[safeIndex];

  if (variantIndex !== safeIndex) setVariantIndex(safeIndex);

  if (!theme) return null;
  const collectionLabel = theme.collection?.label ?? theme.label;
  const variantLabels = collectionVariantLabels(themes);
  const defaultLightTheme = themes.find((candidate) => getThemeModes(candidate).includes("light"));
  const defaultDarkTheme = themes.find((candidate) => getThemeModes(candidate).includes("dark"));
  const selectCollectionDefaults = () => {
    if (themes.length === 1) {
      onUse(theme);
      return;
    }
    if (defaultLightTheme) onUseMode(defaultLightTheme, "light");
    if (defaultDarkTheme) onUseMode(defaultDarkTheme, "dark");
    setVariantIndex(0);
  };

  return (
    <ThemeLibraryCard
      activeModes={activeModesFor(theme.id)}
      isActive={false}
      onDownload={() => onDownload(theme)}
      onDuplicate={() => onDuplicate(theme)}
      onEdit={() => onEdit(theme)}
      onRemove={() => onRemove(theme)}
      onUse={selectCollectionDefaults}
      onUseMode={(mode) => onUseMode(theme, mode)}
      theme={getThemeCardDefinition(theme)}
      {...(themes.length > 1
        ? {
            variantNavigation: {
              collectionLabel,
              options: themes.flatMap((variant, themeIndex) =>
                getThemeCardDefinition(variant).previews.map((preview) => ({
                  themeIndex,
                  label: variantLabels[themeIndex] ?? variant.label,
                  activeModes: activeModesFor(variant.id),
                  preview,
                })),
              ),
              onSelectAndUse: (themeIndex, mode) => {
                const selectedTheme = themes[themeIndex];
                if (!selectedTheme) return;
                setVariantIndex(themeIndex);
                onUseMode(selectedTheme, mode);
              },
            },
          }
        : {})}
    />
  );
}

export function ThemeLibrary({
  theme,
  setTheme,
  appearanceMode,
  customThemes,
  initialAppearance,
  refreshTheme,
  isImportOpen,
  onImportOpenChange,
  themeHalves,
  setThemeHalf,
  children,
}: {
  theme: string;
  setTheme: (theme: string) => boolean;
  appearanceMode: ThemeMode;
  customThemes: ReadonlyArray<ThemeDefinition>;
  initialAppearance: ThemeAppearance;
  refreshTheme: () => void;
  isImportOpen: boolean;
  onImportOpenChange: (open: boolean) => void;
  themeHalves: ThemeHalves | null;
  setThemeHalf: (appearance: ThemeAppearance, themeId: string | null) => boolean;
  /** Matter: rows that share the colors group. */
  children?: ReactNode;
}) {
  const setting = useSearchableSetting();
  const gt = useGT();
  const startEditor = useThemeEditorStore((store) => store.openThemeEditor);
  const openThemeEditor = (session: Parameters<typeof startEditor>[0]) => {
    // The editor inspects the main workspace and its live theme.
    void window.desktopBridge?.revealWindow();
    startEditor(session);
  };
  const environmentThemes = useEnvironmentThemeDefinitions();
  const [themeRemovalTarget, setThemeRemovalTarget] = useState<{
    theme: ThemeDefinition;
    collectionThemes: ReadonlyArray<ThemeDefinition>;
  } | null>(null);
  const [isThemeRemovalOpen, setIsThemeRemovalOpen] = useState(false);
  const [themeIdsToRemove, setThemeIdsToRemove] = useState<ReadonlyArray<string>>([]);
  const themeIdsToRemoveSet = new Set(themeIdsToRemove);
  const removeDialogTheme = themeRemovalTarget?.theme;
  const removeDialogCollectionThemes = themeRemovalTarget?.collectionThemes ?? [];
  const canRemoveCollection = removeDialogCollectionThemes.length > 1;
  const removeDialogCollectionLabel =
    removeDialogTheme?.collection?.label ?? removeDialogTheme?.label;

  const notifyThemeSaveFailure = () => {
    toastManager.add(
      stackedThreadToast({
        type: "error",
        title: gt`Couldn’t save theme selection`,
        description: gt`Try again.`,
      }),
    );
  };

  const notifyThemeRemovalFailure = () => {
    toastManager.add(
      stackedThreadToast({
        type: "error",
        title: gt`Couldn’t remove theme`,
        description: gt`Try again.`,
      }),
    );
  };

  const persistTheme = (nextTheme: string) => {
    const didSave = setTheme(nextTheme);
    if (!didSave) notifyThemeSaveFailure();
    return didSave;
  };

  const handleRemoveTheme = (
    customTheme: ThemeDefinition,
    collectionThemes: ReadonlyArray<ThemeDefinition>,
  ) => {
    setThemeRemovalTarget({ theme: customTheme, collectionThemes });
    setThemeIdsToRemove(collectionThemes.length > 1 ? [] : [customTheme.id]);
    setIsThemeRemovalOpen(true);
  };

  const handleConfirmRemoveTheme = () => {
    if (!themeRemovalTarget) return;
    const removedIds = new Set(themeIdsToRemove);
    if (removedIds.size === 0) return;
    const removesBase = removedIds.has(getThemeDefinition(theme)?.id ?? "");
    // Read raw halves before persistTheme clears them; themeHalves omits published themes not yet streamed
    // in.
    const storedHalves = readThemeHalvesRaw();
    if (removesBase && !persistTheme(appearanceMode === "system" ? "system" : appearanceMode)) {
      return;
    }
    for (const appearance of ["light", "dark"] as const) {
      const half = storedHalves[appearance];
      if (half === undefined) continue;
      const next = half && removedIds.has(half) ? null : removesBase ? half : undefined;
      if (next !== undefined && !setThemeHalf(appearance, next)) {
        notifyThemeRemovalFailure();
        return;
      }
    }
    try {
      removeCustomThemes([...removedIds]);
    } catch {
      notifyThemeRemovalFailure();
      return;
    }
    setIsThemeRemovalOpen(false);
  };

  const baseCardId = getThemeDefinition(theme)?.id ?? null;
  const lightOwner = themeHalves?.light ?? baseCardId;
  const darkOwner = themeHalves?.dark ?? baseCardId;

  const assignHalf = (appearance: ThemeAppearance, cardId: string | null) => {
    const otherAppearance = appearance === "light" ? "dark" : "light";
    // To restore one default appearance, move the themed base to the opposite explicit half.
    if (cardId === null && baseCardId !== null) {
      // Read raw before persistTheme clears the mix; unstreamed published halves must not fall back to the
      // base.
      const otherOwner = readThemeHalvesRaw()[otherAppearance] ?? baseCardId;
      if (!persistTheme(appearanceMode === "system" ? "system" : appearanceMode)) return;
      if (!setThemeHalf(otherAppearance, otherOwner)) {
        setTheme(theme);
        notifyThemeSaveFailure();
      }
      return;
    }
    if (!setThemeHalf(appearance, cardId)) {
      notifyThemeSaveFailure();
    }
  };

  const activeThemeForAppearance =
    getThemeDefinition((initialAppearance === "light" ? lightOwner : darkOwner) ?? "") ?? null;

  const themeLabel = (cardId: string | null) =>
    getThemeDefinition(cardId ?? "")?.label ?? STANDARD_THEME_CARDS[0]!.label;
  const themeInUse =
    lightOwner === darkOwner || appearanceMode !== "system"
      ? (activeThemeForAppearance?.label ?? themeLabel(null))
      : gt`${{ light: themeLabel(lightOwner) }} in light, ${{ dark: themeLabel(darkOwner) }} in dark`;

  const handlePairPick = (cardId: string | null) => (mode: ThemeMode) => {
    if (mode === "system") return;
    assignHalf(mode, cardId);
  };

  const pickedModesFor = (cardId: string | null): ThemeMode[] => {
    const rings: ThemeMode[] = [];
    if (lightOwner === cardId) rings.push("light");
    if (darkOwner === cardId) rings.push("dark");
    return rings;
  };

  const customThemeCollections = [
    ...customThemes
      .reduce((groups, customTheme) => {
        const groupId = customTheme.collection
          ? `collection:${customTheme.collection.id}`
          : `theme:${customTheme.id}`;
        const group = groups.get(groupId);
        if (group) group.push(customTheme);
        else groups.set(groupId, [customTheme]);
        return groups;
      }, new Map<string, ThemeDefinition[]>())
      .entries(),
  ];

  const renderPairGrid = () => (
    <div data-theme-library-grid="" className="grid w-full grid-cols-2 gap-3 p-1 sm:grid-cols-3">
      {STANDARD_THEME_CARDS.map((standardTheme) => (
        <ThemeLibraryCard
          activeModes={pickedModesFor(null)}
          isActive={false}
          key={standardTheme.id}
          onDuplicate={() =>
            openThemeEditor({
              editingThemeId: null,
              seedThemeId: null,
              seedName: gt`${{ label: standardTheme.label }} copy`,
              initialAppearance,
            })
          }
          onUse={() => persistTheme(appearanceMode === "system" ? "system" : appearanceMode)}
          onUseMode={handlePairPick(null)}
          theme={standardTheme}
        />
      ))}
      {MAINTAINER_THEMES.map((maintainerTheme) => {
        const card = getThemeCardDefinition(maintainerTheme);
        return (
          <ThemeLibraryCard
            activeModes={pickedModesFor(maintainerTheme.id)}
            isActive={false}
            key={maintainerTheme.id}
            onDuplicate={() =>
              openThemeEditor({
                editingThemeId: null,
                seedThemeId: maintainerTheme.id,
                seedName: gt`${{ label: card.label }} copy`,
                initialAppearance,
              })
            }
            onUse={() => persistTheme(maintainerTheme.id)}
            onUseMode={handlePairPick(maintainerTheme.id)}
            theme={card}
          />
        );
      })}
      {environmentThemes
        .filter(
          // Saved themes win id resolution; show only their card to avoid duplicate keys.
          (environmentTheme) => !customThemes.some((theme) => theme.id === environmentTheme.id),
        )
        .map((environmentTheme) => (
          <ThemeLibraryCard
            activeModes={pickedModesFor(environmentTheme.id)}
            isActive={false}
            key={environmentTheme.id}
            onDuplicate={() =>
              openThemeEditor({
                editingThemeId: null,
                seedThemeId: environmentTheme.id,
                seedName: gt`${{ label: environmentTheme.label }} copy`,
                initialAppearance,
              })
            }
            onUse={() => {
              const half = singleAppearanceOf(environmentTheme);
              if (half === null) persistTheme(environmentTheme.id);
              else assignHalf(half, environmentTheme.id);
            }}
            onUseMode={handlePairPick(environmentTheme.id)}
            theme={getThemeCardDefinition(environmentTheme)}
          />
        ))}
      {customThemeCollections.map(([collectionId, themes]) => (
        <CustomThemeCollectionCard
          activeModesFor={pickedModesFor}
          key={collectionId}
          onDownload={(customTheme) =>
            downloadThemeFile(`${customTheme.id}.json`, serializeThemeFile(customTheme))
          }
          onDuplicate={(customTheme) =>
            openThemeEditor({
              editingThemeId: null,
              seedThemeId: customTheme.id,
              seedName: gt`${{ label: customTheme.label }} copy`,
              initialAppearance,
            })
          }
          onEdit={(customTheme) =>
            openThemeEditor({
              editingThemeId: customTheme.id,
              seedThemeId: null,
              seedName: null,
              initialAppearance,
            })
          }
          onRemove={(customTheme) => handleRemoveTheme(customTheme, themes)}
          onUse={(customTheme) => {
            const modes = getThemeModes(customTheme);
            if (modes.length === 1) assignHalf(modes[0]!, customTheme.id);
            else persistTheme(customTheme.id);
          }}
          onUseMode={(customTheme, mode) => handlePairPick(customTheme.id)(mode)}
          themes={themes}
        />
      ))}
    </div>
  );

  return (
    <>
      <SettingsGroup>
        <SettingsSearchTarget {...setting("color-scheme")}>
          <SettingsModePicker />
        </SettingsSearchTarget>
        <MatterThemeFold title={setting("theme").title} current={themeInUse}>
          <div className="mb-2 flex justify-end" data-theme-library-header="">
            <div className="flex flex-wrap items-center justify-end gap-2">
              <Button
                size="xs"
                variant="outline"
                onClick={() =>
                  openThemeEditor({
                    editingThemeId: null,
                    seedThemeId: activeThemeForAppearance?.id ?? null,
                    seedName: null,
                    initialAppearance,
                  })
                }
              >
                <PaintbrushIcon />
                <T>Create theme</T>
              </Button>
              <Button size="xs" variant="outline" onClick={() => onImportOpenChange(true)}>
                <PlusIcon />
                <T>Add theme</T>
              </Button>
            </div>
          </div>
          {renderPairGrid()}
        </MatterThemeFold>
        {children}
      </SettingsGroup>
      <ThemeImportDialog
        onImportedMany={(importedThemes, { updated }) => {
          if (updated) refreshTheme();
          const title = updated
            ? gt`${plural(
                { count: importedThemes.length },
                {
                  "=1": part`${{ label: importedThemes[0]!.label }} updated`,
                  other: part`${{ count: importedThemes.length }} themes updated`,
                },
              )}`
            : gt`${plural(
                { count: importedThemes.length },
                {
                  "=1": part`${{ label: importedThemes[0]!.label }} added`,
                  other: part`${{ count: importedThemes.length }} themes added`,
                },
              )}`;
          toastManager.add(
            stackedThreadToast({
              type: "success",
              title,
              description: importedThemes.map((imported) => imported.label).join(", "),
            }),
          );
        }}
        onImported={(importedTheme) => {
          const modes = getThemeModes(importedTheme);
          if (modes.length === 1) {
            assignHalf(modes[0]!, importedTheme.id);
            toastManager.add(
              stackedThreadToast({
                type: "success",
                title: gt`${{ label: importedTheme.label }} added`,
                description:
                  modes[0] === "light"
                    ? gt`It’s now your light theme.`
                    : gt`It’s now your dark theme.`,
              }),
            );
            return true;
          }
          if (!persistTheme(importedTheme.id)) return false;
          toastManager.add(
            stackedThreadToast({
              type: "success",
              title: gt`${{ label: importedTheme.label }} added`,
              description: gt`It’s now active.`,
            }),
          );
          return true;
        }}
        onOpenChange={onImportOpenChange}
        open={isImportOpen}
      />
      <AlertDialog open={isThemeRemovalOpen} onOpenChange={setIsThemeRemovalOpen}>
        <AlertDialogPopup>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {canRemoveCollection
                ? gt`Remove themes from “${{ removeDialogCollectionLabel }}”?`
                : gt`Remove “${{ label: removeDialogTheme?.label }}”?`}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {canRemoveCollection
                ? gt`Select the variants you want to remove. You can restore them by importing the extension again.`
                : gt`You can bring it back anytime by importing its JSON file.`}
            </AlertDialogDescription>
          </AlertDialogHeader>
          {canRemoveCollection ? (
            <div className="grid max-h-72 grid-cols-1 gap-2 overflow-y-auto px-6 pb-6 sm:grid-cols-2">
              {removeDialogCollectionThemes.map((customTheme) => {
                const checked = themeIdsToRemoveSet.has(customTheme.id);
                const card = getThemeCardDefinition(customTheme);
                const checkboxId = `remove-theme-${customTheme.id}`;
                return (
                  <label
                    className="group relative flex min-h-28 cursor-pointer flex-col items-center justify-center gap-2 rounded-lg border border-border/70 bg-muted/25 p-3 has-checked:border-ring has-checked:bg-accent/20 hover:bg-muted/40"
                    htmlFor={checkboxId}
                    key={customTheme.id}
                  >
                    <span className="absolute right-2 top-2 inline-grid size-5 grid-cols-1 sm:size-4">
                      <input
                        checked={checked}
                        className="col-start-1 row-start-1 size-full appearance-none rounded-sm border border-input bg-background outline-none checked:border-primary checked:bg-primary focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring checked:focus-visible:inset-ring-3 checked:focus-visible:inset-ring-background dark:not-checked:bg-input/32 forced-colors:appearance-auto"
                        id={checkboxId}
                        name="themes-to-remove"
                        type="checkbox"
                        onChange={(event) => {
                          const shouldRemove = event.currentTarget.checked;
                          setThemeIdsToRemove((current) =>
                            shouldRemove
                              ? [...current, customTheme.id]
                              : current.filter((themeId) => themeId !== customTheme.id),
                          );
                        }}
                      />
                      <CheckIcon className="pointer-events-none col-start-1 row-start-1 size-3.5 shrink-0 self-center justify-self-center stroke-primary-foreground opacity-0 group-has-checked:opacity-100 sm:size-3" />
                    </span>
                    <span className="flex min-h-12 items-center justify-center gap-1">
                      {card.previews.map((preview) => (
                        <span
                          className="flex size-11 shrink-0 items-center justify-center"
                          key={preview.mode}
                        >
                          <span className="flex scale-75">
                            <ThemePreviewCircle colors={preview.colors} mode={preview.mode} />
                          </span>
                        </span>
                      ))}
                    </span>
                    <p
                      dir="auto"
                      className="max-w-full truncate text-center text-base font-medium text-foreground sm:text-sm"
                    >
                      {customTheme.label}
                    </p>
                  </label>
                );
              })}
            </div>
          ) : null}
          <AlertDialogFooter>
            <AlertDialogClose data-mns-cancel="" render={<Button variant="outline" />}>
              <T>Cancel</T>
            </AlertDialogClose>
            <Button
              disabled={themeIdsToRemove.length === 0}
              variant="destructive"
              onClick={handleConfirmRemoveTheme}
            >
              {canRemoveCollection
                ? themeIdsToRemove.length > 0
                  ? gt`Remove selected (${{ count: themeIdsToRemove.length }})`
                  : gt`Remove selected`
                : gt`Remove theme`}
            </Button>
          </AlertDialogFooter>
        </AlertDialogPopup>
      </AlertDialog>
    </>
  );
}
