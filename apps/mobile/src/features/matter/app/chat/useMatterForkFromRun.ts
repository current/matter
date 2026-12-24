import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { createChatResendIds } from "@t3tools/client-runtime/matter/resend-ids";
import { isAtomCommandInterrupted } from "@t3tools/client-runtime/state/runtime";
import { type EnvironmentId, type RunId, ThreadId } from "@t3tools/contracts";
import * as Haptics from "expo-haptics";
import { useGT } from "gt-react-native";
import { useState } from "react";

import * as Dialog from "../../../../components/ui/Dialog";
import { uuidv4 } from "../../../../lib/uuid";
import { threadEnvironment } from "../../../../state/threads";
import { useAtomCommand } from "../../../../state/use-atom-command";
import { waitForThreadShell } from "../../../threads/threadForkNavigation";
import { matterNavigationRef } from "../navigation/matterLinking";
import { useOpenChat } from "../navigation/useOpenChat";

function shownMatterPage(): string | null {
  const route = matterNavigationRef.isReady() ? matterNavigationRef.getCurrentRoute() : undefined;
  if (!route) return null;
  const params = route.params as
    | {
        readonly environmentId?: unknown;
        readonly threadId?: unknown;
        readonly selected?: { readonly environmentId?: unknown; readonly threadId?: unknown };
      }
    | undefined;
  const environmentId = params?.environmentId ?? params?.selected?.environmentId;
  const threadId = params?.threadId ?? params?.selected?.threadId;
  return JSON.stringify([route.key, route.name, environmentId, threadId]);
}

/** Notes the Matter page shown now; the returned check tells whether the user is still on it. */
export function watchMatterShownPage(): () => boolean {
  const shown = shownMatterPage();
  return () => shown !== null && shownMatterPage() === shown;
}

const forks = createChatResendIds(uuidv4);

/** Forks a thread from a run and opens the new chat in Matter's navigation shell. */
export function useMatterForkFromRun(
  environmentId: EnvironmentId,
  readSourceTitle: string | (() => string),
) {
  const gt = useGT();
  const forkFromRun = useAtomCommand(threadEnvironment.forkFromRun, "fork from response");
  const openChat = useOpenChat();
  const [busy, setBusy] = useState(false);

  const fork = ({ sourceThreadId, runId }: { sourceThreadId: ThreadId; runId: RunId }) => {
    if (busy) return;
    const sourceTitle = typeof readSourceTitle === "function" ? readSourceTitle() : readSourceTitle;
    const forked = `${environmentId}:${sourceThreadId}:${runId}`;
    const { commandId, threadId: targetThreadId } = forks.take(forked);
    const stillOnSourcePage = watchMatterShownPage();
    setBusy(true);
    void Haptics.selectionAsync();
    void forkFromRun({
      environmentId,
      input: {
        commandId,
        sourceThreadId,
        targetThreadId,
        runId,
        title: gt`${{ title: sourceTitle }} fork`,
        creationSource: "mobile",
      },
    })
      .then(async (result) => {
        if (result._tag === "Failure") await forks.failed(forked, result, async () => false);
        else forks.done(forked);
        if (isAtomCommandInterrupted(result)) return;
        if (result._tag !== "Success") {
          Dialog.alert(
            gt`Could not confirm fork`,
            gt`Reconnect and check the chat list before trying again.`,
          );
          return;
        }
        const targetThreadReady = await waitForThreadShell(
          scopeThreadRef(environmentId, targetThreadId),
        );
        if (!targetThreadReady) {
          Dialog.alert(
            gt`Fork created`,
            gt`Its chat data did not reach this client. Reconnect and try opening it from the chat list.`,
          );
          return;
        }
        if (!stillOnSourcePage()) return;
        openChat({ environmentId, threadId: targetThreadId });
      })
      .finally(() => setBusy(false));
  };

  return { fork, busy };
}
