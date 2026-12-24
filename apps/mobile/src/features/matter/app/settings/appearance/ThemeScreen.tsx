import { msg, useGT, useMessages, type Msg } from "gt-react-native";

import { MOBILE_THEME_OPTIONS, type MobileThemeId } from "../../../../../lib/mobileTheme";
import { useAppearancePreferences } from "../../../../settings/appearance/AppearancePreferencesProvider";
import { MSection } from "../../ui/MList";
import { MGroupedScreen } from "../../ui/MScreen";
import { MCheckRow, MMenuRow, type MChoice } from "../kit/MSettingsRows";
import { ThemeSwatch } from "./ThemeSwatch";

const THEME_NAMES: Readonly<Record<string, string | Msg>> = {
  grove: msg({ context: "color theme name" })`Grove`,
  ocean: msg({ context: "color theme name" })`Ocean`,
  ember: msg({ context: "color theme name" })`Ember`,
  iris: msg({ context: "color theme name" })`Iris`,
};

function useThemeChoices() {
  const m = useMessages();
  const { systemColorsAvailable } = useAppearancePreferences();
  return MOBILE_THEME_OPTIONS.filter(
    (theme) => theme.id !== "material-you" || systemColorsAvailable,
  ).map((theme) => {
    const name = THEME_NAMES[theme.id];
    return { id: theme.id, label: name === undefined ? theme.label : m(name) };
  });
}

/** The theme in use, both when light and dark have their own. */
export function useThemeLabel(): string {
  const { themeIds } = useAppearancePreferences();
  const themes = useThemeChoices();
  const label = (id: MobileThemeId) => themes.find((theme) => theme.id === id)?.label ?? "";
  return themeIds.light === themeIds.dark
    ? label(themeIds.light)
    : `${label(themeIds.light)} / ${label(themeIds.dark)}`;
}

export function ThemeScreen() {
  const gt = useGT();
  const { isReady, themeIds, setThemeIdForAppearance, setThemeIdForBothAppearances } =
    useAppearancePreferences();
  const themes = useThemeChoices();
  const choices: MChoice<MobileThemeId>[] = themes.map((theme) => ({
    value: theme.id,
    label: theme.label,
  }));
  const usage = (id: MobileThemeId) => {
    const light = themeIds.light === id;
    const dark = themeIds.dark === id;
    if (light && !dark) return gt`Used in light mode`;
    if (dark && !light) return gt`Used in dark mode`;
    return null;
  };
  return (
    <MGroupedScreen>
      <MSection iconInset>
        {themes.map((theme) => (
          <MCheckRow
            key={theme.id}
            title={theme.label}
            subtitle={usage(theme.id)}
            leading={<ThemeSwatch themeId={theme.id} />}
            checked={themeIds.light === theme.id && themeIds.dark === theme.id}
            disabled={!isReady}
            onPress={() => setThemeIdForBothAppearances(theme.id)}
          />
        ))}
      </MSection>
      <MSection footer={gt`Choose a different theme for light and dark mode.`}>
        <MMenuRow
          title={gt`Light Mode`}
          choices={choices}
          selected={themeIds.light}
          disabled={!isReady}
          onSelect={(id) => setThemeIdForAppearance("light", id)}
        />
        <MMenuRow
          title={gt`Dark Mode`}
          choices={choices}
          selected={themeIds.dark}
          disabled={!isReady}
          onSelect={(id) => setThemeIdForAppearance("dark", id)}
        />
      </MSection>
    </MGroupedScreen>
  );
}
