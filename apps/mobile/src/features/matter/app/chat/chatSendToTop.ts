import { makeMutable, ReduceMotion, withTiming, type SharedValue } from "react-native-reanimated";

import { MATTER_REDUCED_FADE_MS } from "./chatMotion";
import type { ChatRow } from "./chatTranscriptRows";

/** No pinned turn: the chat follows its end as it always has. */
export const PIN_NONE = 0;
/** The sent message is rising to its rest under the bar. */
export const PIN_RISING = 1;
/** The sent message rests under the bar; the chat never follows the reply. */
export const PIN_RESTING = 2;

/**
 * "New messages scroll to top" on the UI thread. The transcript's scroll handler, its pin frame
 * callback and the chat's jump to latest all read and write it, so it lives beside the chat's end.
 */
export interface SendPinState {
  readonly phase: SharedValue<number>;
  /** Room after the rows that lets the sent message rest under the bar with the end on screen. */
  readonly reserve: SharedValue<number>;
  /** Where the message's top rests, from the transcript's top edge. */
  readonly rest: SharedValue<number>;
  /** Where its top was as the rise started. */
  readonly from: SharedValue<number>;
  /** Frame time the rise started, or -1 while it waits for the room to lay out. */
  readonly startedAt: SharedValue<number>;
  /** Frame time the pin first found its message, or -1. */
  readonly armedAt: SharedValue<number>;
  /** Moves every frame of the rise, so Fabric commits and flushes its scroll in that frame. */
  readonly tick: SharedValue<number>;
  /** The transcript's opacity, dipped under Reduce Motion in place of the rise. */
  readonly fade: SharedValue<number>;
  /** The most room the pin may keep once the reader has scrolled it (it only shrinks), or -1. */
  readonly cap: SharedValue<number>;
}

export function makeSendPinState(): SendPinState {
  return {
    phase: makeMutable(PIN_NONE),
    reserve: makeMutable(0),
    rest: makeMutable(0),
    from: makeMutable(0),
    startedAt: makeMutable(-1),
    armedAt: makeMutable(-1),
    tick: makeMutable(0),
    fade: makeMutable(1),
    cap: makeMutable(-1),
  };
}

/** The reader takes over a rising message where it is; a dissolve under way comes back in. */
export function letGoOfRise(pin: SendPinState) {
  "worklet";
  if (pin.phase.value !== PIN_RISING) return;
  pin.phase.value = PIN_RESTING;
  pin.fade.value = withTiming(1, {
    duration: MATTER_REDUCED_FADE_MS / 2,
    reduceMotion: ReduceMotion.Never,
  });
}

/** The reader scrolls a pinned turn: from now on its room only shrinks (`trimmedReserve`). */
export function capPinRoom(pin: SendPinState) {
  "worklet";
  if (pin.phase.value === PIN_NONE) return;
  letGoOfRise(pin);
  if (pin.cap.value < 0) pin.cap.value = pin.reserve.value;
}

/** Jump to Latest: the chat follows its end again, with no room kept below the reply. */
export function endPin(pin: SendPinState) {
  "worklet";
  if (pin.phase.value === PIN_NONE) return;
  letGoOfRise(pin);
  pin.reserve.value = 0;
  pin.cap.value = -1;
  pin.phase.value = PIN_NONE;
}

/** Clear space between the bar and a sent bubble's top. */
export const SEND_HEADER_GAP = 12;
/** The reply keeps at least this much room under a message that stays below its predecessor… */
const REPLY_ROOM_MIN = 96;
/** …or this share of what shows between the header and the composer, whichever is more. */
const REPLY_ROOM_SHARE = 0.25;

export function sentReplyRoom(usableHeight: number): number {
  "worklet";
  return Math.max(REPLY_ROOM_MIN, Math.round(Math.max(0, usableHeight) * REPLY_ROOM_SHARE));
}

