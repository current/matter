import type { ImageRequireSource } from "react-native";

export const ZenSymbols = {
  plus: require("../../../../../assets/icons/zen/plus.png"),
  settings: require("../../../../../assets/icons/zen/settings.png"),
  list: require("../../../../../assets/icons/zen/list.png"),
} as const satisfies Record<string, ImageRequireSource>;
