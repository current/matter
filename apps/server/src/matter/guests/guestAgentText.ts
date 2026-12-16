/**
 * Matter sends a guest's words to the agent exactly as the owner's would read, at every access
 * level. People still see who wrote them: the guest's name stays on `context.guest`.
 */
export const matterGuestAgentText = (text: string): string => text;

/**
 * Unmarked guest text could otherwise sign the owner's provider out with `/logout`, so a guest's
 * message never counts as the owner's own for account commands.
 */
export const isMatterGuestMessage = (message: {
  readonly context?: { readonly guest?: unknown } | undefined;
}): boolean => message.context?.guest !== undefined;
