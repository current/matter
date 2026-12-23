/* oxlint-disable shadcn/no-unknown-classes -- the `mob-*` classes come from the fork stylesheet matter/onboarding.css, which loads outside Tailwind. */
import { Radio as RadioPrimitive } from "@base-ui/react/radio";
import { BUILT_IN_THEMES } from "@t3tools/shared/themePalettes";
import { useGT } from "gt-react";
import { useEffect, useRef, type ReactNode } from "react";

import { useTheme } from "../../hooks/useTheme";
import {
  applyMatterUiFont,
  loadMatterUiFont,
  type MatterUiFont,
  matterUiFontDefinition,
  useMatterUiFont,
} from "../../matterUiFont";
import { getThemeDefinition } from "../../themePalette";
import { MatterSegmented } from "../matter/kit/MatterSegmented";
import { getThemeCardDefinition, STANDARD_THEME_CARDS } from "../settings/ThemePreviewCircles";
import { RadioGroup } from "../ui/radio-group";
import { changeLook } from "./onboardingMotion.matter";

const FONT_CHOICES: ReadonlyArray<MatterUiFont> = ["geist", "inter", "ibm-plex-sans", "system"];
const FONT_SAMPLE = "Ag";
const DEFAULT_THEME_ID = "default";
// The theme card's own colours for Matter are a drawing's; these are the ones index.css gives the app.
const MATTER_COLORS = {
  light: {
    sidebar: "var(--color-zinc-50)",
    canvas: "var(--color-zinc-25)",
    messageSurface: "color-mix(in srgb, var(--color-zinc-200) 55%, var(--color-zinc-100))",
    messageAction: "oklch(0.488 0.217 264)",
  },
  dark: {
    messageSurface: "color-mix(in srgb, var(--color-neutral-950) 92%, var(--color-white))",
    messageAction: "oklch(0.571 0.21 264)",
  },
};
const THEME_CARDS = [...STANDARD_THEME_CARDS, ...BUILT_IN_THEMES.map(getThemeCardDefinition)];

/** Appearance, theme and typeface: the three choices that change how the whole app looks. */
export function OnboardingLook() {
  const gt = useGT();
  const { theme, setTheme, appearanceMode, setAppearanceMode, resolvedTheme } = useTheme();
  const [font, setFont] = useMatterUiFont();
  const themesRef = useRef<HTMLDivElement | null>(null);
  const fontsRef = useRef<HTMLDivElement | null>(null);
  const themeId = getThemeDefinition(theme)?.id ?? DEFAULT_THEME_ID;
  // A font picked earlier in Settings stays on the list, so reopening setup never hides it.
  const fonts = FONT_CHOICES.includes(font) ? FONT_CHOICES : [...FONT_CHOICES, font];

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- fetches each bundled face so every tile previews in its own font
  useEffect(() => {
    for (const id of FONT_CHOICES) void loadMatterUiFont(id);
  }, []);

  return (
    <>
      <LookField label={gt`Appearance`}>
        <div className="mob-appearance">
          <MatterSegmented
            label={gt`Appearance`}
            value={appearanceMode}
            options={[
              { value: "system", label: gt`Match system` },
              { value: "light", label: gt`Light` },
              { value: "dark", label: gt`Dark` },
            ]}
            onChange={(mode) => changeLook(null, () => setAppearanceMode(mode))}
          />
        </div>
      </LookField>
      <LookField label={gt`Theme`}>
        <RadioGroup
          ref={themesRef}
          aria-label={gt`Theme`}
          data-mob-tiles="theme"
          value={themeId}
          onValueChange={(value) => {
            changeLook(themesRef.current, () =>
              setTheme(
                value === DEFAULT_THEME_ID
                  ? appearanceMode === "system"
                    ? "system"
                    : appearanceMode
                  : String(value),
              ),
            );
          }}
        >
          {THEME_CARDS.map((card) => {
            const preview =
              card.previews.find(({ mode }) => mode === resolvedTheme) ?? card.previews[0]!;
            const colors =
              card.id === DEFAULT_THEME_ID
                ? { ...preview.colors, ...MATTER_COLORS[preview.mode] }
                : preview.colors;
            // Every theme's dark frame and page are the shell's own near-black.
            const dark = resolvedTheme === "dark";
            const frame = dark ? "var(--matter-frame-base)" : colors.sidebar;
            const canvas = dark ? "var(--matter-canvas)" : colors.canvas;
            return (
              <RadioPrimitive.Root
                key={card.id}
                value={card.id}
                aria-label={card.label}
                className="mob-tile"
              >
                <span className="mob-swatch" style={{ background: frame }}>
                  <span style={{ background: canvas }}>
                    <i style={{ background: colors.messageSurface }} />
                    <i style={{ background: colors.messageAction }} />
                  </span>
                </span>
                <RadioPrimitive.Indicator className="mob-ring" />
                <span className="mob-tile-name">{card.label}</span>
              </RadioPrimitive.Root>
            );
          })}
        </RadioGroup>
      </LookField>
      <LookField label={gt`Typeface`}>
        <RadioGroup
          ref={fontsRef}
          aria-label={gt`Typeface`}
          data-mob-tiles="font"
          value={font}
          onValueChange={(value) => {
            const picked = fonts.find((id) => id === value);
            if (picked === undefined) return;
            changeLook(fontsRef.current, () => {
              applyMatterUiFont(document.documentElement, picked);
              setFont(picked);
            });
          }}
        >
          {fonts.map((id) => {
            const definition = matterUiFontDefinition(id);
            const name = id === "system" ? gt`System` : definition.name;
            return (
              <RadioPrimitive.Root key={id} value={id} aria-label={name} className="mob-tile">
                <span className="mob-letters" style={{ fontFamily: definition.stack }} aria-hidden>
                  {FONT_SAMPLE}
                </span>
                <RadioPrimitive.Indicator className="mob-ring" />
                <span className="mob-tile-name">{name}</span>
              </RadioPrimitive.Root>
            );
          })}
        </RadioGroup>
      </LookField>
    </>
  );
}

function LookField({ label, children }: { readonly label: string; readonly children: ReactNode }) {
  return (
    <section className="mob-field">
      <h2>{label}</h2>
      {children}
    </section>
  );
}
