import { type M, msg } from "gt-i18n";

interface ClerkSignIn {
  readonly session?:
    | { readonly getToken: (options: { readonly skipCache: true }) => Promise<string | null> }
    | null
    | undefined;
  readonly signOut: (callback: () => void) => Promise<unknown>;
}

/** Whether Clerk said the session is gone, as opposed to not answering. */
export function isEndedSession(error: unknown): boolean {
  const status =
    typeof error === "object" && error !== null && "status" in error ? error.status : null;
  return status === 401 || status === 404 || status === 410;
}

let ending: Promise<boolean> | null = null;

/**
 * Signs out here when the account was deleted or its session revoked, which Clerk's client only
 * learns when it asks for a new token. Resolves to whether it did.
 */
export function endDeadConnectSession(clerk: ClerkSignIn): Promise<boolean> {
  ending ??= (async () => {
    try {
      await clerk.session?.getToken({ skipCache: true });
      return false;
    } catch (error) {
      if (!isEndedSession(error)) return false;
      // The callback keeps Clerk from navigating, which on the desktop reloads Matter.
      await clerk.signOut(() => undefined).catch(() => undefined);
      return true;
    } finally {
      ending = null;
    }
  })();
  return ending;
}

export const signInEndedText = (m: M): string =>
  m(msg("The account was deleted, or its sign-in ended. Your chats are still here."));

/** What the privacy page says deleting an account does, and what it leaves alone. */
export const deleteAccountLines = (m: M): readonly [removed: string, kept: string] => [
  m(
    msg(
      "Your other devices can no longer reach your computers through Matter Connect, and pages you shared on our servers stop working. We delete your account, your list of computers and phones, and your notification settings. This can’t be undone. We’ll email you when it’s done.",
    ),
  ),
  m(msg("Chats and files on your own computers and phones stay there.")),
];
