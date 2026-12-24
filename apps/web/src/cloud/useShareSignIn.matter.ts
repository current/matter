import { useAuth } from "@clerk/react";
import {
  isAtomCommandInterrupted,
  settlePromise,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId } from "@t3tools/contracts";
import { useEffect, useEffectEvent, useState } from "react";

import { useT3ConnectAuthPrompt } from "../components/clerk/useT3ConnectAuthPrompt";
import { useEnvironmentCanConfigureRelay } from "../state/session";
import { useAtomCommand } from "../state/use-atom-command";
import { useCloudLinkState } from "./cloudLinkState";
import { linkEnvironment as linkEnvironmentAtom } from "./linkEnvironmentAtoms";
import { resolveRelayClerkTokenOptions } from "./publicConfig";

/** The computer a person pressed Sign in for. Signing in can close the dialog that asked. */
let waitingFor: EnvironmentId | null = null;

/** Signing in to publish a page is its own task, so it doesn't lead to setting up Connect. */
export const isShareSignInWaiting = () => waitingFor !== null;

/**
 * Signs a computer in to Matter so it can publish pages. It links without a tunnel and leaves
 * activity sharing off, so nothing else about the computer changes.
 */
export function useShareSignIn(environmentId: EnvironmentId, onSignedIn: () => void) {
  const { getToken, isSignedIn } = useAuth();
  const { openAuthPrompt } = useT3ConnectAuthPrompt();
  const linkEnvironment = useAtomCommand(linkEnvironmentAtom, { reportFailure: false });
  const linkState = useCloudLinkState(environmentId);
  const canLink = useEnvironmentCanConfigureRelay(environmentId);
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);
  const link = async () => {
    waitingFor = null;
    setPending(true);
    setFailed(false);
    const token = await settlePromise(() => getToken(resolveRelayClerkTokenOptions()));
    const clerkToken = token._tag === "Success" ? token.value : null;
    const result = clerkToken
      ? await linkEnvironment({ target: { environmentId }, clerkToken, mode: "publish_only" })
      : null;
    setPending(false);
    if (result?._tag === "Success") {
      linkState.refresh();
      onSignedIn();
    } else if (!result || !isAtomCommandInterrupted(result)) {
      if (result) console.error("[share] Could not sign in", squashAtomCommandFailure(result));
      setFailed(true);
    }
  };
  const continueLink = useEffectEvent(() => {
    if (waitingFor === environmentId) void link();
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the sign-in finishes in Clerk's own window or in the browser
  useEffect(() => {
    if (isSignedIn) queueMicrotask(continueLink);
  }, [isSignedIn]);
  const signIn = () => {
    if (isSignedIn) return void link();
    waitingFor = environmentId;
    openAuthPrompt();
  };
  return { signIn, pending, failed, canLink };
}
