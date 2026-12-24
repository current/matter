import { CommonActions } from "@react-navigation/native";

import { matterNavigationRef } from "../navigation/matterLinking";

/** Shows Home's empty chat, whatever is over it. */
export function openHomeComposer() {
  matterNavigationRef.dispatch(
    CommonActions.navigate({
      name: "Main",
      params: { screen: "HomeTab", params: { selected: undefined } },
      pop: true,
    }),
  );
}
