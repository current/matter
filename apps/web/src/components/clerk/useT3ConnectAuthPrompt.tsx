import { useClerk } from "@clerk/react";

import { isElectron } from "../../env";
import { resolveClerkSignInProps } from "./authRedirect";
import { retryClerkLoad } from "./clerkLoadFailure";
import { clerkModalWindow } from "./clerkModalWindow.matter";

export function useT3ConnectAuthPrompt() {
  const clerk = useClerk();
  const openAuthPrompt = () => {
    if (clerk.status === "error") {
      retryClerkLoad();
      return;
    }
    clerk.openSignIn({
      ...resolveClerkSignInProps(window.location.href, isElectron),
      ...clerkModalWindow(() => clerk.closeSignIn()),
    });
  };
  return { openAuthPrompt };
}
