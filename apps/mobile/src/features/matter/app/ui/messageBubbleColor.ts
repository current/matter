import { useControlTheme } from "../../../../components/ui/useControlTheme";
import { createDeviceChoice } from "./deviceChoice";
import { readableTint } from "./metrics";

const STORAGE_KEY = "mattr:sent-bubble-color:v1";

export const SENT_BUBBLE_COLORS = ["default", "blue", "green"] as const;
export type SentBubbleColor = (typeof SENT_BUBBLE_COLORS)[number];
const DEFAULT_COLOR: SentBubbleColor = "default";

// UIKit's systemBlue and systemGreen, darkened only as far as white words need 4.5:1.
const SYSTEM_HEX = {
  blue: { light: "#007AFF", dark: "#0A84FF" },
  green: { light: "#34C759", dark: "#30D158" },
} as const;

const sentBubbleColor = createDeviceChoice<SentBubbleColor>({
  fileName: "matter-sent-bubble-color.json",
  parse: (text) => {
    if (text === null) return DEFAULT_COLOR;
    const value: unknown = (JSON.parse(text) as Record<string, unknown> | null)?.[STORAGE_KEY];
    return SENT_BUBBLE_COLORS.find((color) => color === value) ?? DEFAULT_COLOR;
  },
  serialize: (value) => JSON.stringify({ [STORAGE_KEY]: value }),
  fallback: DEFAULT_COLOR,
});

export const setSentBubbleColor = sentBubbleColor.set;

/** This device's sent message color. */
export const useSentBubbleColorSetting = sentBubbleColor.useChoice;

/** The fill a color choice gives a sent bubble carrying white words; null keeps the default bubble. */
export function sentBubbleFill(color: SentBubbleColor, scheme: "light" | "dark"): string | null {
  return color === "default" ? null : readableTint(SYSTEM_HEX[color][scheme], scheme, "whiteWords");
}

/** A sent bubble's fill for white words, or null for the default grey bubble and its label ink. */
export function useSentBubbleColor(): string | null {
  const { value } = useSentBubbleColorSetting();
  return sentBubbleFill(value, useControlTheme().colorScheme);
}
