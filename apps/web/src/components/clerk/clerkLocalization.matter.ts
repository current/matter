import type { ClerkProviderProps } from "@clerk/react";
import { deleteAccountLines } from "@t3tools/client-runtime/matter/connect-session";
import { type M, msg } from "gt-react";

/** Clerk's own words where they are wrong for Matter: a first sign-in, and what deleting removes. */
export const clerkLocalization = (m: M) => {
  const subtitle = m(msg("Your account links this computer to your phone and other devices."));
  const [removed, kept] = deleteAccountLines(m);
  return {
    signIn: { start: { subtitle } },
    signUp: { start: { subtitle } },
    userProfile: { deletePage: { messageLine1: removed, messageLine2: kept } },
  } satisfies NonNullable<ClerkProviderProps["localization"]>;
};
