import { passkeys } from "@clerk/electron/passkeys";
import { ClerkProvider } from "@clerk/electron/react";
import { clerkUIScriptUrl } from "@clerk/react/internal";
import { msg, useMessages } from "gt-react";
import type { ReactNode } from "react";

import { ManagedRelayAuthProvider } from "../../cloud/managedAuth";
import { withBrowserWait } from "./clerkAppearance";
import { clerkLocalization } from "./clerkLocalization.matter";
import { preloadClerkScript } from "./preloadClerkScript";

/** Load only lazily inside desktop; clerk-js is statically bundled and would otherwise enter every
 * client's startup graph. */
export default function ElectronManagedAuthShell({
  publishableKey,
  children,
}: {
  readonly publishableKey: string;
  readonly children: ReactNode;
}) {
  const m = useMessages();
  preloadClerkScript(clerkUIScriptUrl({ publishableKey }));
  return (
    <ClerkProvider
      localization={clerkLocalization(m)}
      appearance={withBrowserWait(
        m(
          msg(
            "Continue in your browser. If it shows an error, close this dialog and sign in again.",
          ),
        ),
      )}
      publishableKey={publishableKey}
      passkeys={passkeys}
    >
      <ManagedRelayAuthProvider>{children}</ManagedRelayAuthProvider>
    </ClerkProvider>
  );
}
