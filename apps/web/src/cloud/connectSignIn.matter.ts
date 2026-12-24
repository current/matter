import * as Schema from "effect/Schema";

import {
  readLocalStorageValue,
  useLocalStorage,
  writeLocalStorageValue,
} from "../hooks/useLocalStorage";

/** Outlives the app, so an account that ended while Matter was closed is still explained. */
const SIGN_IN_KEY = "matter:connect-sign-in:v1";

type SignIn = "none" | "signed-in" | "ended";
const SignInSchema = Schema.Literals(["none", "signed-in", "ended"]);

const save = (value: SignIn) =>
  writeLocalStorageValue<SignIn, SignIn>(SIGN_IN_KEY, value, "none", SignInSchema);

export const noteConnectSignedIn = () => save("signed-in");

/** Called once Clerk confirms nobody is signed in. A sign-out the person asked for says nothing. */
export function noteConnectSignedOut() {
  if (readLocalStorageValue<SignIn, SignIn>(SIGN_IN_KEY, "none", SignInSchema) === "signed-in") {
    save("ended");
  }
}

/** Call before a sign-out the person asked for, or once they have read that theirs ended. */
export const expectConnectSignOut = () => save("none");

export function useConnectSignInEnded() {
  const [state] = useLocalStorage<SignIn, SignIn>(SIGN_IN_KEY, "none", SignInSchema);
  return state === "ended";
}
