import { Platform, DynamicColorIOS, useColorScheme } from "react-native";

import { useMatterNavigationMode } from "../navigation/matterNavigationStore";
import { useDuoStage, type DuoStage } from "./bot/duoStage";

/** The page's ground, as the chat and Home draw it, and the cards that sit on it. */
export interface ChatGround {
  /** The ground as an `r, g, b` triple, for fades into it. */
  readonly rgb: string;
  readonly hex: string;
  /** Cards, work wells and code blocks: a step off the ground, as literal as the ground. */
  readonly card: string;
}

const DARK: ChatGround = { rgb: "0, 0, 0", hex: "#000000", card: "#1C1C1E" };
/**
 * Sleeve's flat light grey, with cards a step lighter. One ground in every posture, so a chat keeps
 * its tones as the iPhone Duo folds; beside a sidebar a hairline parts the two greys.
 */
const LIGHT: ChatGround = { rgb: "244, 244, 244", hex: "#F4F4F4", card: "#FFFFFF" };

const PAPER: ChatGround = { rgb: "255, 255, 255", hex: "#FFFFFF", card: "#F4F4F4" };

/** `on` names the stage for what draws a chat's ground from outside its `BotChatContext`. */
export function useChatGround(on?: DuoStage | null): ChatGround {
  const { zen } = useMatterNavigationMode();
  const around = useDuoStage();
  const stage = on === undefined ? around : on;
  return useColorScheme() === "dark" ? DARK : zen ? PAPER : (stage?.colors?.ground ?? LIGHT);
}

/** A sent message: a step darker than the grey ground in light mode, a lifted grey in dark. */
export const BUBBLE_HEX = { light: "#E4E4E4", dark: "#262628" } as const;
export const BUBBLE_COLOR = Platform.OS === "ios" ? DynamicColorIOS(BUBBLE_HEX) : BUBBLE_HEX.light;
