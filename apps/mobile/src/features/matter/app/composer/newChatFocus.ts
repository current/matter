/**
 * New Chat opens ready to type, as New Reminder does; Home shown any other way keeps the keyboard
 * down. The ask waits for Home's field, which mounts only once a chat in its place has gone.
 */
let asked = false;
let field: (() => void) | null = null;

export function openNewChat(chrome: { readonly openSection: (section: "HomeTab") => void }) {
  asked = true;
  chrome.openSection("HomeTab");
  if (field !== null) take();
}

function take() {
  if (!asked || field === null) return;
  asked = false;
  field();
}

/** Registers Home's field, which takes a waiting ask at once; returns its removal. */
export function registerNewChatField(focus: () => void): () => void {
  field = focus;
  take();
  return () => {
    if (field === focus) field = null;
  };
}
