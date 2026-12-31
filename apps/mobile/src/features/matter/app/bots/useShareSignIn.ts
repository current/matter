import { useAuth } from "@clerk/expo";
import { useAtomValue } from "@effect/atom-react";
import { useNavigation } from "@react-navigation/native";
import { createEnvironmentCommand, settlePromise } from "@t3tools/client-runtime/state/runtime";
import { AuthRelayConfigureScope, AuthRelayWriteScope } from "@t3tools/contracts/auth";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useEffect, useEffectEvent, useState } from "react";

import { connectionAtomRuntime } from "../../../../connection/runtime";
import { mobilePreferencesAtom } from "../../../../state/preferences";
import { useEnvironmentScope } from "../../../../state/session";
import { useAtomCommand } from "../../../../state/use-atom-command";
import { linkEnvironmentToCloudWithPreference } from "../../../cloud/linkEnvironment";
import { refreshManagedRelayEnvironments } from "../../../cloud/managedRelayState";
import { resolveRelayClerkTokenOptions } from "../../../cloud/publicConfig";
import { openAccount } from "../../../layout/account-presentation";

const linkForSharing = createEnvironmentCommand(connectionAtomRuntime, {
  label: "linkForSharing",
  execute: linkEnvironmentToCloudWithPreference,
});

/** The computer a person pressed Sign In for, until the account sheet is done. */
let waitingFor: EnvironmentId | null = null;

/** Signs a computer in to Matter so it can publish pages, and changes nothing else about it. */
export function useShareSignIn(environmentId: EnvironmentId, onSignedIn: () => void) {
  const { getToken, isSignedIn } = useAuth({ treatPendingAsSignedOut: false });
  const navigation = useNavigation();
  const preferences = useAtomValue(mobilePreferencesAtom);
  const linkEnvironment = useAtomCommand(linkForSharing, { reportFailure: true });
  const canConfigure = useEnvironmentScope(environmentId, AuthRelayConfigureScope);
  const canWrite = useEnvironmentScope(environmentId, AuthRelayWriteScope);
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);
  const link = async () => {
    waitingFor = null;
    setPending(true);
    setFailed(false);
    const token = await settlePromise(() => getToken(resolveRelayClerkTokenOptions()));
    const clerkToken = token._tag === "Success" ? token.value : null;
    const linked =
      clerkToken !== null &&
      (
        await linkEnvironment({
          environmentId,
          input: {
            clerkToken,
            liveActivitiesEnabled:
              AsyncResult.isSuccess(preferences) &&
              preferences.value.liveActivitiesEnabled !== false,
            keepsActivityPublishing: true,
          },
        })
      )._tag === "Success";
    setPending(false);
    setFailed(!linked);
    if (!linked) return;
    refreshManagedRelayEnvironments();
    onSignedIn();
  };
  const continueLink = useEffectEvent(() => {
    if (waitingFor === environmentId) void link();
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the sign-in finishes in Clerk's own sheet
  useEffect(() => {
    if (isSignedIn) queueMicrotask(continueLink);
  }, [isSignedIn]);
  const signIn = () => {
    if (isSignedIn) return void link();
    waitingFor = environmentId;
    let root = navigation;
    while (root.getParent()) root = root.getParent()!;
    // The classic app has no Account route.
    if (root.getState()?.routeNames.some((name) => name === "Account"))
      root.navigate("Account" as never);
    else openAccount();
  };
  return { signIn, pending, failed, canLink: canConfigure && canWrite };
}