/** Keep a short exchange together when it leaves room for a reply. Otherwise clear the header, even for tall sends. */
export function sentMessageRest(input: {
  /** Where the header (bar and gap) ends: a bubble's top goes no higher. */
  readonly clearTop: number;
  /** The row's padding above its bubble. */
  readonly lead: number;
  /** Where the composer (and the keyboard under it) starts. */
  readonly usableBottom: number;
  /** The sent row's height, its lead included. */
  readonly messageHeight: number;
  /** From the top of the previous exchange (its user message) to this row. */
  readonly turnAbove: number;
  /** From the transcript's first row (or its Load Earlier header) to this row. */
  readonly allAbove: number;
}): number {
  "worklet";
  const top = input.clearTop - input.lead;
  const room = sentReplyRoom(input.usableBottom - input.clearTop);
  const fits = (above: number) => top + above + input.messageHeight + room <= input.usableBottom;
  if (fits(input.allAbove)) return top + Math.max(0, input.allAbove);
  if (input.turnAbove < input.allAbove && fits(input.turnAbove)) {
    return top + Math.max(0, input.turnAbove);
  }
  return top;
}

/** Reserve through the composer and keyboard so dismissing the keyboard leaves the scroll offset in range. */
export function pinnedTurnRoom(input: {
  readonly pageHeight: number;
  readonly restTop: number;
  readonly belowTop: number;
  readonly cap: number;
}): number {
  "worklet";
  const room = Math.max(0, input.pageHeight - input.restTop - input.belowTop);
  return input.cap < 0 ? room : Math.min(room, input.cap);
}

/** The scroll view already adds the keyboard inset to its range. Only lay out the remainder. */
export function pinnedSpacer(room: number, inset: number): number {
  "worklet";
  return Math.max(0, room - Math.max(0, inset));
}

/**
 * Use the smaller of the scroll view's reported bottom inset, live keyboard height, and target
 * keyboard height past `keyboardOffset` so the spacer expands on the UI thread immediately when
 * keyboard dismissal starts (matching iOS's immediate `contentInset.bottom` contraction).
 */
export function pinnedEffectiveInset(
  reportedInset: number,
  keyboardHeight: number,
  keyboardOffset: number,
  keyboardTargetHeight?: number,
): number {
  "worklet";
  const reported = Math.max(0, reportedInset);
  const liveHeight =
    keyboardTargetHeight !== undefined
      ? Math.min(Math.max(0, keyboardHeight), Math.max(0, keyboardTargetHeight))
      : Math.max(0, keyboardHeight);
  if (liveHeight <= 0) return 0;
  const live = Math.max(0, liveHeight - Math.max(0, keyboardOffset));
  return Math.min(reported, live);
}

/**
 * Keep a resting pinned turn anchored at `targetTop` across keyboard dismissal or late header
 * measurements without fighting a reader who has manually scrolled (`cap >= 0`, `dragging`, or
 * `momentum`).
 */
export function shouldReassertPinnedScroll(input: {
  readonly phase: number;
  readonly cap: number;
  readonly dragging: boolean;
  readonly momentum: boolean;
  readonly lifted: boolean;
  readonly currentTop: number;
  readonly targetTop: number;
}): boolean {
  "worklet";
  if (input.phase !== PIN_RESTING) return false;
  if (input.lifted) return true;
  if (input.cap >= 0 || input.dragging || input.momentum) return false;
  return Math.abs(input.currentTop - input.targetTop) > 0.5;
}

/** Trim only offscreen space. Use measurements from the same layout so repeated events cannot double-count it. */
export function trimmedReserve(laid: number, cap: number, belowListBottom: number): number {
  "worklet";
  const trimmed = belowListBottom > 0.5 ? Math.max(0, laid - belowListBottom) : laid;
  return cap < 0 ? trimmed : Math.min(trimmed, cap);
}

/** A waiting message older than this when it shows was not just sent (an outbox restored). */
const JUST_SENT_MS = 10_000;

/**
 * The message this device just sent, to rest under the bar: the newest waiting row that `previous`
 * didn't have. A chat opening on one (Home's send) passes no previous rows.
 */
export function sentRowToPin(
  previous: ReadonlyArray<ChatRow>,
  next: ReadonlyArray<ChatRow>,
  nowMs: number,
): string | null {
  const seen = new Set(previous.map((row) => row.key));
  for (let index = next.length - 1; index >= 0; index -= 1) {
    const row = next[index]!;
    if (row.kind !== "pending" || seen.has(row.key)) continue;
    return nowMs - row.message.createdAtMs < JUST_SENT_MS ? row.key : null;
  }
  return null;
}
