import { useMatterTextScale } from "../../../kit/useMatterTextScale";

/**
 * The glyph column every work-log line shares (steps, settled requests, the AI status row), so
 * their text starts on one edge at every text size.
 */
export function useWorkLane() {
  // The sidebar's 20pt glyph beside 15pt text, scaled to the work log's 13pt text.
  const glyph = 17 * useMatterTextScale();
  return { glyph, lane: glyph + 2, gap: 8 };
}
