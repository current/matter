/**
 * Home's send leaves the keyboard up: a field in the new chat takes it while Home's still has it.
 * The composer comes only once the machine has made the thread; `ComposerStandIn` holds it till then.
 */
interface Handoff {
  /** The chat's composer is to take the keyboard as it mounts. */
  armed: boolean;
  /** A field in the chat has it, so Home may go. */
  taken: boolean;
  readonly onTaken: Set<() => void>;
  readonly onSettled: Set<() => void>;
}
const handoffs = new Map<string, Handoff>();

function run(waiting: Set<() => void>) {
  const calls = [...waiting];
  waiting.clear();
  for (const call of calls) call();
}

function wait(waiting: Set<() => void>, call: () => void) {
  waiting.add(call);
  return () => void waiting.delete(call);
}

export function handOffComposerFocus(threadKey: string) {
  if (handoffs.has(threadKey)) return;
  handoffs.set(threadKey, {
    armed: true,
    taken: false,
    onTaken: new Set(),
    onSettled: new Set(),
  });
}

/** Whether the chat's composer still has the keyboard to take. */
export function isComposerFocusHandedOff(threadKey: string): boolean {
  return handoffs.get(threadKey)?.armed === true;
}

/** The stand-in has the keyboard: Home may go, and the composer takes it from the stand-in. */
export function holdComposerFocusHandoff(threadKey: string) {
  const handoff = handoffs.get(threadKey);
  if (handoff === undefined) return;
  handoff.taken = true;
  run(handoff.onTaken);
}

/** The reader put the keyboard away before the composer came, so it must not bring it back. */
export function disarmComposerFocusHandoff(threadKey: string) {
  const handoff = handoffs.get(threadKey);
  if (handoff !== undefined) handoff.armed = false;
}

/** The reader is typing in the stand-in again, so the composer takes the keyboard after all. */
export function rearmComposerFocusHandoff(threadKey: string) {
  const handoff = handoffs.get(threadKey);
  if (handoff !== undefined) handoff.armed = true;
}

/** The chat's field has joined the window, taking the keyboard or (hidden) declining it. */
export function clearComposerFocusHandoff(threadKey: string) {
  const handoff = handoffs.get(threadKey);
  if (handoff === undefined) return;
  handoffs.delete(threadKey);
  run(handoff.onTaken);
  run(handoff.onSettled);
}

/** Runs `call` once a field in the chat has the keyboard, at once when no handoff is pending. */
export function afterComposerFocusHandoff(threadKey: string, call: () => void): () => void {
  const handoff = handoffs.get(threadKey);
  if (handoff !== undefined && !handoff.taken) return wait(handoff.onTaken, call);
  call();
  return () => {};
}

/** Runs `call` once the chat's own composer has settled the handoff, at once when none is pending. */
export function afterComposerFocusSettled(threadKey: string, call: () => void): () => void {
  const handoff = handoffs.get(threadKey);
  if (handoff !== undefined) return wait(handoff.onSettled, call);
  call();
  return () => {};
}
