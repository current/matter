import { useGT } from "gt-react-native";

import {
  INTERFACE_FONTS,
  interfaceFontFamily,
} from "@t3tools/client-runtime/matter/interface-font";
import { setInterfaceFont, useInterfaceFontSetting } from "../../ui/interfaceFontStore";
import { MSection } from "../../ui/MList";
import { MCheckRow } from "../kit/MSettingsRows";

/**
 * Settings → Appearance → Interface Font: this device's face for labels, lists, messages and the
 * composer, each choice drawn in its own face. Bars, menus and code keep theirs.
 */
export function InterfaceFontSection() {
  const gt = useGT();
  const { loaded, value } = useInterfaceFontSetting();
  return (
    <MSection
      header={gt`Interface Font`}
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
  );
}
