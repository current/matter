import { CommonActions, type NavigationAction } from "@react-navigation/native";
import { useEffect } from "react";

import { useIncomingShare } from "../../../sharing/IncomingShareProvider";
import { settleLastChatRestore } from "./lastChatStore";
import { createMatterIncomingSharePresenter } from "./matterIncomingShare.logic";
import { matterNavigationRef } from "./matterLinking";

export {
  findReservedShareProject,
  hasMatterShellRoute,
  isMatterNewChatFocused,
  resolveMatterShareImportTarget,
} from "./matterIncomingShare.logic";

export function openMatterNewChatAction(): NavigationAction {
  return CommonActions.navigate({
    name: "Main",
    params: { screen: "HomeTab", params: { selected: undefined } },
    pop: true,
  });
}

const presenter = createMatterIncomingSharePresenter({
  isReady: () => matterNavigationRef.isReady(),
  getRootState: () => matterNavigationRef.getRootState(),
  openNewChat: () => {
    settleLastChatRestore();
    matterNavigationRef.dispatch(openMatterNewChatAction());
  },
});

export function syncMatterIncomingSharePresentation(pendingShareId?: string | null): void {
  presenter.sync(pendingShareId);
}

/** Navigates the new iOS app to a new chat whenever a share arrives from the iOS share sheet. */
export function MatterIncomingShareHost() {
  const { pendingShare } = useIncomingShare();
  const pendingShareId = pendingShare?.id ?? null;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- navigates the root container to Home when a share arrives from the iOS share sheet
  useEffect(() => {
    presenter.sync(pendingShareId);
  }, [pendingShareId]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- resets share presentation state when the shell unmounts
  useEffect(() => () => presenter.reset(), []);
  return null;
}
