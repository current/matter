import { CommonActions } from "@react-navigation/native";

import { getComposerDraftSnapshot } from "../../../../state/use-composer-drafts";
import { matterNavigationRef } from "../navigation/matterLinking";
import { restoreDraftOrchestrate } from "../orchestrate/useComposerOrchestrate";
import { reopenFailedDraft } from "./carriedDrafts";

/** Puts a refused chat's words, settings and mode back in Home's message box. */
export async function reopenFailedChat(draftKey: string): Promise<void> {
  const failed = getComposerDraftSnapshot(draftKey).project?.failed;
  if ((await reopenFailedDraft(draftKey)) && failed) {
    restoreDraftOrchestrate(draftKey, failed.threadId);
  }
}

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
