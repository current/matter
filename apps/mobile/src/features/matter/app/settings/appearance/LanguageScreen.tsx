import { SYSTEM_LANGUAGE, nativeLanguageName } from "@t3tools/client-runtime/locales";
import { useGT } from "gt-react-native";

import { useLanguagePreference } from "../../../../../i18n/I18nProvider";
import { SUPPORTED_LOCALES } from "../../../../../i18n/locales";
import { MSection } from "../../ui/MList";
import { MGroupedScreen } from "../../ui/MScreen";
import { MCheckRow } from "../kit/MSettingsRows";
import { useDevicePreferences } from "./useDevicePreferences";

/** The current language as General's row shows it. */
export function useLanguageLabel() {
  const gt = useGT();
  const language = useLanguagePreference();
  return SUPPORTED_LOCALES.includes(language) ? nativeLanguageName(language) : gt("System Default");
}

export function LanguageScreen() {
  const gt = useGT();
  const { ready, save } = useDevicePreferences();
  const language = useLanguagePreference();
  const options = [
    { language: SYSTEM_LANGUAGE, label: gt("System Default") },
    ...SUPPORTED_LOCALES.map((locale) => ({ language: locale, label: nativeLanguageName(locale) })),
  ];
  return (
    <MGroupedScreen>
      <MSection>
        {options.map((option) => (
          <MCheckRow
            key={option.language}
            title={option.label}
            checked={ready && language === option.language}
            disabled={!ready}
            onPress={() => save({ language: option.language })}
          />
        ))}
      </MSection>
    </MGroupedScreen>
  );
}
