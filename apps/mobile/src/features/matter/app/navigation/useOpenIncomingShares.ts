import { CommonActions } from "@react-navigation/native";
import { useEffect, useEffectEvent } from "react";

import type { IncomingShareDraft } from "../../../sharing/incoming-share-model";
import { useIncomingShare } from "../../../sharing/IncomingShareProvider";
import { endLastChatReopening, settleLastChatRestore } from "./lastChatStore";
import { useMatterRootNavigation } from "./matterRoutes";

/** One arrival: a share's id is its content's hash, so the same photo can arrive twice. */
export function incomingShareArrival(share: IncomingShareDraft | null): string | null {
  return share === null ? null : `${share.id}:${share.createdAt}`;
}

/**
 * Opens New Chat over whatever is showing when something is shared to Matter; its composer takes
 * the share in (`useDraftShareImport`). Called by the shell, so a share waits for the first machine.
 */
export function useOpenIncomingShares(): void {
  const root = useMatterRootNavigation();
  const arrival = incomingShareArrival(useIncomingShare().pendingShare);
  const openNewChat = useEffectEvent(() => {
    // The chat this launch would reopen must not cover the draft.
    settleLastChatRestore();
    endLastChatReopening();
    root.dispatch(
      CommonActions.navigate({
        name: "Main",
        params: { screen: "HomeTab", params: { selected: undefined } },
        pop: true,
      }),
    );
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a share arrives from another app
  useEffect(() => {
    if (arrival !== null) openNewChat();
  }, [arrival]);
}
