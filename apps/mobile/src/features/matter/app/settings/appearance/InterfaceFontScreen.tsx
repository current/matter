import { useGT } from "gt-react-native";

import {
  INTERFACE_FONTS,
  interfaceFontFamily,
} from "@t3tools/client-runtime/matter/interface-font";
import { setInterfaceFont, useInterfaceFontSetting } from "../../ui/interfaceFontStore";
import { MSection } from "../../ui/MList";
import { MGroupedScreen } from "../../ui/MScreen";
import { MCheckRow } from "../kit/MSettingsRows";

export function useInterfaceFontLabel(): string | null {
  const gt = useGT();
  const { value } = useInterfaceFontSetting();
  const font = INTERFACE_FONTS.find((entry) => entry.id === value);
  if (font === undefined) return null;
  return font.faces === null
    ? gt({ context: "font choice: the device's own system font" })`System`
    : font.name;
}

/**
 * Settings → Appearance → Interface Font: this device's face for labels, lists, messages and the
 * composer, each choice drawn in its own face. Bars, menus and code keep theirs.
 */
export function InterfaceFontScreen() {
  const gt = useGT();
  const { loaded, value } = useInterfaceFontSetting();
  return (
    <MGroupedScreen>
      <MSection
        footer={gt`Used for labels, lists, messages, and the composer on this device. Code keeps the monospace font.`}
      >
        {INTERFACE_FONTS.map((font) => (
          <MCheckRow
            key={font.id}
            title={
              font.faces === null
                ? gt({ context: "font choice: the device's own system font" })`System`
                : font.name
            }
            titleFontFamily={interfaceFontFamily(font.id) ?? "System"}
            subtitle={font.faces === null ? font.name : null}
            checked={value === font.id}
            disabled={!loaded}
            onPress={() => setInterfaceFont(font.id)}
          />
        ))}
      </MSection>
    </MGroupedScreen>
  );
}
