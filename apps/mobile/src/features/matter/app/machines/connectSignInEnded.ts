import { useAtomValue } from "@effect/atom-react";
import { Atom } from "effect/reactivity";

import { appAtomRegistry } from "../../../../state/atom-registry";

const signInEndedAtom = Atom.make(false).pipe(Atom.keepAlive);

/** The account was deleted or signed out elsewhere, so nobody here asked to sign out. */
export const noteConnectSignInEnded = () => appAtomRegistry.set(signInEndedAtom, true);
export const clearConnectSignInEnded = () => appAtomRegistry.set(signInEndedAtom, false);
export const useConnectSignInEnded = () => useAtomValue(signInEndedAtom);
