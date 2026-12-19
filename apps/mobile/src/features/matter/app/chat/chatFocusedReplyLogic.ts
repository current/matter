import {
  extractReplyExcerpt,
  stripReplyMarkdownToPlainText,
} from "@t3tools/client-runtime/matter/message-reply";
import type { ResponseContextRecord } from "@t3tools/contracts";

/** Horizontal drag distance (pt) past which releasing starts a focused reply. */
export const SWIPE_REPLY_ARM = 52;
/** Horizontal drag distance (pt) below which an armed swipe disarms (hysteresis against jitter). */
export const SWIPE_REPLY_DISARM = 44;
/** Backwards-compatible alias for the arm threshold. */
export const SWIPE_REPLY_THRESHOLD = SWIPE_REPLY_ARM;
/** Maximum visual horizontal offset (pt) a message slides while swiping to reply. */
export const SWIPE_REPLY_MAX_OFFSET = 68;

/**
 * Rubber-banded horizontal translation for a rightward swipe-to-reply gesture.
 * Tracks 1:1 up to half the threshold, then eases asymptotically toward `SWIPE_REPLY_MAX_OFFSET`.
 */
export function swipeReplyOffset(translationX: number): number {
  "worklet";
  if (translationX <= 0) return 0;
  const knee = SWIPE_REPLY_ARM * 0.5;
  if (translationX <= knee) return translationX;
  const extra = translationX - knee;
  const headroom = SWIPE_REPLY_MAX_OFFSET - knee;
  return knee + headroom * (1 - Math.exp(-extra / headroom));
}

/** Normalized 0..1 progress toward triggering a reply. */
export function swipeReplyProgress(translationX: number): number {
  "worklet";
  if (translationX <= 0) return 0;
  return Math.min(1, translationX / SWIPE_REPLY_ARM);
}

/** Whether releasing at `translationX` commits a reply. */
export function swipeReplyArmed(translationX: number): boolean {
  "worklet";
  return translationX >= SWIPE_REPLY_ARM;
}

/** Hysteretic armed state: arms at `SWIPE_REPLY_ARM`, stays armed until below `SWIPE_REPLY_DISARM`. */
export function swipeReplyNextArmed(translationX: number, wasArmed: boolean): boolean {
  "worklet";
  return wasArmed ? translationX >= SWIPE_REPLY_DISARM : translationX >= SWIPE_REPLY_ARM;
}

/** Plain readable body for the isolated quoted message in focused reply mode. */
export function focusedReplyText(record: ResponseContextRecord): string {
  const plain = stripReplyMarkdownToPlainText(record.citation.text).trim();
  if (plain.length > 0) return plain;
  return extractReplyExcerpt(record.citation.text) || record.label;
}
