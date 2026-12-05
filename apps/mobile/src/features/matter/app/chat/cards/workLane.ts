import { useMatterTextScale } from "../../../kit/useMatterTextScale";

/**
 * The glyph column every work-log line shares (steps, settled requests, the AI status row), so
 * their text starts on one edge at every text size.
 */
export function useWorkLane() {
  const glyph = 13 * useMatterTextScale();
  return { glyph, lane: glyph + 2, gap: 8 };
}
