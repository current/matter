import type { ClerkProviderProps } from "@clerk/react";
import { type M, msg } from "gt-react";

/** Clerk's own delete page says only that the account goes, so it says what Matter's privacy page says. */
export const clerkLocalization = (m: M) =>
  ({
    userProfile: {
      deletePage: {
        messageLine1: m(
          msg(
            "This deletes your linked computers and their addresses, phones, notification settings and shared pages from our servers. We’ll email you when it’s done. Chats and files on your own computers and phones stay there.",
          ),
        ),
        messageLine2: m(msg("This cannot be undone.")),
      },
    },
  }) satisfies NonNullable<ClerkProviderProps["localization"]>;
