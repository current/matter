/**
 * UIKit puts the keyboard away with the page whose field has it, so an unseen field holds it while
 * a chat covers New Chat. Its blur follows its last letter however it ends, so that hands them over.
 */
export interface HoldingField {
  readonly focus: () => void;
  readonly blur: () => void;
  readonly clear: () => void;
}

interface Hold {
  readonly threadKey: string;
  readonly deliver: (typed: string) => void;
  open: (() => void) | null;
  focused: boolean;
  typed: string;
}

/** Far past the frame or two a focus takes: the page opens even if the field never got it. */
const HOLD_LIMIT_MS = 100;

let field: HoldingField | null = null;
let hold: Hold | null = null;

export function setHoldingField(next: HoldingField | null) {
  field = next;
}

function finish() {
  const done = hold;
  hold = null;
  done?.deliver(done.typed);
}

function openPage(held: Hold) {
  const { open } = held;
  held.open = null;
  open?.();
}

/** Takes the keyboard for a chat about to open, then runs `open`. */
export function holdKeyboard(input: {
  readonly threadKey: string;
  readonly open: () => void;
  /** Gets what was typed in between, once, however the hold ends. */
  readonly deliver: (typed: string) => void;
}) {
  finish();
  const held: Hold = { ...input, focused: false, typed: "" };
  hold = held;
  if (field === null) {
    openPage(held);
    return finish();
  }
  field.clear();
  field.focus();
  setTimeout(() => openPage(held), HOLD_LIMIT_MS);
}

export function holdingFieldFocused() {
  // The keyboard came after the hold was over, so nothing would ever take it from here.
  if (hold === null) return field?.blur();
  hold.focused = true;
  openPage(hold);
}

export function holdingFieldTyped(text: string) {
  if (hold !== null) hold.typed = text;
}

export function holdingFieldBlurred() {
  finish();
}

/** The chat has no field to take the keyboard after all, so it goes away. */
export function releaseKeyboard(threadKey: string) {
  const held = hold;
  if (held?.threadKey !== threadKey) return;
  field?.blur();
  if (!held.focused) finish();
}

/** Another page came to the front, or the reader went back: nobody there will take the keyboard. */
export function releaseKeyboardUnlessShowing(threadKey: string | null) {
  if (hold !== null && hold.open === null && hold.threadKey !== threadKey) {
    releaseKeyboard(hold.threadKey);
  }
}
