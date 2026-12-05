import { useWindowDimensions } from "react-native";

/**
 * The Dynamic Type scale for glyphs drawn beside text, held at 1 below the default size and capped
 * where SF Symbols stop growing with their text style, so a glyph never dwarfs its label.
 */
export function useMatterTextScale(max = 2): number {
  return Math.min(Math.max(useWindowDimensions().fontScale, 1), max);
}
