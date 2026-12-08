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

/** The user row's padding above its bubble (`ChatMessageRows`' `userFrame`). */
export const SENT_ROW_LEAD = 14;
