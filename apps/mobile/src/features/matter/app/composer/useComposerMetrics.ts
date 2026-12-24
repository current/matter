import { useWindowDimensions } from "react-native";

import { DUO_STAGE } from "../chat/bot/duoStage";
import {
  ACCESSIBILITY_STEP,
  BODY_RAMP,
  SUBHEADLINE_RAMP,
  FOOTNOTE_RAMP,
  composerControlHeight,
  composerEditorInset,
  contentSizeStep,
  rampMetrics,
} from "./composerLogic";

// The card's corner, Sleeve's 24pt. Its rows keep their insets from it, so blocks inside stay
// concentric.
const CARD_RADIUS = 24;
// Where typed text starts and ends inside the card.
const CARD_TEXT_INSET = 20;
// Row 2's targets sit this far inside the card's edges: the + and the circle's centres land 25pt in,
// as in Sleeve.
const CARD_EDGE_INSET = 3;
// The circle sits this far inside its 44pt target: Sleeve's 34pt circle.
export const CIRCLE_INSET = 5;
// Row 2's targets stop growing here (a 48pt circle), so at accessibility sizes the controls stay
// in proportion to the card; the field above keeps growing with its text.
const ROW_TARGET_MAX = 56;
// Glyphs beside text grow with it up to 1.5×.
const GLYPH_SCALE_MAX = 1.5;

/**
 * The composer's sizes at the user's text size. The field's text is Subheadline, Sleeve's 15pt
 * SF Pro (Body on a bot's `stage`, whose one line is taller too); every control keeps at
 * least a 44pt target and grows with the text to a cap, as do the glyphs beside it.
 */
export function useComposerMetrics(pill = false, stage = false) {
  const { fontScale, height: windowHeight } = useWindowDimensions();
  const body = rampMetrics(stage ? BODY_RAMP : SUBHEADLINE_RAMP, fontScale);
  const text = pill && !stage ? { ...body, fontSize: body.fontSize - 1 } : body;
  const footnote = rampMetrics(FOOTNOTE_RAMP, fontScale);
  const accessibilitySize = contentSizeStep(fontScale) >= ACCESSIBILITY_STEP;
  const control = Math.max(
    stage ? DUO_STAGE.composer.height : 0,
    composerControlHeight(text.lineHeight),
  );
  const glyphScale = Math.min(GLYPH_SCALE_MAX, text.fontSize / SUBHEADLINE_RAMP.sizes[3]!);
  const target = Math.min(control, ROW_TARGET_MAX);
  const circle = target - CIRCLE_INSET * 2;
  return {
    text,
    footnote,
    textScale: fontScale,
    accessibilitySize,
    /** The field's single-line height. */
    control,
    /** Row 2's height and every control's target. */
    target,
    radius: CARD_RADIUS,
    edgeInset: CARD_EDGE_INSET,
    editorInset: composerEditorInset(control, text.lineHeight),
    textInset: CARD_TEXT_INSET,
    circle,
    circleGlyph: Math.round(circle * 0.47),
    glyph: Math.round(20 * glyphScale),
    smallGlyph: Math.round(13 * glyphScale),
    maxLines: 6,
    // The field never takes more than a quarter of the window, keyboard or not.
    maxEditorHeight: Math.round(windowHeight * 0.25),
  };
}

export type ComposerMetrics = ReturnType<typeof useComposerMetrics>;
