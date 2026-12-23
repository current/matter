import { useGT } from "gt-react";
import { MoonIcon, SunIcon } from "lucide-react";
import type { CSSProperties } from "react";
import {
  STANDARD_THEME_PREVIEW_COLORS as SHARED_STANDARD_THEME_PREVIEW_COLORS,
  THEME_PREVIEW_RENDER_SPECS,
} from "@t3tools/shared/themePreview";
import { APP_BASE_NAME } from "../../branding";
import { cn } from "../../lib/utils";
import {
  getThemeColorsForMode,
  getThemeModes,
  type ThemeAppearance,
  type ThemeDefinition,
} from "../../themePalette";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";

const THEME_PREVIEW_ROLES = [
  "sidebar",
  "canvas",
  "surface",
  "accentSurface",
  "accent",
  "messageSurface",
  "messageAction",
] as const;
type ThemePreviewRole = (typeof THEME_PREVIEW_ROLES)[number];
type ThemeCardPreview = {
  mode: ThemeAppearance;
  colors: Readonly<Record<ThemePreviewRole, string>>;
};
export type ThemeCardDefinition = {
  id: string;
  label: string;
  previews: ReadonlyArray<ThemeCardPreview>;
};
export type ThemeMode = ThemeAppearance | "system";
type ThemeCardPreviewColors = ThemeCardPreview["colors"];

const STANDARD_THEME_PREVIEW_COLORS: Record<
  ThemeAppearance,
  Readonly<Record<ThemePreviewRole, string>>
> = {
  light: {
    sidebar: "#f3f3f5",
    surface: "#ffffff",
    accentSurface: "#f4f4f5",
    messageSurface: "#e4e4e7",
    ...SHARED_STANDARD_THEME_PREVIEW_COLORS.light,
    messageAction: "#1a1a1c",
  },
  dark: {
    sidebar: "#141416",
    surface: "#1d1d20",
    accentSurface: "#27272a",
    messageSurface: "#27272a",
    ...SHARED_STANDARD_THEME_PREVIEW_COLORS.dark,
    messageAction: "#ededef",
  },
};

export const STANDARD_THEME_CARDS: ReadonlyArray<ThemeCardDefinition> = [
  {
    id: "default",
    label: APP_BASE_NAME,
    previews: (["light", "dark"] as const).map((mode) => ({
      mode,
      colors: STANDARD_THEME_PREVIEW_COLORS[mode],
    })),
  },
];

export function getThemeCardDefinition(theme: ThemeDefinition): ThemeCardDefinition {
  const label = theme.id === "t3-chat" && theme.label === "T3 Chat" ? "Rose" : theme.label;
  return {
    id: theme.id,
    label,
    previews: getThemeModes(theme).map((mode) => {
      const colors = getThemeColorsForMode(theme, mode) ?? theme.colors;
      return {
        mode,
        colors: {
          sidebar: colors.sidebar,
          canvas: colors.canvas,
          surface: colors.surface,
          accentSurface: colors.accentSurface,
          accent: colors.accent,
          messageSurface: colors.messageSurface,
          messageAction: colors.messageAction,
        },
      };
    }),
  };
}

function getThemePreviewStyle(
  colors: ThemeCardPreviewColors,
  mode: ThemeAppearance,
): CSSProperties {
  const spec = THEME_PREVIEW_RENDER_SPECS[mode];
  const modeBase = `color-mix(in oklab, ${colors.canvas} ${spec.baseWeight * 100}%, ${spec.baseTarget})`;
  const accentPosition = `${spec.accent.center[0] * 100}% ${spec.accent.center[1] * 100}%`;
  const actionPosition = `${spec.action.center[0] * 100}% ${spec.action.center[1] * 100}%`;
  return {
    backgroundColor: modeBase,
    backgroundImage: [
      `radial-gradient(circle at ${accentPosition} in oklab, ${colors.accent} 0%, color-mix(in oklab, ${colors.accent} ${spec.accent.middleOpacity * 100}%, transparent) ${spec.accent.middleOffset * 100}%, transparent ${spec.accent.endOffset * 100}%)`,
      `radial-gradient(circle at ${actionPosition} in oklab, color-mix(in oklab, ${colors.messageAction} ${spec.action.startOpacity * 100}%, transparent) 0%, transparent ${spec.action.endOffset * 100}%)`,
    ].join(", "),
  };
}

function themePreviewEdgeShadow(mode: ThemeAppearance): string {
  return mode === "dark"
    ? "inset 0 0 0 1px rgb(255 255 255 / 0.14), 0 1px 2px rgb(0 0 0 / 0.18)"
    : "inset 0 0 0 1px rgb(0 0 0 / 0.10), 0 1px 2px rgb(0 0 0 / 0.08)";
}

export function ThemePreviewCircle({
  colors,
  mode,
  className,
}: {
  colors: ThemeCardPreviewColors;
  mode: ThemeAppearance;
  className?: string;
}) {
  return (
    <span
      aria-hidden
      className={cn(
        "relative block size-14 shrink-0 overflow-hidden rounded-full border-2 border-background",
        className,
      )}
      style={{ boxShadow: themePreviewEdgeShadow(mode) }}
    >
      <span
        className="absolute inset-0 rounded-full"
        style={{
          ...getThemePreviewStyle(colors, mode),
          filter: `blur(${THEME_PREVIEW_RENDER_SPECS[mode].blurAt56Px}px)`,
          transform: `scale(${THEME_PREVIEW_RENDER_SPECS[mode].scale})`,
        }}
      />
    </span>
  );
}

