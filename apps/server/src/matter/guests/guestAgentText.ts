/**
 * Matter sends a guest's words to the agent exactly as the owner's would read, at every access
 * level. Only a link that hides earlier messages adds a note, as the prompt goes out. People still
 * see who wrote them: the guest's name stays on `context.guest`.
 */
export const matterGuestAgentText = (text: string): string => text;

/**
 * Unmarked guest text could otherwise sign the owner's provider out with `/logout`, so a guest's
 * message never counts as the owner's own for account commands.
 */
export const isMatterGuestMessage = (message: {
  readonly context?: { readonly guest?: unknown } | undefined;
}): boolean => message.context?.guest !== undefined;

const BLIND_GUEST_NOTE =
  "[Matter: a guest wrote this message through a link that hides everything from before the link was made. They see none of the earlier messages, files or results in this chat. Tell them what they need in your reply instead of pointing back to it, and quote or retell earlier messages only when their request needs it. Do not mention this note.]";

// Matter reads the rest of these commands as their argument, so they stay as sent.
const WHOLE_MESSAGE_COMMAND = /^\s*\/(?:compact|goal)(?:\s|$)/i;

interface GuestAuthored {
  readonly context?:
    | { readonly guest?: { readonly hidesEarlier?: true | undefined } | undefined }
    | undefined;
}

/** Whether a guest wrote this through a link that hides earlier messages. */
export const isBlindGuestMessage = (message: GuestAuthored): boolean =>
  message.context?.guest?.hidesEarlier === true;

/**
 * What the provider gets for a message. The note is added as a prompt goes out and never stored,
 * so no transcript, title, recap, prediction or handoff can hold it. It goes after the text, since
 * providers read a command from the start of a prompt.
 */
export const withBlindGuestNote = (message: GuestAuthored, text: string): string =>
  !isBlindGuestMessage(message) || WHOLE_MESSAGE_COMMAND.test(text)
    ? text
    : `${text}\n\n${BLIND_GUEST_NOTE}`;

export const withoutBlindGuestNote = (text: string): string =>
  text.trimEnd().endsWith(BLIND_GUEST_NOTE)
    ? text.trimEnd().slice(0, -BLIND_GUEST_NOTE.length).trimEnd()
    : text;
