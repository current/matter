import { CommonActions } from "@react-navigation/native";
import * as Atom from "effect/reactivity/Atom";

import { appAtomRegistry } from "../../../../state/atom-registry";
import { matterNavigationRef } from "../navigation/matterLinking";

/** Set until Zen Mode's composer is left: Home opens on it rather than on Recents. */
export const zenComposerAskedAtom = Atom.make(false).pipe(
  Atom.keepAlive,
  Atom.withLabel("mobile:zen-composer-asked"),
);

/** Shows Home's message box, whatever is over it. */
export function openHomeComposer(zen: boolean) {
  appAtomRegistry.set(zenComposerAskedAtom, zen);
  matterNavigationRef.dispatch(
    CommonActions.navigate({
      name: "Main",
      params: { screen: "HomeTab", params: { selected: undefined } },
      pop: true,
    }),
  );
}