function themeHalfCanvasStyle(
  colors: ThemeCardPreviewColors,
  mode: ThemeAppearance,
): CSSProperties {
  return {
    backgroundColor: colors.canvas,
    backgroundImage: `radial-gradient(circle at 88% 88% in oklab, color-mix(in oklab, ${colors.accent} ${mode === "dark" ? 26 : 18}%, transparent) 0%, transparent 72%)`,
  };
}

export function ThemePreviewCircles({
  label,
  activeModes,
  onSelectMode,
  previews,
  extraVariantCounts,
}: {
  label: string;
  activeModes: ReadonlyArray<ThemeMode>;
  onSelectMode: (mode: ThemeMode) => void;
  previews: ThemeCardDefinition["previews"];
  extraVariantCounts?: Partial<Record<ThemeAppearance, number>>;
}) {
  const gt = useGT();
  const isMixedOnCard = previews.length > 1 && activeModes.length === 1;
  return (
    <div
      className="relative flex h-[50px] w-full overflow-hidden rounded-lg ring-1 ring-inset ring-black/8 dark:ring-white/10"
      data-theme-swatch-tile=""
    >
      {previews.map((preview, index) => {
        const mode = preview.mode;
        const isPicked = activeModes.includes(mode);
        const extraVariants = extraVariantCounts?.[mode] ?? 0;
        const dividerTone = mode === "dark" ? "rgb(255 255 255 / 0.1)" : "rgb(0 0 0 / 0.08)";
        const barTone = mode === "dark" ? "rgb(255 255 255 / 0.22)" : "rgb(0 0 0 / 0.16)";
        const surfaceOutline = mode === "dark" ? "rgb(255 255 255 / 0.1)" : "rgb(0 0 0 / 0.07)";
        return (
          <SharedTooltipTrigger
            key={mode}
            side="bottom"
            sideOffset={8}
            render={
              <button
                aria-label={
                  mode === "light"
                    ? gt`Use ${{ label }} light mode`
                    : gt`Use ${{ label }} dark mode`
                }
                aria-pressed={isPicked}
                className={cn(
                  "group/half relative flex h-full min-w-0 flex-1 cursor-pointer overflow-hidden text-left outline-none transition-opacity duration-150 focus-visible:z-10 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                  index > 0 && "border-l border-black/10 dark:border-white/12",
                  isMixedOnCard && !isPicked && "opacity-75 hover:opacity-100",
                )}
                data-theme-mode-half={mode}
                style={themeHalfCanvasStyle(preview.colors, mode)}
                onClick={(event) => {
                  event.stopPropagation();
                  onSelectMode(mode);
                }}
                type="button"
              >
                <span
                  aria-hidden
                  className="pointer-events-none absolute inset-y-0 left-0 flex w-[27%] flex-col gap-1 px-1.5 pt-2"
                  style={{
                    backgroundColor: preview.colors.sidebar,
                    boxShadow: `inset -1px 0 0 ${dividerTone}`,
                  }}
                >
                  <span
                    className="block h-[3px] w-full rounded-full"
                    style={{ backgroundColor: barTone }}
                  />
                  <span
                    className="block h-[3px] w-3/4 rounded-full opacity-65"
                    style={{ backgroundColor: barTone }}
                  />
                </span>
                <span
                  aria-hidden
                  className="pointer-events-none absolute inset-y-0 right-0 left-[27%] flex flex-col justify-between p-1.5"
                >
                  <span
                    className="block h-[15px] w-[78%] rounded-xs px-1 pt-1"
                    style={{
                      backgroundColor: preview.colors.surface,
                      boxShadow: `inset 0 0 0 0.5px ${surfaceOutline}`,
                    }}
                  >
                    <span
                      className="block h-[3px] w-2/3 rounded-full"
                      style={{ backgroundColor: preview.colors.messageSurface }}
                    />
                  </span>
                  <span className="flex items-center gap-1">
                    <span
                      className="block h-[6px] w-[18px] rounded-full"
                      style={{ backgroundColor: preview.colors.accent }}
                    />
                    <span
                      className="block size-[6px] shrink-0 rounded-full"
                      style={{ backgroundColor: preview.colors.messageAction }}
                    />
                  </span>
                </span>
                {isMixedOnCard && isPicked ? (
                  <span
                    aria-hidden
                    className="pointer-events-none absolute inset-0"
                    style={{ boxShadow: "inset 0 0 0 1.5px var(--mk-accent, var(--ring))" }}
                  />
                ) : null}
                {isPicked ? (
                  <span
                    aria-hidden
                    data-theme-mode-badge={mode}
                    className={cn(
                      "pointer-events-none absolute top-1.5 right-1.5 flex size-4 items-center justify-center rounded-full shadow-xs",
                      mode === "light"
                        ? "bg-white text-black/85 ring-1 ring-black/14"
                        : "bg-black/80 text-white ring-1 ring-white/20",
                    )}
                  >
                    {mode === "light" ? (
                      <SunIcon className="size-2.5 stroke-2" />
                    ) : (
                      <MoonIcon className="size-2.5 stroke-2" />
                    )}
                  </span>
                ) : null}
                {extraVariants > 0 ? (
                  <span
                    aria-hidden
                    className={cn(
                      "pointer-events-none absolute right-1.5 bottom-1 rounded-full px-1 text-3xs leading-3.25 font-medium tabular-nums",
                      mode === "light"
                        ? "bg-white/85 text-black/75 ring-1 ring-black/10"
                        : "bg-black/75 text-white/90 ring-1 ring-white/15",
                    )}
                  >
                    +{extraVariants}
                  </span>
                ) : null}
              </button>
            }
            label={mode === "light" ? gt`Use for light mode only` : gt`Use for dark mode only`}
          />
        );
      })}
    </div>
  );
}
