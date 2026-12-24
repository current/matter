import * as Schema from "effect/Schema";

import {
  readLocalStorageValue,
  useLocalStorage,
  writeLocalStorageValue,
} from "../hooks/useLocalStorage";

/** Outlives the app, so an account that ended while Matter was closed is still explained. */
const SIGN_IN_KEY = "matter:connect-sign-in:v1";

/** "gone" is an account that ended and that the person knows about. */
type SignIn = "none" | "signed-in" | "ended" | "gone";
const SignInSchema = Schema.Literals(["none", "signed-in", "ended", "gone"]);

const save = (value: SignIn) =>
  writeLocalStorageValue<SignIn, SignIn>(SIGN_IN_KEY, value, "none", SignInSchema);

export const noteConnectSignedIn = () => save("signed-in");

/** Called once Clerk confirms nobody is signed in. A sign-out the person asked for says nothing. */
export function noteConnectSignedOut() {
  if (readLocalStorageValue<SignIn, SignIn>(SIGN_IN_KEY, "none", SignInSchema) === "signed-in") {
    save("ended");
  }
}

/** Call before a sign-out the person asked for. */
export const expectConnectSignOut = () => save("none");

/** Call once the person knows their account or its sign-in is gone. */
export const noteConnectAccountGone = () => save("gone");

const useSignIn = () => useLocalStorage<SignIn, SignIn>(SIGN_IN_KEY, "none", SignInSchema)[0];

export const useConnectSignInEnded = () => useSignIn() === "ended";

/** Whether a link left on this computer may belong to an account that no longer exists. */
export function useConnectAccountMayBeGone() {
  const state = useSignIn();
  return state === "ended" || state === "gone";
}

let accountSections = 0;

/** The section that says a sign-in ended is on screen, so a notice would say it twice. */
export const isConnectAccountSectionShown = () => accountSections > 0;

export function showConnectAccountSection() {
  accountSections += 1;
  return () => {
    accountSections -= 1;
  };
}
