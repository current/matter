import {
  DEFAULT_INTERFACE_FONT,
  INTERFACE_FONT_STORAGE_KEY,
  interfaceFontFamilies,
  parseStoredInterfaceFont,
  type InterfaceFontId,
} from "@t3tools/client-runtime/matter/interface-font";

import { createDeviceChoice } from "./deviceChoice";

const interfaceFont = createDeviceChoice<InterfaceFontId>({
  fileName: "matter-ui-font.json",
  parse: (text) => (text === null ? DEFAULT_INTERFACE_FONT : parseStoredInterfaceFont(text)),
  serialize: (value) => JSON.stringify({ [INTERFACE_FONT_STORAGE_KEY]: value }),
  fallback: DEFAULT_INTERFACE_FONT,
});

export const setInterfaceFont = interfaceFont.set;

/** This device's interface font. */
export const useInterfaceFontSetting = interfaceFont.useChoice;

/** The interface font for drawing text. */
export function useInterfaceFont(): InterfaceFontId {
  return interfaceFont.useChoice().value;
}

/** Regular and bold names of the interface font, for views that take one name per weight. */
export function useInterfaceFontFamilies() {
  return interfaceFontFamilies(useInterfaceFont());
}
