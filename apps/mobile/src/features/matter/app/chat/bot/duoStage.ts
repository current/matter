import { use } from "react";
import { useColorScheme } from "react-native";

import { PageContentWidthContext } from "../../navigation/shellChrome";
import { isNeutralBot, useBotChat, useBotChatAccent } from "./BotChatContext";

/**
 * A bot's own chat on the flat Duo held sideways, where the sidebar slides in beside it. Every
 * other pose, and every other chat, keeps the look its own components set.
 */
export const DUO_STAGE = {
  /** From the pane's leading edge to the bubbles. */
  leading: 16,
  /** From the reader's own bubbles to the status rail. */
  trailing: 4,
  /** The composer's one line and its gaps to the pane's edge, the rail and the screen's bottom. */
  composer: { leading: 18, trailing: 6, height: 50, bottom: 18.3 },
  /** How far down the header's blur starts to clear, past its discs. */
  headerEdge: 100,
  /** Kept clear over the composer, where the working row and the jump button stand. */
  workRoom: 47.5,
  fontSize: 17,
  lineHeight: 24,
  bubbleRadius: 20,
  /** The corner on the side a bubble shares with the next of its run. */
  joinedRadius: 8,
  timeGapAbove: 22,
  timeGapBelow: 16,
  /** A list's dot, its centre's inset, the words after it and the gap to the next item. */
  listBullet: { size: 5, color: "#B8B8B8", inset: 8.5, gap: 17.5, itemGap: 8 },
} as const;

/** The stage's own colours in light mode. Dark mode keeps the app's. */
const DUO_STAGE_LIGHT = {
  ground: { rgb: "252, 252, 252", hex: "#FCFCFC", card: "#F0F0F0" },
  bubble: "#F0F0F0",
  ink: "#000000",
  time: "#717171",
  sent: { bubble: "#0E0E0E", ink: "#FFFFFF" },
  button: { bubble: "#000000", ink: "#FFFFFF" },
  placeholder: "#B9B9B9",
  glyph: "#5D5C60",
  working: "#838383",
} as const;

export interface DuoStage {
  readonly colors: typeof DUO_STAGE_LIGHT | null;
}

const STAGE_LIGHT: DuoStage = { colors: DUO_STAGE_LIGHT };
const STAGE_DARK: DuoStage = { colors: null };

/** Whether the page is the flat Duo's beside its rail, where the sidebar slides over a still stack. */
export function useDuoLandscapePage(): boolean {
  return use(PageContentWidthContext)?.contentEdge != null;
}

/** The stage a chat stands on when `direct` (a bot's own conversation); null in any other pose. */
export function useDuoStageFor(direct: boolean): DuoStage | null {
  const landscape = useDuoLandscapePage();
  const dark = useColorScheme() === "dark";
  return direct && landscape ? (dark ? STAGE_DARK : STAGE_LIGHT) : null;
}

export function useDuoStage(): DuoStage | null {
  return useDuoStageFor(useBotChat()?.direct === true);
}

/** The bot's colour; on the stage a bot with none of its own takes the stage's black. */
export function useStageAccent(surface: "bubble" | "button") {
  const accent = useBotChatAccent(surface);
  const bot = useBotChat();
  const colors = useDuoStage()?.colors;
  if (!colors || bot === null || !isNeutralBot(bot.avatar)) return accent;
  return surface === "bubble" ? colors.sent : colors.button;
}

const BUBBLE_MAX = 640;
const BUBBLE_FRACTION = 0.9;

/**
 * The widest a reply's bubble gets in a column this wide. `whole` is for text so large that a
 * narrower bubble would hold a word a line.
 */
export function stageBubbleWidth(column: number, whole: boolean): number {
  "worklet";
  return whole ? column : Math.min(BUBBLE_MAX, column * BUBBLE_FRACTION);
}

/** The same for the live pane, which the sidebar's slide reads each frame. */
export function duoStageBubbleMax(pane: number, whole: boolean): number {
  "worklet";
  return stageBubbleWidth(Math.max(0, pane - DUO_STAGE.leading - DUO_STAGE.trailing), whole);
}
