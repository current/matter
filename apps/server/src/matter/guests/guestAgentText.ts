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

// Providers parse a command from the start of a prompt, so one stays as sent.
const LEADING_COMMAND = /^\s*(?:\/|\p{Sc}[a-zA-Z0-9:_-]*[a-zA-Z])/u;

/**
 * What the provider gets for a message. The note is added as a prompt goes out and never stored,
 * so no transcript, title, recap, prediction or handoff can hold it.
 */
export const withBlindGuestNote = (
  message: {
    readonly context?:
      | { readonly guest?: { readonly hidesEarlier?: true | undefined } | undefined }
      | undefined;
  },
  text: string,
): string =>
  message.context?.guest?.hidesEarlier !== true || LEADING_COMMAND.test(text)
    ? text
    : `${BLIND_GUEST_NOTE}\n\n${text}`;

export const withoutBlindGuestNote = (text: string): string =>
  text.startsWith(BLIND_GUEST_NOTE) ? text.slice(BLIND_GUEST_NOTE.length).trimStart() : text;
